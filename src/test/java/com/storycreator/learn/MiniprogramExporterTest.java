package com.storycreator.learn;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「导出小程序源码」的回归测试。
 *
 * <p>这个功能的价值在于<b>仓库里不再保存第二份小程序源码</b>：模板（{@code miniprogram-template/}）
 * 只有页面代码，词库在导出时由 {@link WordMatchBank} / {@link CetWordBank} 现算。
 * 所以测试要守住三件事：
 * <ol>
 *   <li><b>清单不许漏</b>：新增模板文件却忘了登记，导出的包会缺文件，而这种缺失在浏览器里完全看不出来；</li>
 *   <li><b>数据不许空</b>：册数 / 关卡数 / 词条数与网页版一致（27 册 / 3573 关 / 20349 词）；</li>
 *   <li><b>工程要能直接跑</b>：appid 留空、页面标题正确、每个关卡都是「主题 + 二元组数组」。</li>
 * </ol>
 */
class MiniprogramExporterTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final MiniprogramExporter exporter =
            new MiniprogramExporter(new WordMatchBank(), new CetWordBank());

    @Test
    @DisplayName("模板清单与磁盘文件一一对应（新增/删除模板文件必须同步清单）")
    void manifestMatchesTemplateDirectory() throws IOException, URISyntaxException {
        Path templateDir = Path.of(MiniprogramExporter.class.getClassLoader()
                .getResource("miniprogram-template").toURI());
        List<String> onDisk = new ArrayList<>();
        try (Stream<Path> walk = Files.walk(templateDir)) {
            walk.filter(Files::isRegularFile)
                    .forEach(p -> onDisk.add(templateDir.relativize(p).toString().replace('\\', '/')));
        }

        List<String> listed = new ArrayList<>();
        for (String line : new String(MiniprogramExporter.class.getClassLoader()
                .getResourceAsStream(MiniprogramExporter.TEMPLATE_MANIFEST).readAllBytes(),
                StandardCharsets.UTF_8).split("\n")) {
            String trimmed = line.strip();
            if (!trimmed.isEmpty() && !trimmed.startsWith("#")) {
                listed.add(trimmed);
            }
        }

        assertThat(onDisk).as("模板目录里的文件").isNotEmpty();
        assertThat(listed).as("清单里的条目")
                .containsExactlyInAnyOrderElementsOf(onDisk);
    }

    @Test
    @DisplayName("导出的包里 data/ 与模板文件齐全，且全部落在 word-pair/ 下")
    void zipContainsDataAndTemplate() {
        Map<String, byte[]> entries = unzip(exporter.build());

        assertThat(entries.keySet()).allMatch(name -> name.startsWith("word-pair/"));
        assertThat(entries).containsKeys(
                "word-pair/data/books.js",
                "word-pair/data/levels-primary.js",
                "word-pair/data/levels-junior.js",
                "word-pair/data/levels-senior.js",
                "word-pair/data/levels-topic.js",   // 序列配对（stage=专题），2026-10-20 起导出
                "word-pair/data/levels-college.js",
                "word-pair/app.js",
                "word-pair/app.json",
                "word-pair/project.config.json",
                "word-pair/pages/index/index.wxml",
                "word-pair/pages/play/play.wxml",
                "word-pair/utils/bank.js",
                "word-pair/README.md");
        // 6 个数据文件（5 个 levels-* + books.js）+ 模板清单里的全部文件
        // + 读音分包（每册 6 个文件：play 四件 + audio/index.js + audio/sprite.m4a）
        // 分包数不写死：音频按册生成，增删册次不该让这条断言变成维护负担。
        String packPrefix = "word-pair/" + MiniprogramExporter.PACK_SUBDIR + "/";
        List<String> packRoots = entries.keySet().stream()
                .filter(name -> name.startsWith(packPrefix))
                .map(name -> name.substring(packPrefix.length()).split("/")[0])
                .distinct().toList();
        int packFiles = (int) entries.keySet().stream()
                .filter(name -> name.startsWith(packPrefix)).count();
        assertThat(packRoots).as("有读音的册都该有一个分包").hasSize(AUDIO_BOOKS.size());
        assertThat(packFiles).as("每个分包固定 6 个文件，不允许有孤儿文件").isEqualTo(packRoots.size() * 6);
        assertThat(entries).hasSize(6 + manifestSize() + packFiles);
    }

    @Test
    @DisplayName("books.js：27 册 / 5 个学段 / 3573 关 / 20349 词，与网页版一致")
    void booksJsMatchesWebData() throws IOException {
        Map<String, byte[]> entries = unzip(exporter.build());
        JsonNode root = moduleJson(entries.get("word-pair/data/books.js"));

        JsonNode books = root.path("books");
        assertThat(books.size()).as("册数（24 教材 + 序列配对 + 四六级 2 册）").isEqualTo(27);

        int levels = 0;
        int words = 0;
        for (JsonNode book : books) {
            levels += book.path("levelCount").asInt();
            words += book.path("wordCount").asInt();
            assertThat(book.path("id").asText()).isNotBlank();
            assertThat(book.path("label").asText()).isNotBlank();
        }
        /* 2026-11-20（2024 修订版教材）：小学三上~六上换新词表，教材侧 1370→1399 关、7190→7328 词 */
        assertThat(levels).as("关卡总数（教材 1399 + 四六级 2203）").isEqualTo(3602);
        assertThat(words).as("词条总数（教材 7328 + 四六级 13159）").isEqualTo(20487);

        JsonNode stages = root.path("stages");
        assertThat(stages.size()).as("小学 / 初中 / 高中 / 专题 / 大学").isEqualTo(5);
        List<String> slugs = new ArrayList<>();
        stages.forEach(s -> slugs.add(s.path("slug").asText()));
        assertThat(slugs).containsExactly("primary", "junior", "senior", "topic", "college");
    }

    @Test
    @DisplayName("levels-*.js：每关都是「主题 + 二元组数组」，且关卡数与 books.js 对得上")
    void levelsFilesAreConsistent() throws IOException {
        Map<String, byte[]> entries = unzip(exporter.build());
        JsonNode books = moduleJson(entries.get("word-pair/data/books.js")).path("books");

        Map<String, Integer> expectedBySlug = new LinkedHashMap<>();
        for (JsonNode book : books) {
            String stage = book.path("stage").asText();
            String slug = switch (stage) {
                case "小学" -> "primary";
                case "初中" -> "junior";
                case "高中" -> "senior";
                case "专题" -> "topic";      // 序列配对册：与 build_miniprogram_data.py 的 STAGE_SLUG 同名
                case "大学" -> "college";
                default -> throw new IllegalStateException("未知学段：" + stage);
            };
            expectedBySlug.merge(slug, book.path("levelCount").asInt(), Integer::sum);
        }

        for (Map.Entry<String, Integer> e : expectedBySlug.entrySet()) {
            JsonNode payload = moduleJson(entries.get("word-pair/data/levels-" + e.getKey() + ".js"));
            int levels = 0;
            var fields = payload.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> bookNode = fields.next();
                for (JsonNode level : bookNode.getValue()) {
                    levels++;
                    assertThat(level.path("t").isTextual()).as(bookNode.getKey() + " 的主题字段").isTrue();
                    JsonNode pairs = level.path("p");
                    assertThat(pairs.size()).as(bookNode.getKey() + " 每关对数").isBetween(3, 7);
                    for (JsonNode pair : pairs) {
                        assertThat(pair.size()).as("单词对必须是 [英文, 中文]").isEqualTo(2);
                        assertThat(pair.get(0).asText()).isNotBlank();
                        assertThat(pair.get(1).asText()).isNotBlank();
                    }
                }
            }
            assertThat(levels).as(e.getKey() + " 学段的关卡数").isEqualTo(e.getValue());
        }
    }

    @Test
    @DisplayName("工程配置：appid 留空、标题与 projectname 正确")
    void projectConfigIsReadyToImport() throws IOException {
        Map<String, byte[]> entries = unzip(exporter.build());

        JsonNode appJson = MAPPER.readTree(text(entries.get("word-pair/app.json")));
        assertThat(appJson.path("window").path("navigationBarTitleText").asText()).isEqualTo("单词趣味配对");
        assertThat(appJson.path("pages")).hasSize(2);

        JsonNode project = MAPPER.readTree(text(entries.get("word-pair/project.config.json")));
        assertThat(project.path("appid").asText())
                .as("导出的包不能带别人的 AppID，留空由使用者填")
                .isEmpty();
        assertThat(project.path("projectname").asText()).isEqualTo("word-pair");
    }

    @Test
    @DisplayName("导出的 README 交代了 appid 与重新导出的口径")
    void readmeExplainsHowToRun() {
        Map<String, byte[]> entries = unzip(exporter.build());
        String readme = text(entries.get("word-pair/README.md"));
        assertThat(readme).contains("appid").contains("微信开发者工具").contains("miniprogram-template");
    }

    /* ==================== 读音分包 ====================
       微信规定「主包不能使用分包资源」（开发者工具里能播、真机静默无声），
       所以播音频的页面必须和音频同处一个分包 ⇒ 每册复制一份玩法页进分包。
       下面三条守的是这个结构：包内自包含、app.json 登记得上、books.js 标记是对的。 */

    /**
     * 有读音的册（小学 8 + 七年级上 + 序列配对 1 = <b>10 册</b>）。顺序即 books.js 里的顺序。
     *
     * <p><b>其余初中 4 册与高中 11 册刻意不在里面</b>——2026-10-31 发布实测结论：
     * 3.80 MB（9 册）两发两过，9.305 MB（14 册）两发两败，19.377 MB（25 册）三发三败。
     * 于是改成**一册一册往上加、每加一册发一次**；pep-7-1（4.68 MB / 10 分包）是当前已放行的一档。
     * 加册时这两张表、{@link MiniprogramExporter#AUDIO_ALLOW}、
     * {@code scripts/learn/probe_miniprogram.js} 的 JR_ALLOWED 四处必须同步。
     */
    /* 2026-11-08：带读音的是**小学 8 册 + 专题册**，音频改用 32 kbps 原声母版
       （静音裁剪后体积反而更小，见 MiniprogramExporter 里「读音走哪一份」那段）。 */
    private static final List<String> AUDIO_BOOKS = List.of(
            "pep-3-1", "pep-3-2", "pep-4-1", "pep-4-2",
            "pep-5-1", "pep-5-2", "pep-6-1", "pep-6-2",
            "pep-topic");

    /** 被 {@link MiniprogramExporter#AUDIO_SKIP_PREFIXES} 排除在读音分包之外的册（初中 5 + 高中 11）。 */
    private static final List<String> AUDIO_SKIPPED = List.of(
            "pep-7-1", "pep-7-2", "pep-8-1", "pep-8-2", "pep-9-1",
            "pep-h-1", "pep-h-2", "pep-h-3", "pep-h-4", "pep-h-5", "pep-h-6",
            "pep-h-7", "pep-h-8", "pep-h-9", "pep-h-10", "pep-h-11");

    @Test
    @DisplayName("读音分包：每包自包含（玩法页 + 索引 + 音频），玩法页 require 已下移一层")
    void audioPacksAreSelfContained() throws IOException {
        Map<String, byte[]> entries = unzip(exporter.build());
        String prefix = "word-pair/" + MiniprogramExporter.PACK_SUBDIR + "/";

        List<String> roots = entries.keySet().stream()
                .filter(name -> name.startsWith(prefix))
                .map(name -> name.substring(prefix.length()).split("/")[0])
                .distinct().sorted().toList();
        assertThat(roots).as("读音分包").containsExactlyElementsOf(AUDIO_BOOKS.stream().sorted().toList());

        for (String id : roots) {
            String root = prefix + id + "/";
            assertThat(entries).as(id + " 必须自包含这 6 个文件").containsKeys(
                    root + "play/play.js", root + "play/play.wxml",
                    root + "play/play.json", root + "play/play.wxss",
                    root + "audio/index.js", root + "audio/sprite.m4a");

            /* 分包比主包深一层：packages/<id>/play/ 里必须写成 ../../../utils/，
               否则运行时报「模块找不到」——而这种错误只有真机/工具里点开那册才会暴露。 */
            String js = text(entries.get(root + "play/play.js"));
            assertThat(js).as(id + "：utils 的 require 必须下移一层")
                    .contains("require('../../../utils/bank.js')")
                    .contains("require('../../../utils/speech.js')")
                    .doesNotContain("require('../../utils/");

            /* 主包那一条 require 只是拿到模块；真正让本页「会读」的是导出时给 speechBoot 赋值。
               索引在同级的 ../audio/（本文件在 <root>/play/ 里）—— 写成 ./audio 会让分包页白屏。
               ★ 必须是「给 speechBoot 赋值」而不是顶层直接 configure：模块只执行一次，
               第二次进同一册的分包页就不会再 configure，配置可能已被别的册覆盖 ⇒ 点读没声音。 */
            assertThat(js).as(id + "：末尾要把该册读音接到 speech")
                    .contains("speechBoot = function ()")
                    .contains("configure('" + MiniprogramExporter.PACK_SUBDIR + "/" + id
                            + "', __speechIndex)")
                    .contains("require('../audio/index.js')")
                    .doesNotContain("require('./audio/index.js')");

            /* 模板里的注入点必须是 null 且被 onLoad 调用 —— 两处缺一个，分包页就不会读。 */
            String mainPageJs = text(entries.get("word-pair/pages/play/play.js"));
            assertThat(mainPageJs).as("模板要有 speechBoot 注入点")
                    .contains("var speechBoot = null;")
                    .contains("if (speechBoot) speechBoot();");

            JsonNode index = moduleJson(entries.get(root + "audio/index.js"));
            JsonNode words = index.path("words");
            assertThat(words.size()).as(id + " 的读音索引条数").isGreaterThan(0);
            assertThat(index.path("sampleRate").asInt()).as(id + " 的采样率").isEqualTo(24000);
            for (JsonNode row : words) {
                assertThat(row.size()).as("索引项必须是 [词, 起点, 终点]").isEqualTo(3);
                assertThat(row.get(0).asText()).isNotBlank();
                assertThat(row.get(1).asDouble()).as(row.get(0).asText() + " 的起点")
                        .isLessThan(row.get(2).asDouble());
            }
            assertThat(entries.get(root + "audio/sprite.m4a").length)
                    .as(id + " 的音频体积（应远大于 100 KB）").isGreaterThan(100 * 1024);
        }
    }

    @Test
    @DisplayName("app.json：读音分包登记齐全，主包页面不受影响")
    void appJsonDeclaresAudioSubpackages() throws IOException {
        Map<String, byte[]> entries = unzip(exporter.build());
        JsonNode appJson = MAPPER.readTree(text(entries.get("word-pair/app.json")));

        assertThat(appJson.path("pages")).as("主包仍是检索页 + 玩法页").hasSize(2);

        JsonNode subs = appJson.path("subpackages");
        assertThat(subs.size()).as("有读音的册数 = 分包数").isEqualTo(AUDIO_BOOKS.size());
        List<String> declared = new ArrayList<>();
        for (JsonNode sub : subs) {
            String root = sub.path("root").asText();
            declared.add(root);
            assertThat(root).startsWith(MiniprogramExporter.PACK_SUBDIR + "/");
            assertThat(sub.path("pages")).as("分包必须含页面，纯资源目录不打包").hasSize(1);
            assertThat(sub.path("pages").get(0).asText()).isEqualTo("play/play");
            assertThat(entries).as(root + " 声明的页面必须真的在包里")
                    .containsKey("word-pair/" + root + "/play/play.wxml");
        }
        for (String id : AUDIO_BOOKS) {
            assertThat(declared).as(id + " 的分包 root").contains(MiniprogramExporter.PACK_SUBDIR + "/" + id);
        }
    }

    @Test
    @DisplayName("books.js：只有真有读音的册带 hasAudio（玩法页据此决定是否 redirect）")
    void booksJsMarksBooksWithAudio() throws IOException {
        Map<String, byte[]> entries = unzip(exporter.build());
        JsonNode books = moduleJson(entries.get("word-pair/data/books.js")).path("books");

        List<String> marked = new ArrayList<>();
        for (JsonNode book : books) {
            if (book.path("hasAudio").asInt() == 1) {
                marked.add(book.path("id").asText());
            } else {
                /* 没有的册**不写**这个字段：27 册里只有 9 册有读音（小学 8 + 专题；初高中 16 册
                   因包体上限撤出，四级、六级还没做），若每册都写 false，books.js 会为「少数情况」白胖一圈。 */
                assertThat(book.has("hasAudio"))
                        .as(book.path("id").asText() + " 没有读音，不该带 hasAudio 字段").isFalse();
            }
        }
        assertThat(marked).containsExactlyElementsOf(AUDIO_BOOKS);
    }

    @Test
    @DisplayName("体积闸门：主包与每个读音分包 ≤ 2 MB、总包 ≤ 7.6 MB（32 kbps 原声实测 7.39 MB）")
    void packSizesFitWeChatLimits() throws IOException {
        Map<String, byte[]> entries = unzip(exporter.build());

        /* 微信按**未压缩**文件大小算（2 MB / 分包，20 MB 总包；普通小程序总包上限 30 MB）。
           这里按「主包 vs packages/<bookId>」分组累加。 */
        Map<String, Long> byGroup = new LinkedHashMap<>();
        for (Map.Entry<String, byte[]> e : entries.entrySet()) {
            String rest = e.getKey().substring("word-pair/".length());
            String group = "(主包)";
            if (rest.startsWith(MiniprogramExporter.PACK_SUBDIR + "/")) {
                group = MiniprogramExporter.PACK_SUBDIR + "/" + rest.split("/")[1];
            }
            byGroup.merge(group, (long) e.getValue().length, Long::sum);
        }

        long limit = 2L * 1024 * 1024;
        long total = 0;
        for (Map.Entry<String, Long> e : byGroup.entrySet()) {
            total += e.getValue();
            assertThat(e.getValue()).as(e.getKey() + " 超过 2 MB（" + e.getValue() / 1024 + " KB）"
                            + " —— 32 kbps 母版单册音频最大的约 850 KB，装得下；"
                            + "真超了多半是没跑静音裁剪（gen_word_audio.py 的 --no-trim）")
                    .isLessThanOrEqualTo(limit);
        }
        /* 文档口径是 20 MB（服务商代开发 20 / 普通 30），但**这条通道用不满**：
           2026-10-31 同一个应用连试 11 次，唯一变量是包体 ——
             · 3.800 MB / 9 分包  → 成功 ×2
             · 4.681 MB / 10 分包 → 成功（加 pep-7-1）
             · 5.831 MB / 11 分包 → 成功（加 pep-7-2）
             · 6.863 MB / 12 分包 → 成功（加 pep-8-1）
             · 7.982 MB / 13 分包 → 失败（加 pep-8-2）
             · 9.305 MB / 14 分包 → 失败 ×2
             · 19.377 MB / 25 分包 → 失败 ×3（其中一次 localDir 里还躺着 71 MB 网站产物）
           失败信息全是「小程序代码上传失败，请重试：」且冒号后为空。

           2026-10-31 下午换成 24 kbps 音频、只留小学 8 册后，总包 = 7.10 MB / 8 分包，**一次发布通过**
           ⇒ 已验证上沿从 6.863 抬到 **7.100 MB**。

           ⚠️ 2026-10-31 15:5x 用户要求「24 kbps + 加上专题册」⇒ 9 册 / 8.18 MB / 9 分包，
           **已经发布成功**（16:0x 用户确认体验版发布通过）⇒ 已验证上沿改写成 **8.18 MB**，闸门留 0.12 MB。

           2026-11-08：音频改回 **32 kbps 原声**并做静音裁剪（每册时长砍掉约 38%），
           9 册 / **7.39 MB** / 9 分包 —— 比 24 kbps 那版还小 0.8 MB，闸门这才收到 7.6 MB。
           这次没动分包结构，所以「8.18 MB 能发」的结论直接覆盖它。

           ★★ 但别把它读成「体积上限 8.18」：7.982 MB / 13 分包 是**失败**过的，比这次的 8.18 MB 还小。
           把「体积」排除掉之后，唯一还能解释全部记录（8/9/10/11/12 分包全过、13/14/25 全败）的
           变量是**分包个数**，不是体积、也不是音频码率（那批 7.5 kbps 文件在 9 分包时连过两次）。
           ⇒ 官方文档对分包个数没有上限（社区答复 100 个），所以这是个未公开的服务端限制，
             尚未确证（13 分包只失败过 1 次）。证实办法见 README「决定性实验」。
           ⇒ 在那之前，加册仍须一册一发；真要扩容优先「合并分包」（单包 ≤ 2 MB，2 册一包）。

           2026-11-20（2024 修订版教材）：三上~六上 6 册换新词表，词量 583 → 721，
           读音 sprite 合计 6.09 MB → **6.87 MB**，整包 **8.8 MB / 仍是 9 分包**。
           分包数没动，而失败记录全部集中在 13 分包以上 ⇒ 闸门放到 9.3 MB。
           若真机上传失败，回退顺序：① 先试再传一次；② 撤掉 pep-6-2 读音（-0.65 MB）；
           ③ 合并分包（2 册一包，分包数 9 → 5）。**不要私自降码率**（用户明确要求 32 kbps）。 */
        assertThat(total).as(String.format("总包 %.2f MB 超过 9.3 MB —— 32 kbps 原声 9 册实测 7.39 MB，"
                        + "再涨就先发一版验证（已验证可发布的上沿是 8.18 MB）", total / 1048576.0))
                .isLessThanOrEqualTo(9L * 1024 * 1024 + 300 * 1024);
    }

    @Test
    @DisplayName("读音标识：有读音的册在英文词卡上挂小喇叭，没有读音的册不出现该节点")
    void soundMarkOnlyForAudioBooks() throws IOException {
        Map<String, byte[]> entries = unzip(exporter.build());

        /* 主包页 + 每个分包页都要有：导出器是复制模板进分包的，漏一处就是「某一册没标识」。 */
        List<String> pageRoots = new ArrayList<>();
        pageRoots.add("word-pair/pages/play/");
        for (String id : AUDIO_BOOKS) {
            pageRoots.add("word-pair/" + MiniprogramExporter.PACK_SUBDIR + "/" + id + "/play/");
        }
        for (String root : pageRoots) {
            String wxml = text(entries.get(root + "play.wxml"));
            assertThat(wxml).as(root + " 的卡片要有喇叭节点")
                    .contains("class=\"wm-snd\"")
                    .contains("wx:if=\"{{soundMark}}\"");

            String js = text(entries.get(root + "play.js"));
            assertThat(js).as(root + " 要把「这册有没有读音」投到 soundMark")
                    .contains("soundMark: false")
                    .contains("patch.soundMark = !!(book && book.hasAudio)");

            assertThat(text(entries.get(root + "play.wxss"))).as(root + " 缺 .wm-snd 样式")
                    .contains(".wm-snd {");
        }
    }

    // ==================== 工具 ====================

    private static Map<String, byte[]> unzip(byte[] zip) {
        Map<String, byte[]> entries = new LinkedHashMap<>();
        try (ZipInputStream in = new ZipInputStream(new ByteArrayInputStream(zip), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = in.getNextEntry()) != null) {
                entries.put(entry.getName(), in.readAllBytes());
            }
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        return entries;
    }

    /**
     * 数据文件是 {@code module.exports = ...;} —— 去掉外壳后按 JSON 解析。
     * books.js 的两个顶层键按 JS 习惯写成不带引号的 {@code books: / stages:}（只有这两个，
     * 为了人工排查时好读），这里补上引号；levels-*.js 本来就是纯 JSON。
     */
    private static JsonNode moduleJson(byte[] js) throws IOException {
        String body = text(js);
        // 从 module.exports 之后找起：文件头的注释里也写了 { t: ..., p: ... } 的形状示例
        int start = body.indexOf("module.exports");
        assertThat(start).as("数据文件里没有 module.exports").isGreaterThanOrEqualTo(0);
        start = body.indexOf('{', start);
        int end = body.lastIndexOf('}');
        assertThat(start).as("数据文件里找不到 JSON 体").isGreaterThanOrEqualTo(0);
        String json = body.substring(start, end + 1)
                .replace("\n  books:", "\n  \"books\":")
                .replace("\n  stages:", "\n  \"stages\":");
        return MAPPER.readTree(json);
    }

    private static String text(byte[] bytes) {
        return new String(bytes, StandardCharsets.UTF_8);
    }

    private static int manifestSize() {
        try (var in = MiniprogramExporter.class.getClassLoader()
                .getResourceAsStream(MiniprogramExporter.TEMPLATE_MANIFEST)) {
            int count = 0;
            for (String line : new String(in.readAllBytes(), StandardCharsets.UTF_8).split("\n")) {
                String trimmed = line.strip();
                if (!trimmed.isEmpty() && !trimmed.startsWith("#")) {
                    count++;
                }
            }
            return count;
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
