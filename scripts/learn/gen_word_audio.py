#!/usr/bin/env python3
"""按册批量生成「单词读音」音频。

产物结构（页面用 /audio/word-match/<册>/<slug>.<ext> 取）：
    <out>/word-match/<bookId>/<slug>.m4a       单词音频（默认 AAC 32k）
    <out>/word-match/<bookId>/index.json       该册词→文件映射 + 生成参数（排查用）
    <out>/word-match/<bookId>/sprite.m4a       [--sprite] 整册拼成一个文件
    <out>/word-match/<bookId>/sprite.json      [--sprite] 每个词在 sprite 里的起止秒数
    <out>/word-match/silence.m4a               50ms 静音，用于解锁移动端自动播放策略

两个引擎（--engine）：
    say    macOS 内置 `say`，**完全离线**。质量取决于语音档位：
           `Samantha` 是 compact 档（22.05kHz 共振峰合成，机械感明显）；
           `Samantha (Premium)` 等是神经网络档（48kHz），需先在
           「系统设置 → 辅助功能 → 朗读内容 → 系统声音 → 管理声音」下载。
    edge   微软 Edge 神经语音（需 `pip install edge-tts`，24kHz 神经合成，接近真人）。
           批量生成时是**一次性联网**，产物落地后运行期不再依赖网络。

为什么默认 m4a/AAC 而不是 mp3（2026-10-27 实测，同一批词）：
    mp3 48k = 100%，aac_at 32k = 70.5%，aac_at 24k = 53.7%。
    AAC 比 MP3 编码效率高约 30%，iOS/微信 webview 原生支持。
    ⚠️ 换扩展名必须同步页面的 AUDIO_EXT，且服务端 Content-Type 要是 audio/mp4
    （Spring 静态资源实测返回 audio/mp4、Range 返回 206，OK）。

--sprite 的作用：把整册拼成**一个**音频文件，前端一次加载、用 currentTime 定位。
    请求数从「每个词 1 次」降到「整册 1 次」，首字延迟归零。
    只适合词量小的册（小学 8 册 64~155 词，整册约 0.4~1.1 MB）；
    词量大的册（初中/高中 300~550 词）单文件更大，仍走按需单文件。

slug 规则（**必须与页面里的 wordAudioSlug() 完全一致**）：
    小写 → 非 [a-z0-9] 连续段折成 '-' → 去首尾 '-'
    "pencil box" → "pencil-box"、"I'm" → "i-m"

用法：
    python3 scripts/learn/gen_word_audio.py --book pep-3-1 --engine edge --edge-rate -10%
    python3 scripts/learn/gen_word_audio.py --book pep-3-1 pep-3-2 --engine edge --jobs 3 --sprite
    python3 scripts/learn/gen_word_audio.py --book pep-3-1 --check      # 只核对，不生成
"""
import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PEP_JSON = ROOT / "src/main/resources/learn/pep-words.json"
# 序列配对册（pep-topic：数字 / 星期 / 月份…）与课内册不同源，单独一个词库文件。
# 结构完全一致（{books:[{id,label,themes:[{name,words:[[en,zh],...]}]}]}），所以直接并进来，
# 册次 id 仍是 pep-topic —— 产物目录 / audio/word-match/pep-topic/ 与页面、导出器天然对齐。
TOPIC_JSON = ROOT / "src/main/resources/learn/topic-words.json"
DEFAULT_OUT = ROOT / "src/main/resources/static/audio"
SILENCE_SEC = 0.05

# sprite 里每个词前后的静音（毫秒）
#   前 pad 吸收 AAC priming 延迟与 seek 精度误差；后 pad 吸收 timeupdate 的 250ms 粒度，
#   否则「播到 end 就停」会多放出下一个词的开头。
SPRITE_HEAD_MS = 120
SPRITE_TAIL_MS = 300

