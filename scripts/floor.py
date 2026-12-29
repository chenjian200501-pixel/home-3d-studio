"""Local, axis-aligned floor plan tracing. Coordinates start at the top left."""
from io import BytesIO
from pathlib import Path
import shutil
import subprocess

import cv2
import numpy as np
from PIL import Image, ImageOps


def _read_image(path, page):
    if str(path).startswith(("//", "\\\\")) or "://" in str(path):
        raise ValueError("请使用本机图片或 PDF。")
    path = Path(path).expanduser().resolve()
    if not path.is_file():
        raise ValueError("找不到图纸，请选择本机文件。")
    if type(page) is not int or not 1 <= page <= 100000:
        raise ValueError("PDF 页码须为从 1 开始的整数。")
    source = path
    if path.suffix.lower() == ".pdf":
        binary = shutil.which("pdftoppm")
        if not binary:
            raise ValueError("请安装 Poppler 的 pdftoppm，或将目标页另存为 PNG。")
        result = subprocess.run(
            [binary, "-f", str(page), "-l", str(page), "-singlefile",
             "-scale-to", "2400", "-png", str(path)],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=40)
        if result.returncode or not result.stdout:
            raise ValueError("无法读取指定 PDF 页，请核对页码和文件加密状态。")
        source = BytesIO(result.stdout)
    elif page != 1:
        raise ValueError("仅 PDF 支持选择页码。")
    with Image.open(source, formats=("PNG", "JPEG", "WEBP", "BMP", "TIFF")) as im:
        if im.width * im.height > 48000000:
            raise ValueError("图纸超过 4800 万像素，请先裁出单个户型。")
        im.thumbnail((2400, 2400))
        im = ImageOps.exif_transpose(im)
        if "A" in im.getbands() or "transparency" in im.info:
            rgba = im.convert("RGBA")
            im = Image.new("RGB", im.size, "white")
            im.paste(rgba, mask=rgba.getchannel("A"))
        return np.asarray(im.convert("RGB"))


def _traces(mask, vertical):
    """Return half-open pixel boxes for continuous runs; ignore thin annotation strokes."""
    if vertical:
        mask = mask.T
    short = min(mask.shape)
    length = max(13, round(short * .062) | 1)
    runs = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((1, length), np.uint8))
    stats = cv2.connectedComponentsWithStats(runs)[2]
    for x, y, w, h, area in stats[1:].tolist():
        if not (2 <= h <= short * .065 and w >= max(length, h * 2.1)):
            continue
        # Trim dimension leaders sticking out from a wall on a few rows.
        rows = runs[y:y+h, x:x+w]
        left = x + int(np.median(np.argmax(rows, axis=1)))
        right = x + w - int(np.median(np.argmax(rows[:, ::-1], axis=1)))
        if right - left >= length and area >= .66 * (right - left) * h:
            yield (y, left, y+h, right) if vertical else (left, y, right, y+h)


def _find_walls(gray):
    if min(gray.shape) < 80 or np.ptp(gray) < 30:
        raise ValueError("图纸太小或对比度太低，请换用清晰的户型图。")
    _, mask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
    if cv2.countNonZero(mask) > mask.size * .45:
        raise ValueError("未找到浅底深色的墙线，请换用正视平面图。")
    boxes = list(_traces(mask, False)) + list(_traces(mask, True))
    if not 4 <= len(boxes) <= 500:
        raise ValueError("未识别出清晰的横纵墙线，请裁出单个户型并摆正图纸。")
    thickness = [min(r-l, b-t) for l, t, r, b in boxes]
    limit = np.percentile(thickness, 75) * .30
    boxes = [box for box, thick in zip(boxes, thickness) if thick >= limit]
    xs, ys, ends, bottoms = zip(*boxes)
    x, y = min(xs), min(ys)
    w, h = max(ends) - x, max(bottoms) - y
    if min(w, h) < max(50, .17 * max(w, h)) or w * h < .05 * mask.size:
        raise ValueError("墙线覆盖范围过小，请裁出一个完整户型。")
    return (x, y, w, h), [(l-x, t-y, r-x, b-y) for l, t, r, b in boxes]


