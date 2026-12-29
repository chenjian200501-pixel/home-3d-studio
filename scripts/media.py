"""Local visual evidence for design. All measurements are image-space estimates."""
from __future__ import annotations

import json
import math
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps


def _local(path: Path) -> Path:
    def check_name(name):
        if name.startswith(("//", "\\\\")) or (
            re.match(r"^[a-zA-Z][\w+.-]*:", name)
            and not (os.name == "nt" and re.match(r"^[a-zA-Z]:[\\/]", name))
        ):
            raise ValueError("请使用本机文件，不能使用网址或共享路径。")

    check_name(str(path))
    try:
        path = Path(path).expanduser().resolve(strict=True)
        check_name(str(path))
        if path.is_file() and path.stat().st_size > 0:
            return path
    except (OSError, RuntimeError):
        pass
    raise ValueError("输入文件为空或无法读取。")


def _video_input(path: Path) -> list[str]:
    # Force a self-contained demuxer before probing. Never open playlists, text
    # lists or image sequences, even when a file has been renamed to .mp4.
    with path.open("rb") as stream:
        head = stream.read(16)
    if head[4:8] in (b"ftyp", b"wide", b"mdat", b"moov", b"free"):
        args = ["-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0"]
    elif head.startswith(b"\x1aE\xdf\xa3"):
        args = ["-f", "matroska"]
    elif head.startswith(b"RIFF") and head[8:12] == b"AVI ":
        args = ["-f", "avi"]
    else:
        raise ValueError("请使用本地 MP4、MOV、WebM、MKV 或 AVI 视频。")
    return ["-v", "error", "-protocol_whitelist", "file", "-format_whitelist",
            "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi", *args, "-i", str(path)]


def _run(command, cwd: Path, timeout: int):
    try:
        return subprocess.run(command, cwd=cwd, check=True, timeout=timeout,
                              stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                              stdout=subprocess.PIPE).stdout
    except FileNotFoundError:
        raise ValueError(f"找不到 {command[0]}，请安装 FFmpeg 并检查命令路径。") from None
    except subprocess.TimeoutExpired:
        raise ValueError("视频解码超时，请截取一段较短的室内视频。") from None
    except subprocess.CalledProcessError:
        raise ValueError("视频无法解码，请核对格式、文件完整性和 FFmpeg 版本。") from None


def _extract(path: Path, folder: Path) -> float:
    source = _video_input(path)
    raw = _run(["ffprobe", "-select_streams", "V:0", "-show_entries",
                "stream=width,height,duration:format=duration", "-of", "json", *source], folder, 30)
    try:
        data = json.loads(raw)
        video = data["streams"][0]
        duration = float(video.get("duration", data.get("format", {}).get("duration")))
        pixels = int(video["width"]) * int(video["height"])
        if not math.isfinite(duration) or duration <= 0 or not 0 < pixels <= 40_000_000:
            raise ValueError
    except (ValueError, TypeError, KeyError, IndexError):
        raise ValueError("没有可用的视频轨道，或视频的时长、分辨率异常。") from None

    # PNG filenames carry presentation timestamps in milliseconds, including
    # variable-frame-rate recordings. FFmpeg applies display rotation first.
    step = max(0.08, duration / 48)
    filters = (f"setpts=PTS-STARTPTS,select='gte(t,selected_n*{step:.8f})',"
               "scale=480:480:force_original_aspect_ratio=decrease,setsar=1")
    _run(["ffmpeg", "-nostdin", "-n", *source, "-map", "0:V:0", "-vf", filters,
          "-frames:v", "48", "-vsync", "0", "-enc_time_base", "1:1000",
          "-c:v", "png", "-frame_pts", "1", "-f", "image2", "%012d.png"], folder, 240)
    return duration