# 与页面 wordAudioSlug 保持一致
SLUG_RE = re.compile(r"[^a-z0-9]+")

# 各引擎的默认参数: (默认音色, 采样率, 码率)
ENGINE_DEFAULTS = {
    "say": ("Samantha", 22050, "48k"),
    "edge": ("en-US-JennyNeural", 24000, "32k"),
}

FORMAT_EXT = {"m4a": "m4a", "mp3": "mp3"}


def slugify(word: str) -> str:
    return SLUG_RE.sub("-", word.strip().lower()).strip("-")


def load_books():
    """课内册（pep-words.json）+ 序列配对册（topic-words.json）合并成一张册次表。

    两个文件都是 {books: [...]}，字段口径一致；合并后 --book 对两边的 id 都能用，
    all 也会把 pep-topic 一起带上。
    """
    books = []
    for path in (PEP_JSON, TOPIC_JSON):
        if not path.exists():
            continue
        with path.open(encoding="utf-8") as f:
            books += json.load(f)["books"]
    return books


def uniq_words(book):
    """按首次出现顺序去重（大小写不敏感），保留原始写法用于朗读。"""
    seen, out = set(), []
    for theme in book.get("themes", []):
        for pair in theme.get("words", []):
            en = (pair[0] or "").strip()
            if not en:
                continue
            key = en.lower()
            if key in seen:
                continue
            seen.add(key)
            out.append(en)
    return out


def run(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def probe_duration(path: Path) -> float:
    r = run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "default=noprint_wrappers=1:nokey=1", str(path)])
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0.0


def has_encoder(name: str) -> bool:
    r = run(["ffmpeg", "-hide_banner", "-encoders"])
    return name in r.stdout


def encode(src: Path, dest: Path, sample_rate: int, bitrate: str,
           normalize: bool, fmt: str, src_pcm_rate: int | None = None) -> tuple[bool, str]:
    """统一编码到目标格式（单声道）。返回 (成功, 错误说明)。

    src_pcm_rate 非空时表示 src 是**裸 PCM**（s16le/单声道/该采样率），
    必须显式给 -f/-ar/-ac，否则 ffmpeg 无法从 .pcm 后缀推断而报
    "Invalid data found when processing input"。
    """
    cmd = ["ffmpeg", "-y", "-loglevel", "error"]
    if src_pcm_rate:
        cmd += ["-f", "s16le", "-ar", str(src_pcm_rate), "-ac", "1"]
    cmd += ["-i", str(src), "-ac", "1", "-ar", str(sample_rate)]
    if fmt == "m4a":
        # aac_at = Apple AudioToolbox，比 ffmpeg 内置 aac 质量好且严格守码率；
        # 不可用时退回内置 aac（会自行压到更低码率，体积更小但质量略降）。
        enc = "aac_at" if has_encoder("aac_at") else "aac"
        cmd += ["-c:a", enc, "-b:a", bitrate, "-f", "mp4"]
    else:
        cmd += ["-c:a", "libmp3lame", "-b:a", bitrate]
    if normalize:
        # 单词音频只有 0.5~2s，loudnorm 需要更长窗口才准；用 dynaudnorm 更稳
        cmd += ["-af", "dynaudnorm=f=150:g=9:p=0.9"]
    cmd.append(str(dest))
    r = run(cmd)
    if r.returncode != 0 or not dest.exists():
        return False, (r.stderr or "").strip()[:120]
    return True, ""