def _number_crops(margin, *, side_text=False):
    """Find digit groups near the centre of a plan edge, away from room text."""
    height, width = margin.shape
    span = height if side_text else width
    if min(height, width) < 8:
        return
    ink = cv2.threshold(margin, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)[1]
    stats = cv2.connectedComponentsWithStats(ink)[2][1:]
    if len(stats) > 2000:
        return
    digits = [(x, y, w, h) for x, y, w, h, area in stats.tolist()
              if 6 <= h <= span * .13 and .10*h <= w <= 1.25*h and area > 7]
    if len(digits) > 150:
        return
    seen = set()
    for x, y, w, h in digits:
        row = sorted((l, t, a, b) for l, t, a, b in digits
                     if abs(y+h/2-t-b/2) < h*.3 and .68*h < b < 1.45*h)
        group = []
        for item in row + [(width + height, 0, 0, 0)]:
            if group and item[0] - group[-1][0] - group[-1][2] > h*.66:
                if 4 <= len(group) <= 5:
                    start = group[0][0]
                    stop = max(l+a for l, t, a, b in group)
                    top = min(t for l, t, a, b in group)
                    end = max(t+b for l, t, a, b in group)
                    centre = top+end if side_text else start+stop
                    offset = abs(centre/span - 1)
                    key = (start, stop, top, end)
                    if key not in seen and offset < .3:
                        seen.add(key)
                        crop = margin[top:end, start:stop]
                        yield offset, crop
                group = []
            group.append(item)


def _ocr(binary, crop):
    scale = 48 / crop.shape[0]
    digits = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    digits = cv2.copyMakeBorder(digits, 16, 16, 16, 16, cv2.BORDER_CONSTANT, value=255)
    try:
        result = subprocess.run(
            [binary, "stdin", "stdout", "--psm", "7", "-l", "eng",
             "-c", "tessedit_char_whitelist=0123456789"],
            input=cv2.imencode(".png", digits)[1].tobytes(), stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, timeout=4)
    except (OSError, subprocess.TimeoutExpired):
        return None
    raw = result.stdout.strip()
    if not result.returncode and raw.isdigit() and 4 <= len(raw) <= 5 and not raw.startswith(b"0"):
        number = int(raw)
        if 1800 <= number <= 30000:
            return number
    return None


def _totals(gray, bounds, binary):
    x, y, w, h = bounds
    margins = [(gray[:y, x:x+w], gray[y+h:, x:x+w]),
               (gray[y:y+h, :x].T, gray[y:y+h, x+w:].T)]
    values = []
    for axis, pair in enumerate(margins):
        candidates = [(offset, crop, axis == 1) for strip in pair
                      for offset, crop in _number_crops(strip)]
        if axis == 1:
            candidates += [(offset, crop, False) for strip in pair
                           for offset, crop in _number_crops(strip.T, side_text=True)]
        value = None
        for _, crop, rotated in sorted(candidates, key=lambda item: item[0])[:3]:
            if rotated:
                # The side strip was transposed. Try both reading directions.
                value = _ocr(binary, crop[::-1]) or _ocr(binary, crop[:, ::-1])
            else:
                value = _ocr(binary, crop)
            if value:
                break
        values.append(value)
    return values


def _dimensions(gray, bounds, width, height, warnings):
    w, h = bounds[2:]
    for n in (width, height):
        if n is not None and (type(n) not in (int, float) or not 500 <= n <= 100000):
            raise ValueError("总宽和进深请填写 500 至 100000 之间的毫米数。")
    if width and height:
        if abs(width*h/(w*height) - 1) > .08:
            warnings.append("手填宽深比与图上比例相差超过 8%，已按填写值分别缩放两轴。")
        return round(width), round(height), "manual"
    if width or height:
        warnings.append("只填写了一个方向的尺寸，另一个方向按图上比例推算，请复尺。")
    else:
        binary = shutil.which("tesseract")
        if binary:
            width, height = _totals(gray, bounds, binary)
            if width and height and abs(width*h/(w*height) - 1) > .08:
                warnings.append("识别到的宽深比与图上比例不符，已舍弃这组读数。")
                width = height = None
            if width and height:
                warnings.append("总宽和进深来自图边数字识别，按毫米解释，请核对是否为外墙总尺寸。")
                return width, height, "ocr"
            if width or height:
                inferred = width*h/w if width else height*w/h
                if 1800 <= inferred <= 30000:
                    axis = "总宽" if width else "进深"
                    warnings.append(f"只识别到{axis} {width or height} mm，另一边按图上比例推算，请核对。")
                else:
                    warnings.append("按单边读数推算的另一边超出常见住宅尺寸，已舍弃读数。")
                    width = height = None
        else:
            warnings.append("未检测到 Tesseract，无法读取标注。可手填总宽和进深。")
    if width or height:
        factor = width/w if width else height/h
        return round(w*factor), round(h*factor), "mixed"
    warnings.append("未能确认总尺寸，暂按长边 10000 mm 等比估算。请填写实测尺寸后再生成。")
    factor = 10000 / max(w, h)
    return round(w*factor), round(h*factor), "estimate"


