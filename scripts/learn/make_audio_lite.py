#!/usr/bin/env python3
"""把整册 sprite 转成小程序用的转码版（默认 24 kbps / 24 kHz 单声道）。

⚠️ **2026-11-08 起导出链不再使用本脚本**（保留仅作应急）。
   原因：`gen_word_audio.py` 加了静音裁剪（每册时长砍掉约 38%），省下的体积足够
   直接用 32 kbps 原声母版进小程序（9 册总包 8.18 MB → 7.39 MB），
   `MiniprogramExporter.readAudio` 现在只读 `static/audio/word-match/`。
   真要用它，得同时把 readAudio 的根目录改回 word-match-lite/。

它本来是干什么的：
  网页端没有包体限制，用母版（32 kbps / 24 kHz）；
  小程序受微信限制（主包/单册分包 ≤ 2 MB），当时单册母版就有 3~4 MB，装不进分包，
  必须换更省的编码。24 kbps 下小学 8 册 7.27 MB → 5.50 MB。

⚠️ 码率下限是 24 kbps，别再往下压：
  2026-10-31 之前用过 12 kbps（实际 7.5 kbps / 16 kHz 单声道），
  用户实测「压缩后的音质没法听」，要求整批丢弃 —— 那批文件已删除，不再保留。
  所以本脚本现在硬拒 < 20 kbps 的参数，默认 24 kbps。

为什么偏移索引可以直接复用：
  sprite.json 里存的是「秒」，重编码只改采样点数、不改时长 ——
  实测 aac_at 重编码前后时长差 0.0 ms，对判停完全无影响。
  所以这里只转 m4a，sprite.json 原样复制。

用法：
    python3 scripts/learn/make_audio_lite.py                    # 全部已有母版的册
    python3 scripts/learn/make_audio_lite.py --book pep-7-1 pep-8-1
    python3 scripts/learn/make_audio_lite.py --bitrate 20k --sample-rate 24000
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FULL_ROOT = ROOT / "src/main/resources/static/audio/word-match"
LITE_ROOT = ROOT / "src/main/resources/static/audio/word-match-lite"


def encode(src: Path, dest: Path, sample_rate: int, bitrate: str, codec: str) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(src),
         "-ac", "1", "-ar", str(sample_rate), "-c:a", codec, "-b:a", bitrate,
         "-f", "mp4", str(dest)],
        check=True,
    )


def duration(path: Path) -> float:
    r = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        capture_output=True, text=True, check=True)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0.0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--book", nargs="+", default=None, help="册次 id，留空 = 全部已有母版的册")
    ap.add_argument("--bitrate", default="24k")
    ap.add_argument("--sample-rate", type=int, default=24000)
    # aac_at = macOS AudioToolbox：同码率下明显好于 ffmpeg 自带 aac，且时长零漂移（差 0.0 ms）
    ap.add_argument("--codec", default="aac_at", help="aac_at（Apple，推荐）/ aac（ffmpeg 自带）")
    args = ap.parse_args()

    # 12 kbps 那批实测「没法听」，已整批丢弃；这里把下限钉死，防止有人手滑压回去
    min_kbps = 20
    try:
        kbps = float(args.bitrate.rstrip("kK"))
    except ValueError:
        print(f"码率写法看不懂：{args.bitrate}", file=sys.stderr)
        return 2
    if kbps < min_kbps:
        print(f"拒绝执行：{args.bitrate} 低于 {min_kbps} kbps 下限 ——"
              f" 7.5 kbps 那版用户评价「没法听」，24 kbps 才是可听的起点", file=sys.stderr)
        return 2

    if not shutil.which("ffmpeg"):
        print("缺少 ffmpeg", file=sys.stderr)
        return 2

    # 母版目录是生成物、不入库（.gitignore），新克隆的仓库里根本不存在
    if not FULL_ROOT.is_dir():
        print(f"母版目录不存在：{FULL_ROOT}\n"
              f"先跑一次母版生成（音频不入库，需要现场生成）：\n"
              f"    python3 scripts/learn/gen_word_audio.py --book <册号> --engine edge --sprite",
              file=sys.stderr)
        return 2

    bags = sorted(p for p in FULL_ROOT.iterdir() if (p / "sprite.m4a").exists())
    if args.book:
        want = set(args.book)
        bags = [p for p in bags if p.name in want]
        missing = want - {p.name for p in bags}
        if missing:
            print(f"这些册还没有母版 sprite：{sorted(missing)}", file=sys.stderr)
            return 2

    total_src = total_dst = 0
    print(f"{'册次':<12} {'母版':>9} {'转码版':>9} {'比例':>6}  时长差")
    for bag in bags:
        src = bag / "sprite.m4a"
        dest = LITE_ROOT / bag.name / "sprite.m4a"
        encode(src, dest, args.sample_rate, args.bitrate, args.codec)
        # sprite.json 原样复制：秒级偏移不受重采样影响（实测时长差 < 0.1 ms）
        shutil.copy2(bag / "sprite.json", LITE_ROOT / bag.name / "sprite.json")

        s, d = src.stat().st_size, dest.stat().st_size
        total_src += s
        total_dst += d
        dd = abs(duration(src) - duration(dest))
        flag = "" if dd < 0.05 else "  ⚠️ 时长差偏大"
        print(f"{bag.name:<12} {s/1024:8.0f}K {d/1024:8.0f}K {d/s:6.3f}  {dd*1000:6.1f} ms{flag}")

    print(f"\n共 {len(bags)} 册：{total_src/1048576:.1f} MB → {total_dst/1048576:.1f} MB"
          f"（{args.bitrate} / {args.sample_rate} Hz）")
    meta = {"bitrate": args.bitrate, "sampleRate": args.sample_rate,
            "books": len(bags), "bytes": total_dst}
    (LITE_ROOT / "manifest.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