# ── 静音治理（2026-11-08）──────────────────────────────────────────────
# edge-tts 在词首固定留 ~0.22s、词尾留 0.6~0.95s 静音。九册实测：整册 2194s 里
# **只有 545s 是有声的（静音占 75%）** —— 因此「说完还要干等近一秒」不是错觉，
# 是音轨里真有这么多空白。这里统一：裁掉首尾静音 → 前置 LEAD_MS → 后置 HOLD_MS。
#
#   LEAD_MS  词前的空白。**不是「让起音不贴着点击」这么简单** —— 它同时是小程序取片的
#            容错余量，见下面那条 ★。
#   HOLD_MS  词后留一点，避免判停（speech.js 的 elapsed >= dur - TAIL_PAD）把尾音掐掉。
#
# 顺带的好处：sprite 时长直接砍到约 43%，32 kbps 原声反而比 24 kbps 精简版更小。
#
# ★ 2026-11-08 100 → 250 ms：**原来的 0.1s 是零余量，短词在小程序里被切掉词首**。
#   实测（pep-topic 156 词解码后逐词扫描首个非静音点）：155 个词的前导静音精确等于
#   0.100s，尾部 0.269s，片段中位数 0.92s，最短的 `it` 只有 0.68s（真正语音 0.33s）。
#   网页端 HtmlAudioElement 的 currentTime 定位精确到样本，所以网页一直正常；
#   小程序 InnerAudioContext 的 `startTime` 在真机（尤其 Android）上落点会偏晚，
#   偏差一旦超过 0.1s 就直接吃进词首语音 —— 越短的词越明显，用户报的正是
#   「序列配对里的疑问词（who/what/when/where/why/how）读音不全、前面像被截断」。
#   加长到 0.25s 后，配合 speech.js 的 SEEK_GUARD（再提前 0.15s 起播），
#   总余量 0.40s，足以吸收真机 seek 误差，同时词间隔仍有 0.5s 不会串到上一个词。
#   ⚠️ 别再往回调小：这 0.25s 里没有一毫秒是多余的，它买的就是「seek 偏晚也不切词」。
TRIM_ENABLED = True
LEAD_MS = 250
HOLD_MS = 250
TRIM_THRESHOLD = 400      # 低于 ≈ -38 dBFS 视为静音（16 bit 满幅 32767）


def _decode_pcm(path: Path, sample_rate: int) -> bytes:
    """解成裸 PCM（s16le / 单声道）。注意不能用 run()：它开了 text=True，会把二进制读坏。"""
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path),
                        "-f", "s16le", "-ac", "1", "-ar", str(sample_rate), "-"],
                       capture_output=True)
    if r.returncode != 0:
        raise RuntimeError("解码失败: " + r.stderr.decode("utf-8", "ignore")[:120])
    return r.stdout


def condition_word(raw: Path, dest: Path, sample_rate: int, bitrate: str,
                   normalize: bool, fmt: str) -> tuple[bool, str]:
    """裁掉首尾静音 + 前置 LEAD_MS + 后置 HOLD_MS，然后编码成 dest。"""
    import array

    try:
        pcm = _decode_pcm(raw, sample_rate)
    except RuntimeError as e:
        return False, str(e)[:120]
    a = array.array("h")
    a.frombytes(pcm[:len(pcm) - len(pcm) % 2])
    if not a:
        return False, "空音频"

    i, j = 0, len(a) - 1
    while i <= j and abs(a[i]) < TRIM_THRESHOLD:
        i += 1
    while j > i and abs(a[j]) < TRIM_THRESHOLD:
        j -= 1
    if j <= i:                       # 整段都是静音：原样保留，交给上层判时长
        i, j = 0, len(a) - 1
    body = a[i:j + 1]
    padded = array.array("h", [0]) * int(sample_rate * LEAD_MS / 1000) + body \
        + array.array("h", [0]) * int(sample_rate * HOLD_MS / 1000)

    with tempfile.TemporaryDirectory() as td:
        p = Path(td) / "c.pcm"
        p.write_bytes(padded.tobytes())
        ok, err = encode(p, dest, sample_rate, bitrate, normalize, fmt,
                         src_pcm_rate=sample_rate)
    if not ok:
        return False, f"编码失败: {err}"
    return True, ""


