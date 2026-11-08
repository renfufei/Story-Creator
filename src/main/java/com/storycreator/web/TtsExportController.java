package com.storycreator.web;

import org.springframework.beans.factory.annotation.Autowired;

import com.storycreator.ai.router.TtsProviderRegistry;
import com.storycreator.persistence.entity.AiModelConfigEntity;
import com.storycreator.persistence.entity.ChapterEntity;
import com.storycreator.persistence.entity.ProjectEntity;
import com.storycreator.persistence.entity.TtsExportChapterEntity;
import com.storycreator.persistence.entity.TtsExportTaskEntity;
import com.storycreator.persistence.repository.AiModelConfigRepository;
import com.storycreator.persistence.repository.ChapterRepository;
import com.storycreator.persistence.repository.ProjectRepository;
import com.storycreator.tts.Mp3ProcessingService;
import com.storycreator.tts.TtsExportService;
import com.storycreator.tts.TtsExportStatus;
import com.storycreator.volume.VolumeChapterGroup;
import com.storycreator.volume.VolumeService;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@Controller
public class TtsExportController {

    private TtsExportService ttsExportService;
    private ProjectRepository projectRepository;
    private ChapterRepository chapterRepository;
    private TtsProviderRegistry ttsProviderRegistry;
    private AiModelConfigRepository configRepository;
    private Mp3ProcessingService mp3ProcessingService;
    private VolumeService volumeService;
    private final ExecutorService sseExecutor = Executors.newVirtualThreadPerTaskExecutor();

    @Autowired
    public void setTtsExportService(TtsExportService ttsExportService) {
        this.ttsExportService = ttsExportService;
    }

    @Autowired
    public void setProjectRepository(ProjectRepository projectRepository) {
        this.projectRepository = projectRepository;
    }

    @Autowired
    public void setChapterRepository(ChapterRepository chapterRepository) {
        this.chapterRepository = chapterRepository;
    }

    @Autowired
    public void setTtsProviderRegistry(TtsProviderRegistry ttsProviderRegistry) {
        this.ttsProviderRegistry = ttsProviderRegistry;
    }

    @Autowired
    public void setConfigRepository(AiModelConfigRepository configRepository) {
        this.configRepository = configRepository;
    }

    @Autowired
    public void setMp3ProcessingService(Mp3ProcessingService mp3ProcessingService) {
        this.mp3ProcessingService = mp3ProcessingService;
    }

    @Autowired
    public void setVolumeService(VolumeService volumeService) {
        this.volumeService = volumeService;
    }


    // ==================== Page ====================

    @GetMapping("/tts-export")
    public String ttsExportPage() {
        return "forward:/pages/tts-export.html";
    }

    /** 页面引导数据：项目列表（含章节数 / 字数）+ 预选项目 id。 */
    @GetMapping("/tts-export/data")
    @ResponseBody
    public Map<String, Object> ttsExportData(@RequestParam(required = false) Long projectId) {
        List<ProjectEntity> projects = projectRepository.findAllByOrderByUpdatedAtDesc();
        // Build chapter count and word count map per project
        Map<Long, long[]> chapterStats = new HashMap<>();
        for (Object[] row : chapterRepository.countAndWordCountByProject()) {
            Long pid = (Long) row[0];
            long count = (Long) row[1];
            long wordCount = (Long) row[2];
            chapterStats.put(pid, new long[]{count, wordCount});
        }
        List<Map<String, Object>> projectList = projects.stream().map(p -> {
            Map<String, Object> m = new HashMap<>();
            m.put("id", p.getId());
            m.put("title", p.getTitle());
            long[] stats = chapterStats.getOrDefault(p.getId(), new long[]{0, 0});
            m.put("chapterCount", stats[0]);
            m.put("wordCount", stats[1]);
            return m;
        }).toList();
        Map<String, Object> result = new HashMap<>();
        result.put("projects", projectList);
        result.put("preselectedProjectId", projectId);
        return result;
    }

    @GetMapping("/tts-fullplay")
    public String fullPlayPage() {
        return "forward:/pages/tts-fullplay.html";
    }

    // ==================== REST API ====================

    @GetMapping("/api/tts-export/tasks")
    @ResponseBody
    public List<Map<String, Object>> listTasks() {
        return ttsExportService.getAllTasks().stream().map(this::taskToMap).toList();
    }

    @PostMapping("/api/tts-export/tasks")
    @ResponseBody
    public Map<String, Object> createTask(@RequestBody TtsExportService.CreateTaskRequest request) {
        TtsExportTaskEntity task = ttsExportService.createTask(request);
        return taskToMap(task);
    }

    @GetMapping("/api/tts-export/tasks/{id}")
    @ResponseBody
    public Map<String, Object> getTask(@PathVariable Long id) {
        TtsExportTaskEntity task = ttsExportService.getTask(id);
        if (task == null) return Map.of("error", "任务不存在");
        Map<String, Object> result = taskToMap(task);
        List<TtsExportChapterEntity> chapters = ttsExportService.getTaskChapters(id);
        result.put("chapters", chapters.stream().map(this::chapterToMap).toList());
        return result;
    }