def _rooms(boxes, w, h, sx, sy, warnings):
    horizontal = np.zeros((h+2, w+2), np.uint8)
    vertical = np.zeros_like(horizontal)
    for l, t, r, b in boxes:
        layer = horizontal if r-l > b-t else vertical
        layer[t+1:b+1, l+1:r+1] = 255
    # Bridge probable door gaps only on this temporary copy, never on the wall list.
    walls = horizontal | vertical
    closed = walls.copy()
    for length, scale, layer in ((w, sx, horizontal), (h, sy, vertical)):
        gap = round(min(.26*length, 1250/scale)) | 1
        def kernel(n):
            return np.ones((1, n) if layer is horizontal else (n, 1), np.uint8)
        # A bridge must continue an existing wall. Do not fill a narrow hallway
        # simply because the two parallel walls are less than one door apart.
        bridges = cv2.morphologyEx(walls, cv2.MORPH_CLOSE, kernel(gap))
        closed |= bridges & cv2.dilate(layer, kernel(2*gap+1))
    closed[0, :] = closed[-1, :] = closed[:, 0] = closed[:, -1] = 0
    _, labels, stats, _ = cv2.connectedComponentsWithStats(255-closed, connectivity=4)
    rooms = []
    irregular = False
    for i, (x, y, a, b, area) in enumerate(stats[1:].tolist(), 1):
        if x == 0 or y == 0 or area < w*h*.005 or min(a*sx, b*sy) < 500:
            continue
        if area < a*b:
            irregular |= area < .96*a*b
            # Keep the proposed furniture zone inside an L-shaped room.
            zone = (labels[y:y+b, x:x+a] == i).astype("uint8")
            x0, y0, a, b = _inside_rectangle(zone)
            x, y = x+x0, y+y0
        rooms.append([x-1, y-1, x+a-1, y+b-1])
    if not rooms or len(rooms) > 60:
        raise ValueError("无法从墙线划出房间，请使用墙体清晰、边界完整的正视户型图。")
    if irregular:
        warnings.append("部分区域形状不规则，只标出了其中的矩形净空，请核对分区和通道。")
    return sorted(rooms, key=lambda box: (box[1], box[0]))


def _inside_rectangle(zone):
    """Largest all-interior rectangle by a monotonic stack of column heights."""
    heights = np.zeros(zone.shape[1] + 1, dtype=int)
    best, rect = 0, None
    for y, row in enumerate(zone, start=1):
        heights[:-1] = (heights[:-1] + 1) * row
        stack = []
        for x, h in enumerate(heights.tolist()):
            left = x
            while stack and stack[-1][1] > h:
                left, prev = stack.pop()
                if (x-left)*prev > best:
                    best = (x-left)*prev
                    rect = left, y-prev, x-left, prev
            if h and (not stack or stack[-1][1] < h):
                stack.append((left, h))
    return rect


def _axes(boxes):
    for l, t, r, b in boxes:
        if r-l > b-t:
            yield l, (t+b)/2, r, (t+b)/2, b-t
        else:
            yield (l+r)/2, t, (l+r)/2, b, r-l


_ROOM_NAMES = {
    "living": "客厅", "livingroom": "客厅", "bedroom": "卧室", "study": "书房",
    "masterbedroom": "主卧", "primarybedroom": "主卧", "guestroom": "客卧",
    "office": "书房", "dining": "餐厅", "diningroom": "餐厅", "kitchen": "厨房",
    "bath": "卫生间", "bathroom": "卫生间", "wc": "卫生间", "balcony": "阳台",
    "storage": "储物间", "laundry": "洗衣房", "foyer": "玄关", "hallway": "走廊",
}
_ROOM_NAMES.update({name: name for name in (
    "客厅 卧室 主卧 次卧 客卧 儿童房 老人房 书房 餐厅 厨房 卫生间 主卫 客卫 次卫 "
    "洗手间 阳台 储物间 洗衣房 衣帽间 玄关 走廊 过道 起居室 客餐厅".split()
)})