def synth_say(word: str, dest: Path, voice: str, rate: int, sample_rate: int,
              bitrate: str, normalize: bool, fmt: str) -> tuple[bool, str]:
    """say → aiff → 目标格式。"""
    with tempfile.TemporaryDirectory() as td:
        aiff = Path(td) / "t.aiff"
        r = run(["say", "-v", voice, "-r", str(rate), "-o", str(aiff), word])
        if r.returncode != 0 or not aiff.exists():
            return False, f"say 失败: {r.stderr.strip()[:120]}"
        if TRIM_ENABLED:
            ok, err = condition_word(aiff, dest, sample_rate, bitrate, normalize, fmt)
        else:
            ok, err = encode(aiff, dest, sample_rate, bitrate, normalize, fmt)
        if not ok:
            return False, f"编码失败: {err}"
    dur = probe_duration(dest)
    if dur <= 0.08:
        return False, f"时长异常 {dur:.3f}s"
    return True, f"{dur:.2f}s"


def synth_edge(word: str, dest: Path, voice: str, edge_rate: str, sample_rate: int,
               bitrate: str, normalize: bool, fmt: str) -> tuple[bool, str]:
    """edge-tts 直出 mp3 → 转目标格式。"""
    try:
        import asyncio
        import edge_tts
    except ImportError:
        return False, "未安装 edge-tts（pip install edge-tts）"

    with tempfile.TemporaryDirectory() as td:
        raw = Path(td) / "raw.mp3"
        try:
            async def go():
                await edge_tts.Communicate(word, voice, rate=edge_rate).save(str(raw))
            asyncio.run(go())
        except Exception as e:                      # 网络抖动、限流、音色名错误
            return False, f"edge 失败: {str(e)[:120]}"
        if not raw.exists() or raw.stat().st_size < 512:
            return False, "edge 返回空音频"
        if TRIM_ENABLED:
            ok, err = condition_word(raw, dest, sample_rate, bitrate, normalize, fmt)
        else:
            ok, err = encode(raw, dest, sample_rate, bitrate, normalize, fmt)
        if not ok:
            return False, f"编码失败: {err}"
    dur = probe_duration(dest)
    if dur <= 0.08:
        return False, f"时长异常 {dur:.3f}s"
    return True, f"{dur:.2f}s"


def make_silence(dest: Path, sample_rate: int, bitrate: str, fmt: str) -> None:
    src = ["-f", "lavfi", "-i", f"anullsrc=r={sample_rate}:cl=mono", "-t", str(SILENCE_SEC)]
    if fmt == "m4a":
        cmd = ["ffmpeg", "-y", "-loglevel", "error"] + src + \
              ["-c:a", "aac_at" if has_encoder("aac_at") else "aac", "-b:a", bitrate, "-f", "mp4", str(dest)]
    else:
        cmd = ["ffmpeg", "-y", "-loglevel", "error"] + src + \
              ["-c:a", "libmp3lame", "-b:a", bitrate, str(dest)]
    run(cmd)


def decode_pcm(path: Path, sample_rate: int) -> bytes:
    """解码成 s16le / 单声道 / 指定采样率的原始 PCM。"""
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path),
                        "-f", "s16le", "-ac", "1", "-ar", str(sample_rate), "-"],
                       capture_output=True)
    return r.stdout


