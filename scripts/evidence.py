#!/usr/bin/env python3
"""Extract selected local PDF pages and video frames into a new private batch."""
import argparse
from datetime import datetime, timezone
from decimal import Decimal
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess


def local_file(value):
    # Reject protocols, network shares, device names and non-regular files.
    if value.startswith(("//", "\\\\")) or re.match(r"^[a-zA-Z][\w+.-]*:", value) and not (
            os.name == "nt" and re.match(r"^[A-Za-z]:[\\/]", value)):
        raise ValueError("请指定本机文件，不能使用网址、协议或网络共享路径")
    path = Path(value).expanduser().resolve(strict=True)
    if str(path).startswith(("//", "\\\\")) or not path.is_file():
        raise ValueError("输入须为本机普通文件")
    return path


def selections(raw, video=False):
    values = [item.strip() for item in raw.split(",")]
    pattern = r"[0-9]{1,9}(?:\.[0-9]{1,6})?" if video else r"[1-9][0-9]{0,7}"
    if not all(re.fullmatch(pattern, v) for v in values):
        raise ValueError("秒数须非负，最多六位小数" if video else "页码从 1 开始，多个页码用英文逗号分隔")
    return list(dict.fromkeys(map(Decimal if video else int, values)))


def identify(path):
    sha = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            sha.update(chunk)
    return {"file": path.name, "bytes": path.stat().st_size, "sha256": sha.hexdigest()}


def run(args, result):
    process = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.PIPE, timeout=180, check=False)
    if process.returncode or not result.is_file():
        raise ValueError(f"{args[0]} 未能生成 {result.name}。请检查页码、时长、文件格式或加密状态")
    if result.suffix == ".png":
        with result.open("rb") as image:
            if image.read(8) != b"\x89PNG\r\n\x1a\n":
                raise ValueError(f"{result.name} 无有效图像")


def collect(args):
    if not re.fullmatch(r"[\w-]{1,64}", args.batch):
        raise ValueError("批次名限 1 到 64 个汉字、字母、数字、下划线或短横线")
    if not (args.pdf or args.video):
        raise ValueError("至少提供一对 --pdf / --pages 或 --video / --times")
    inputs, pages, times, tools = {}, [], [], []
    for kind, items in (("pdf", args.pages), ("video", args.times)):
        name = getattr(args, kind)
        if (name is None) != (items is None):
            raise ValueError(f"--{kind} 和 --{'pages' if kind == 'pdf' else 'times'} 需要同时提供")
        if name is not None:
            inputs[kind] = local_file(name)
            if kind == "pdf":
                pages = selections(items)
                tools += ["pdftoppm", "pdftotext"]
            else:
                times = selections(items, video=True)
                tools.append("ffmpeg")
    for tool in tools:
        if not shutil.which(tool):
            raise ValueError(f"缺少本地命令 {tool}。PDF 需要 Poppler，视频需要 FFmpeg")
    root = Path.cwd()
    for level in ("private", "evidence"):
        root /= level
        if root.is_symlink():
            raise ValueError(f"私有目录 {level} 不允许指向符号链接")
        root.mkdir(mode=0o700, exist_ok=True)
    folder = root / args.batch
    try:
        folder.mkdir(mode=0o700)
    except FileExistsError:
        raise ValueError("批次已存在，请改用新批次名") from None
    try:
        records = []
        index = {"created_utc": datetime.now(timezone.utc).isoformat(),
                 "sources": {k: identify(p) for k, p in inputs.items()}, "items": records}
        for number in pages:
            base = folder / f"page-{number:04d}"
            png, txt = base.with_suffix(".png"), base.with_suffix(".txt")
            span = ["-f", str(number), "-l", str(number)]
            run(["pdftoppm", *span, "-singlefile", "-scale-to", "3200", "-png", inputs["pdf"], base], png)
            run(["pdftotext", *span, "-layout", "-enc", "UTF-8", "-nopgbrk", inputs["pdf"], txt], txt)
            records.append({"source": "pdf", "page": number, "image": png.name, "text": txt.name,
                            "has_text": bool(txt.read_text("utf-8").strip())})
        for instant in times:
            png = folder / f"frame-{int(instant*1000000):012d}us.png"
            run(["ffmpeg", "-nostdin", "-loglevel", "error", "-n", "-protocol_whitelist", "file",
                 "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv",
                 "-ss", format(instant, "f"), "-i", inputs["video"], "-map", "0:V:0",
                 "-frames:v", "1", "-update", "1", png], png)
            records.append({"source": "video", "requested_seconds": float(instant), "image": png.name})
        for record in records:
            record.update(room="", measurements_mm=[], confidence=None, notes="")
        (folder / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", "utf-8")
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)  # Only this invocation's fresh batch.
        raise
    print(f"已存入 private/evidence/{args.batch}/index.json，共 {len(pages)} 页、{len(times)} 帧。尺寸与可信度待核对。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="本地提取设计资料。PDF 需 Poppler，视频需 FFmpeg。只将新批次写到 private/evidence/。")
    parser.add_argument("--batch", required=True, help="新批次名")
    parser.add_argument("--pdf", help="本机 PDF 路径")
    parser.add_argument("--pages", help="从 1 开始的页码，如 1,2")
    parser.add_argument("--video", help="本机视频路径，如 MP4、MOV 或 WebM")
    parser.add_argument("--times", help="取帧时间，单位为秒，如 0,3.5,12")
    os.umask(0o077)
    try:
        collect(parser.parse_args())
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as error:
        parser.error(str(error))