    @PostMapping("/api/tts-export/tasks/{id}/start")
    @ResponseBody
    public Map<String, Object> startTask(@PathVariable Long id) {
        try {
            TtsExportTaskEntity task = ttsExportService.getTask(id);
            if (task == null) return Map.of("error", "任务不存在");
            if (task.getStatus() == TtsExportStatus.PAUSED) {
                ttsExportService.resumeTask(id);
            } else {
                ttsExportService.startTask(id);
            }
            return Map.of("success", true);
        } catch (IllegalStateException e) {
            return Map.of("error", e.getMessage());
        }
    }

    @PostMapping("/api/tts-export/tasks/{id}/pause")
    @ResponseBody
    public Map<String, Object> pauseTask(@PathVariable Long id) {
        ttsExportService.pauseTask(id);
        return Map.of("success", true);
    }

    @PostMapping("/api/tts-export/tasks/{id}/stop")
    @ResponseBody
    public Map<String, Object> stopTask(@PathVariable Long id) {
        ttsExportService.stopTask(id);
        return Map.of("success", true);
    }

    @PutMapping("/api/tts-export/tasks/{id}/chapters")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> updateTaskChapters(@PathVariable Long id,
                                                                   @RequestBody Map<String, List<Integer>> body) {
        List<Integer> chapterNumbers = body.get("chapterNumbers");
        if (chapterNumbers == null || chapterNumbers.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "章节列表不能为空"));
        }
        try {
            TtsExportTaskEntity task = ttsExportService.updateTaskChapters(id, chapterNumbers);
            return ResponseEntity.ok(taskToMap(task));
        } catch (IllegalStateException e) {
            return ResponseEntity.status(409).body(Map.of("error", e.getMessage()));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @DeleteMapping("/api/tts-export/tasks/{id}")
    @ResponseBody
    public Map<String, Object> deleteTask(@PathVariable Long id) {
        ttsExportService.deleteTask(id);
        return Map.of("success", true);
    }

    @GetMapping("/api/tts-export/tasks/{id}/chapters/{num}/file")
    public ResponseEntity<Resource> downloadChapterFile(@PathVariable Long id, @PathVariable int num) {
        Path file = ttsExportService.getChapterFilePath(id, num);
        if (file == null || !Files.exists(file)) {
            return ResponseEntity.notFound().build();
        }
        TtsExportTaskEntity task = ttsExportService.getTask(id);
        String fmt = (task != null && task.getAudioFormat() != null) ? task.getAudioFormat() : "mp3";
        String contentType = switch (fmt) {
            case "wav" -> "audio/wav";
            case "opus" -> "audio/opus";
            case "aac" -> "audio/aac";
            case "flac" -> "audio/flac";
            default -> "audio/mpeg";
        };
        Resource resource = new FileSystemResource(file);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(contentType))
                .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"chapter_" + num + "." + fmt + "\"")
                .body(resource);
    }

    /**
     * 项目章节列表（供向导「选择章节」与详情「编辑章节」共用）。
     *
     * <p>额外带上分卷归属（{@code volumeNumber} / {@code volumeTitle} / {@code volumeArcName}），
     * 与分卷管理页同源（{@link VolumeService#resolveGroups}）；项目没有分卷记录时这些字段缺省，
     * 前端回落到平铺列表 —— 与改造前行为一致。</p>
     *
     * <p>{@code volumeArcName} 是给「卷头文案」兜底用的：卷没被改过名时 {@code volumeTitle}
     * 就是默认的「第N卷」，没有信息量，前端统一文案会退回故事弧线名（见 SC.volumeLabel）。</p>
     */
    @GetMapping("/api/tts-export/projects/{projectId}/chapters")
    @ResponseBody
    public List<Map<String, Object>> getProjectChapters(@PathVariable Long projectId) {
        List<ChapterEntity> chapters = chapterRepository.findByProjectIdOrderByChapterNumber(projectId);

        // 卷号 -> 卷标题 / 弧线名；章号 -> 卷号。项目没有分卷记录时三张表都为空。
        Map<Integer, String> titleByVolume = new HashMap<>();
        Map<Integer, String> arcByVolume = new HashMap<>();
        Map<Integer, Integer> volumeByChapter = new HashMap<>();
        for (VolumeChapterGroup g : volumeService.resolveGroups(projectId)) {
            titleByVolume.put(g.volumeNumber(), g.title() != null ? g.title() : "");
            arcByVolume.put(g.volumeNumber(), g.arcName() != null ? g.arcName() : "");
            for (int n : g.chapterNumbers()) {
                volumeByChapter.put(n, g.volumeNumber());
            }
        }

        return chapters.stream()
                .filter(ch -> ch.getContent() != null && !ch.getContent().isBlank())
                .map(ch -> {
                    Map<String, Object> m = new HashMap<>();
                    m.put("chapterNumber", ch.getChapterNumber());
                    m.put("title", ch.getTitle());
                    Integer vol = volumeByChapter.get(ch.getChapterNumber());
                    if (vol != null) {
                        m.put("volumeNumber", vol);
                        m.put("volumeTitle", titleByVolume.getOrDefault(vol, ""));
                        m.put("volumeArcName", arcByVolume.getOrDefault(vol, ""));
                    }
                    return m;
                })
                .toList();
    }

    @GetMapping("/api/tts-export/configs/{configId}/voices")
    @ResponseBody
    public Map<String, Object> getConfigVoices(@PathVariable Long configId) {
        var config = configRepository.findById(configId).orElse(null);
        if (config == null) return Map.of("voices", List.of());
        String extraParams = config.getExtraParams();
        List<String> voices = List.of("alloy", "echo", "fable", "onyx", "nova", "shimmer");
        if (extraParams != null && !extraParams.isBlank()) {
            try {
                var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
                var node = mapper.readTree(extraParams);
                if (node.has("voices")) {
                    String voicesStr = node.get("voices").asText();
                    voices = List.of(voicesStr.split(",")).stream()
                            .map(String::trim).filter(s -> !s.isEmpty()).toList();
                }
            } catch (Exception ignored) {}
        }
        return Map.of("voices", voices);
    }

    /**
     * 问一次「ffmpeg 能不能用」。
     * <p>
     * 这里故意用**强制重新探测**而不是读缓存：典型使用路径是「页面开着 → 去
     * brew install ffmpeg → 回来刷新页面」，若读缓存就还是旧结论。改之前负结果被永久
     * 缓存，用户只能重启后端服务才能恢复。
     */
    @GetMapping("/api/tts-export/ffmpeg-status")
    @ResponseBody
    public Map<String, Object> ffmpegStatus() {
        return Map.of("available", mp3ProcessingService.refreshFfmpegAvailability());
    }

    @GetMapping("/api/tts-export/projects/{projectId}/completed-files")
    @ResponseBody
    public Map<Integer, String> getCompletedFiles(@PathVariable Long projectId) {
        return ttsExportService.getCompletedFiles(projectId);
    }

    // ==================== SSE Progress Stream ====================

    @GetMapping("/api/tts-export/tasks/{id}/progress-stream")
    public SseEmitter progressStream(@PathVariable Long id) {
        SseEmitter emitter = new SseEmitter(60_000L);

        sseExecutor.submit(() -> {
            try {
                TtsExportService.TaskProgressSink sink = ttsExportService.getProgressSink(id);

                if (sink == null) {
                    emitter.send(SseEmitter.event().name("done").data(""));
                    emitter.complete();
                    return;
                }

                // Subscribe to replay flux — automatically receives all historical + live messages
                var disposable = sink.asFlux().subscribe(
                        message -> {
                            try {
                                emitter.send(SseEmitter.event().name("log").data(message));
                            } catch (Exception e) {
                                // Client disconnected
                            }
                        },
                        error -> {
                            try { emitter.completeWithError(error); } catch (Exception ignored) {}
                        },
                        () -> {
                            try {
                                emitter.send(SseEmitter.event().name("done").data(""));
                                emitter.complete();
                            } catch (Exception ignored) {}
                        }
                );

                emitter.onTimeout(() -> {
                    disposable.dispose();
                    emitter.complete();
                });
                emitter.onCompletion(disposable::dispose);

            } catch (Exception e) {
                try { emitter.completeWithError(e); } catch (Exception ignored) {}
            }
        });

        return emitter;
    }

    // ==================== Helpers ====================

    private Map<String, Object> taskToMap(TtsExportTaskEntity task) {
        Map<String, Object> m = new HashMap<>();
        m.put("id", task.getId());
        m.put("projectId", task.getProjectId());
        m.put("configId", task.getConfigId());
        m.put("voice", task.getVoice());
        m.put("speed", task.getSpeed());
        m.put("minLen", task.getMinLen());
        m.put("maxLen", task.getMaxLen());
        m.put("useFfmpeg", task.isUseFfmpeg());
        m.put("bitrate", task.getBitrate());
        m.put("audioFormat", task.getAudioFormat());
        m.put("status", task.getStatus().name());
        m.put("progressChapter", task.getProgressChapter());
        m.put("progressTotalChapters", task.getProgressTotalChapters());
        m.put("errorMessage", task.getErrorMessage());
        m.put("createdAt", task.getCreatedAt() != null ? task.getCreatedAt().toString() : null);
        // Add project name
        projectRepository.findById(task.getProjectId())
                .ifPresent(p -> m.put("projectName", p.getTitle()));
        return m;
    }

    private Map<String, Object> chapterToMap(TtsExportChapterEntity ch) {
        Map<String, Object> m = new HashMap<>();
        m.put("chapterNumber", ch.getChapterNumber());
        m.put("status", ch.getStatus().name());
        m.put("fileSize", ch.getFileSize());
        m.put("errorMessage", ch.getErrorMessage());
        return m;
    }
}