def build_sprite(bag: Path, words: list, files: dict, sample_rate: int, bitrate: str,
                 fmt: str) -> tuple[int, int]:
    """把整册拼成一个音频 + 偏移索引。返回 (词数, sprite 字节数)。

    做法：逐词解码成 PCM，在内存里按「前静音 + 词 + 后静音」拼起来，
    记录每个词首/末样本的位置（换算成秒），最后整体编码一次。
    这样偏移是**按样本精确计算**的，不依赖容器的 seek 精度。
    """
    head = int(sample_rate * SPRITE_HEAD_MS / 1000)
    tail = int(sample_rate * SPRITE_TAIL_MS / 1000)
    sil_head = b"\x00\x00" * head
    sil_tail = b"\x00\x00" * tail

    parts, entries, pos = [], [], 0
    for w in words:
        p = bag / files[w]
        if not p.exists():
            continue
        data = decode_pcm(p, sample_rate)
        n = len(data) // 2
        if n <= 0:
            continue
        start = pos + head
        end = start + n
        parts += [sil_head, data, sil_tail]
        entries.append([w, round(start / sample_rate, 3), round(end / sample_rate, 3)])
        pos = end + tail

    if not entries:
        return 0, 0

    sprite = bag / f"sprite.{FORMAT_EXT[fmt]}"
    with tempfile.TemporaryDirectory() as td:
        raw = Path(td) / "sprite.pcm"
        raw.write_bytes(b"".join(parts))
        ok, err = encode(raw, sprite, sample_rate, bitrate, False, fmt,
                         src_pcm_rate=sample_rate)
        if not ok:
            raise RuntimeError(f"sprite 编码失败: {err}")

    (bag / "sprite.json").write_text(json.dumps({
        "sampleRate": sample_rate,
        "headMs": SPRITE_HEAD_MS, "tailMs": SPRITE_TAIL_MS,
        "duration": round(pos / sample_rate, 3),
        "words": entries,
    }, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return len(entries), sprite.stat().st_size


def main() -> int:
    # 静音治理的开关允许命令行覆盖，必须在任何 LEAD_MS 读取之前声明
    global TRIM_ENABLED, LEAD_MS, HOLD_MS
    ap = argparse.ArgumentParser()
    ap.add_argument("--book", nargs="+", default=None,
                    help="册次 id，可多个；all = 全部人教版册次")
    ap.add_argument("--engine", choices=sorted(ENGINE_DEFAULTS), default="say")
    ap.add_argument("--voice", default=None,
                    help="say 传 macOS 语音名；edge 传 en-US-JennyNeural 这类名")
    ap.add_argument("--rate", type=int, default=150, help="say 的语速（词/分钟）")
    ap.add_argument("--edge-rate", default="-10%", help="edge 的语速偏移")
    ap.add_argument("--format", choices=sorted(FORMAT_EXT), default="m4a")
    ap.add_argument("--bitrate", default=None, help="留空用引擎默认")
    ap.add_argument("--sample-rate", type=int, default=None)
    ap.add_argument("--normalize", action="store_true", help="响度归一")
    ap.add_argument("--jobs", type=int, default=1, help="并发数（edge 建议 3~6）")
    ap.add_argument("--sprite", action="store_true", help="额外产出整册单文件 + 偏移索引")
    ap.add_argument("--lead-ms", type=int, default=LEAD_MS,
                    help=f"词前留的空白毫秒（默认 {LEAD_MS}）")
    ap.add_argument("--hold-ms", type=int, default=HOLD_MS,
                    help=f"词后留的静音毫秒（默认 {HOLD_MS}）")
    ap.add_argument("--no-trim", dest="trim", action="store_false",
                    help="不裁剪首尾静音（2026-11-08 之前的旧行为：静音占 75%%）")
    ap.add_argument("--prune", action="store_true",
                    help="生成 sprite 后删除单词文件（只适合确定只走 sprite 的册）")
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--check", action="store_true", help="只核对产物")
    args = ap.parse_args()

    TRIM_ENABLED = args.trim
    LEAD_MS = args.lead_ms
    HOLD_MS = args.hold_ms

    def_voice, def_sr, def_br = ENGINE_DEFAULTS[args.engine]
    voice = args.voice or def_voice
    sample_rate = args.sample_rate or def_sr
    bitrate = args.bitrate or def_br
    fmt = args.format
    ext = FORMAT_EXT[fmt]

    need = ["ffmpeg", "ffprobe"] + (["say"] if args.engine == "say" else [])
    for tool in need:
        if not shutil.which(tool):
            print(f"缺少命令: {tool}", file=sys.stderr)
            return 2

    books = load_books()
    want = args.book or ["pep-3-1"]
    if "all" in want:
        targets = books
    else:
        by_id = {b["id"]: b for b in books}
        missing = [x for x in want if x not in by_id]
        if missing:
            print(f"未知册次: {missing}（可用: {list(by_id)[:5]}…）", file=sys.stderr)
            return 2
        targets = [by_id[x] for x in want]

    out_root = Path(args.out) / "word-match"
    out_root.mkdir(parents=True, exist_ok=True)
    if not args.check:
        make_silence(out_root / f"silence.{ext}", sample_rate, bitrate, fmt)

    def synth(word: str, dest: Path):
        if args.engine == "say":
            return synth_say(word, dest, voice, args.rate, sample_rate, bitrate, args.normalize, fmt)
        return synth_edge(word, dest, voice, args.edge_rate, sample_rate, bitrate, args.normalize, fmt)

    total_new = total_skip = 0
    failures = []
    for book in targets:
        bid = book["id"]
        bag = out_root / bid
        bag.mkdir(parents=True, exist_ok=True)
        words = uniq_words(book)
        index = {"bookId": bid, "label": book.get("label", ""),
                 "engine": args.engine, "voice": voice,
                 "rate": args.edge_rate if args.engine == "edge" else args.rate,
                 "sampleRate": sample_rate, "bitrate": bitrate, "format": fmt,
                 "words": {}}
        done = 0

        todo = []
        for en in words:
            slug = slugify(en)
            if not slug:
                failures.append((bid, en, "slug 为空"))
                continue
            dest = bag / f"{slug}.{ext}"
            index["words"][en] = f"{slug}.{ext}"
            if args.check:
                if dest.exists() and probe_duration(dest) > 0.08:
                    done += 1
                else:
                    failures.append((bid, en, "缺失"))
                continue
            if dest.exists() and not args.force:
                total_skip += 1
                done += 1
            else:
                todo.append((en, dest))

        if todo:
            jobs = max(1, args.jobs)
            with ThreadPoolExecutor(max_workers=jobs) as pool:
                futs = {pool.submit(synth, en, dest): (en, dest) for en, dest in todo}
                for n, fut in enumerate(as_completed(futs), 1):
                    en, _dest = futs[fut]
                    try:
                        ok, msg = fut.result()
                    except Exception as e:              # 单条异常不能打断整册
                        ok, msg = False, f"{type(e).__name__}: {e}"
                    if ok:
                        total_new += 1
                        done += 1
                    else:
                        failures.append((bid, en, msg))
                    if n % 50 == 0 or n == len(futs):
                        print(f"  {bid} … {n}/{len(futs)}", flush=True)

        index["count"] = done
        size_kb = sum(f.stat().st_size for f in bag.glob(f"*.{ext}")) / 1024
        line = f"{bid} ({book.get('label','')}): {done}/{len(words)} 个 · {size_kb:.0f} KB · {args.engine}/{voice}"

        if args.sprite and not args.check and done == len(words):
            n, sbytes = build_sprite(bag, words, index["words"], sample_rate, bitrate, fmt)
            line += f" · sprite {n} 词 / {sbytes/1024:.0f} KB"
            if args.prune:
                removed = 0
                for f in bag.glob(f"*.{ext}"):
                    if f.name.startswith("sprite"):
                        continue
                    f.unlink()
                    removed += 1
                line += f" · 已删单词文件 {removed} 个"

        (bag / "index.json").write_text(
            json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(line)

    if args.check:
        print(f"\n核对完成：失败 {len(failures)} 个")
    else:
        print(f"\n新生成 {total_new} 个，跳过已存在 {total_skip} 个，失败 {len(failures)} 个")
    for bid, en, msg in failures[:20]:
        print(f"  ✗ {bid} / {en}: {msg}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