def _read_room_names(tsv, rooms, names):
    """Tesseract can split a room name into separate words or Chinese characters."""
    lines = {}
    for row in tsv.decode("utf-8", errors="replace").splitlines():
        fields = row.split("\t", 11)
        if len(fields) != 12 or fields[0] != "5":
            continue
        try:
            x, y, w, h = map(int, fields[6:10])
            confidence = float(fields[10])
        except ValueError:
            continue
        for i, (l, t, r, b) in enumerate(rooms):
            if l <= x+w/2 < r and t <= y+h/2 < b:
                key = (i, *fields[1:5])
                lines.setdefault(key, []).append((fields[11].strip(), confidence))
                break
    for (i, *_), words in lines.items():
        key = "".join(word for word, _ in words).casefold()
        if key in _ROOM_NAMES and sum(c for _, c in words) >= 40 * len(words):
            names[i].add(_ROOM_NAMES[key])


def _room_labels(gray, bounds, rooms):
    """Read all rooms in two bounded local passes. Never export raw OCR text."""
    binary = shutil.which("tesseract")
    if not binary:
        return [""] * len(rooms)
    x, y, w, h = bounds
    mask = np.full((h, w), 255, np.uint8)
    for l, t, r, b in rooms:
        dx, dy = max(2, round((r-l)*.08)), max(2, round((b-t)*.08))
        region = gray[y+t+dy:y+b-dy, x+l+dx:x+r-dx]
        if region.size and np.ptp(region) >= 28:
            mask[t+dy:b-dy, l+dx:r-dx] = cv2.normalize(region, None, 0, 255, cv2.NORM_MINMAX)
    if mask.min() == 255:
        return [""] * len(rooms)
    png = cv2.imencode(".png", mask)[1].tobytes()
    names = [set() for _ in rooms]
    chars = "".join(sorted(set("".join(_ROOM_NAMES.values()))))
    for language, options in (("eng", []), ("chi_sim", ["-c", "tessedit_char_whitelist=" + chars])):
        try:
            result = subprocess.run(
                [binary, "stdin", "stdout", "--psm", "11", "-l", language, *options, "tsv"],
                input=png, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=1.4)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if result.returncode == 0:
            _read_room_names(result.stdout, rooms, names)
        if all(names):
            break
    return [next(iter(found)) if len(found) == 1 else "" for found in names]


def _preview(rgb, bounds, boxes, rooms, out):
    x, y, w, h = bounds
    scale = min(1.0, 1280 / max(rgb.shape[:2]))
    image = cv2.resize(rgb, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    def point(u, v):
        return round((x+u)*scale), round((y+v)*scale)
    for x1, y1, x2, y2, thick in _axes(boxes):
        cv2.line(image, point(x1, y1), point(x2, y2), (255, 100, 32),
                 max(2, round(thick*scale*.48)), cv2.LINE_AA)
    for i, (l, t, r, b) in enumerate(rooms, 1):
        # Leave the middle of the room free for the source drawing's own labels.
        cx, cy = point(l + min((r-l)/2, 25/scale), t + min((b-t)/2, 25/scale))
        cv2.rectangle(image, point(l, t), point(r, b), (0, 147, 151), 1)
        cv2.circle(image, (cx, cy), 15, (0, 95, 107), -1, cv2.LINE_AA)
        cv2.putText(image, str(i), (cx-6*len(str(i)), cy+6), cv2.FONT_HERSHEY_SIMPLEX,
                    .57, (255, 255, 255), 2, cv2.LINE_AA)
    Image.fromarray(image).save(Path(out) / "floor-preview.jpg", quality=90)


def analyze_floor(path: Path, out: Path, *, width=None, height=None, page=1) -> dict:
    """Trace walls and room clearances in mm. Width and depth include exterior walls."""
    try:
        rgb = _read_image(path, page)
        gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
        bounds, boxes = _find_walls(gray)
        warnings = []
        width, height, scale = _dimensions(gray, bounds, width, height, warnings)
        w, h = bounds[2:]
        sx, sy = width/w, height/h
        rooms = _rooms(boxes, w, h, sx, sy, warnings)
        _preview(rgb, bounds, boxes, rooms, out)
        warnings.append("已按横纵粗线提取墙体。请在预览中核对墙厚、门窗缺口和房间编号。")
        return dict(width=width, height=height, scale=scale, warnings=warnings,
                    labels=_room_labels(gray, bounds, rooms),
                    walls=[[round(l*sx), round(t*sy), round(r*sx), round(b*sy),
                            max(1, round(thick*(sx if l == r else sy)))]
                           for l, t, r, b, thick in _axes(boxes)],
                    rooms=[[round(l*sx), round(t*sy), round(r*sx), round(b*sy)]
                           for l, t, r, b in rooms])
    except (OSError, RuntimeError, subprocess.SubprocessError, Image.DecompressionBombError,
            cv2.error, SyntaxError):
        raise ValueError("图纸读取或预览生成失败，请核对文件格式、页码和输出权限。") from None