def _measure(path: Path):
    with Image.open(path, formats=["PNG"]) as image:
        rgb = np.asarray(image.convert("RGB"))
    if min(rgb.shape[:2]) < 12:
        raise ValueError("视频画幅过窄，无法比较画面明暗。")
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    sharpness = float(cv2.Laplacian(gray, cv2.CV_32F).var())
    light = gray.astype(np.float32) / 255
    low, high = np.percentile(light, [5, 95])
    brightness = float(light.mean())
    if brightness < 0.015 or brightness > 0.985:
        return None   # Blank transitions and clipped frames.
    visible = (light > 0.06) & (light < 0.94)
    colors = rgb[visible] if visible.any() else rgb.reshape(-1, 3)
    red, _, blue = colors.astype(np.float32).mean(axis=0)
    warmth = float(np.clip((red - blue) / 100, -1, 1))
    # Avoid claiming a bright wall, lamp or reflection is a window.
    height = len(light)
    bands = np.array_split(light[height // 6:height * 5 // 6], 3, axis=1)
    levels = np.array([band.mean() for band in bands])
    strongest = int(np.argmax(levels))
    side = "不明显"
    if levels[strongest] > 0.55 and np.ptp(levels) > 0.16 and np.diff(np.sort(levels))[-1] > 0.08:
        side = ("画面左侧", "画面中部", "画面右侧")[strongest]
    info = {"time": int(path.stem) / 1000, "brightness": round(brightness, 3),
            "warmth": round(warmth, 3), "contrast": round(float(high - low), 3),
            "bright_side": side, "sharpness": round(sharpness, 1)}
    signature = cv2.resize(rgb, (24, 16), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    quality = (0.5 * min(1, math.log1p(sharpness) / 7) + 0.3 * info["contrast"]
               + 0.2 * float(visible.mean()))
    return info, signature, quality, path


def _choose(samples, duration):
    # Greedy coverage with a quality preference. Compare against *all* chosen
    # views, so a return to the entrance does not duplicate the first frame.
    chosen = [max(samples, key=lambda frame: frame[2])]
    while len(chosen) < 9:
        best, score = None, -1
        for frame in samples:
            distance = min(float(np.abs(frame[1] - old[1]).mean()) for old in chosen)
            if distance < 0.055:
                continue
            gap = min(abs(frame[0]["time"] - old[0]["time"]) for old in chosen)
            rank = frame[2] + min(0.35, distance) + 0.16 * min(1, 6 * gap / duration)
            if rank > score:
                best, score = frame, rank
        if best is None:
            break
        chosen.append(best)
    return sorted(chosen, key=lambda frame: frame[0]["time"])


def _preview(chosen, path):
    columns = min(3, len(chosen))
    width, height = 384, 264
    sheet = Image.new("RGB", (columns * width, math.ceil(len(chosen) / columns) * height),
                      "#202426")
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=17)
    for index, (info, _, _, frame) in enumerate(chosen):
        x, y = index % columns * width, index // columns * height
        with Image.open(frame) as image:
            image.thumbnail((width - 12, height - 36))
            sheet.paste(image, (x + (width - image.width) // 2, y + (height - 30 - image.height) // 2))
        minutes, seconds = divmod(info["time"], 60)
        draw.text((x + 9, y + height - 25), f"{int(minutes):02}:{seconds:06.3f}",
                  font=font, fill="#faf6ed")
    sheet.save(path, quality=88)


def analyze_video(path: Path, out: Path) -> dict:
    """Extract at most 48 candidates and leave only a contact sheet in out."""
    with TemporaryDirectory(dir=out) as tmp:
        folder = Path(tmp)
        duration = _extract(_local(path), folder)
        files = sorted(folder.glob("*.png"))
        samples = [sample for file in files if (sample := _measure(file)) is not None]
        if not samples:
            raise ValueError("未找到可用画面，请检查视频是否空白或曝光异常。")
        chosen = _choose(samples, duration)
        _preview(chosen, folder / "preview.jpg")
        (folder / "preview.jpg").replace(out / "video-preview.jpg")

    frames = [frame[0] for frame in chosen]
    warnings = ["明暗和冷暖受相机曝光、白平衡和室内陈设影响。画面亮区无法确定窗户朝向或实际照度。"]
    if len(chosen) == 1:
        warnings.append("仅筛出一个视角，建议补拍出入口和相邻房间。")
    if all(frame["sharpness"] < 12 for frame in frames):
        warnings.append("画面细节较少，建议在门窗和墙角处停稳后补拍。")
    summary = {key: round(float(np.mean([f[key] for f in frames])), 3)
               for key in ("brightness", "warmth", "contrast")}
    return {**summary, "duration": round(duration, 3), "sampled": len(files),
            "frames": frames, "warnings": warnings}


def _style_pixels(path: Path):
    try:
        with Image.open(path, formats=["JPEG", "PNG", "WEBP"]) as im:
            if im.width * im.height > 50_000_000 or getattr(im, "is_animated", False):
                raise ValueError("请使用不超过 5000 万像素的静态参考图。")
            im.thumbnail((512, 512))
            # Each reference contributes the same area, independent of its resolution.
            rgba = ImageOps.exif_transpose(im).convert("RGBA").resize((128, 128), Image.Resampling.BOX)
            pixels = np.asarray(rgba, dtype=np.float32).reshape(-1, 4)
    except (OSError, SyntaxError, Image.DecompressionBombError):
        raise ValueError("参考图无法读取，请提供完整的 JPEG、PNG 或 WebP 图片。") from None
    valid = pixels[:, 3] > 127
    if not valid.any():
        raise ValueError("参考图完全透明，无法提取颜色。")
    return pixels[valid, :3], np.repeat(np.arange(128), 128)[valid] / 128


def _tones(path: Path):
    rgb, y = _style_pixels(path)
    red, green, blue = rgb.T
    value = rgb @ [0.299, 0.587, 0.114]
    chroma = np.ptp(rgb, axis=1)
    warm = (red > green) & (green > blue) & (chroma > 14) & (chroma < 135)
    mid = (value > 32) & (value < 229)
    lower = (y >= 0.68) & mid
    center = (y >= 0.38) & (y < 0.75) & mid

    def tone(*masks):
        for mask in masks:
            if mask.mean() >= 0.018:
                return np.median(rgb[mask], axis=0)
        return np.median(rgb, axis=0)

    wall = tone((y < 0.53) & (value >= np.percentile(value, 60)) & (chroma < 72),
                (y < 0.53) & (value >= np.percentile(value, 50)), y < 0.53)
    oak = tone(lower & warm, lower, warm & mid, y >= 0.68)
    wood = tone(warm & mid & (value < min(158, oak.mean() - 18)), warm & mid,
                mid & (value < 135), lower)
    fabric = tone(center & (chroma < 50) & (value < wall.mean() - 10), center & (chroma < 75), center)
    # Compare hues independently of lightness, so a small colored cushion
    # can stand out even when the floor occupies most of the vivid pixels.
    tint = rgb - rgb.mean(axis=1, keepdims=True)
    separation = np.minimum.reduce([
        np.linalg.norm(tint - (base - base.mean()), axis=1)
        for base in (wall, oak, wood, fabric)
    ])
    distinct = (chroma >= 25) & (separation >= max(24, np.percentile(separation, 90)))
    vivid = chroma >= max(26, np.percentile(chroma, 88))
    saturated = (chroma > 18) & (chroma > 0.22 * value)
    accent = tone(center & saturated & ~warm, mid & distinct, mid & vivid,
                  mid & (value < np.percentile(value, 20)), mid)
    return {"wall": wall, "wood": wood, "oak": oak, "fabric": fabric, "accent": accent}, (
        float(value.mean()), float((red - blue).mean()), float(np.percentile(value, 90) - np.percentile(value, 10))
    )


def _swatch(color, low, high, max_chroma):
    level = float(color @ [0.299, 0.587, 0.114])
    tint = (color - level) * min(1.0, max_chroma / max(1.0, float(np.ptp(color))))
    result = np.clip(np.rint(np.clip(level, low, high) + tint), 0, 255)
    return "#" + "".join(f"{int(channel):02x}" for channel in result)


def analyze_style(paths: list[Path], out: Path) -> dict:
    """Suggest coordinated material colors. Do not retain or export source images."""
    if not paths:
        raise ValueError("请至少提供一张参考图。")
    colors, stats = zip(*(_tones(_local(path)) for path in paths))
    # Keep tonal separation under the same virtual lighting, even for a
    # monochrome reference. The material names are proposed uses for colors.
    limits = {"wall": (185, 244, 40), "wood": (59, 137, 85), "oak": (150, 209, 76),
              "fabric": (112, 199, 55), "accent": (47, 166, 115)}
    palette = {role: _swatch(np.mean([item[role] for item in colors], axis=0), *limit)
               for role, limit in limits.items()}
    brightness, warmth, contrast = np.mean(stats, axis=0)
    base = "浅色" if brightness > 164 else "深色" if brightness < 110 else "中等明度"
    temperature = "暖调" if warmth > 10 else "冷调" if warmth < -10 else "中性调"
    label = f"{base}{temperature}，明暗对比" + ("鲜明" if contrast > 105 else "柔和")
    warnings = ["色板按参考图中的颜色和位置搭配，墙地面和家具用色需对照实物样板确认。"]
    if contrast < 12:
        warnings.append("参考图明暗变化较少，已拉开不同材质的明度。")
    if np.ptp(np.array(stats)[:, 1]) > 48:
        warnings.append("参考图之间的冷暖差异较大，色板取各图的平均色。")
    return {"palette": palette, "label": label, "warnings": warnings, "count": len(paths)}
