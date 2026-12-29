// Pixel boxes are half-open [left, top, right, bottom]. Only the public result uses mm.
const wallError = '没有找到清晰的横纵墙线。请摆正图纸，裁出一个完整户型，尽量去掉图框和表格。'
const roomError = '墙线没能围出房间。请检查外墙是否完整，换用墙体较粗、边界清楚的正视户型图。'

function inkMask(canvas) {
  const { width: w, height: h } = canvas
  if (Math.min(w, h) < 80) throw new Error('图纸太小，请换用分辨率更高的原图。')
  let rgba
  try {
    rgba = canvas.getContext('2d').getImageData(0, 0, w, h).data
  } catch {
    throw new Error('无法读取图纸像素，请将图纸另存为 PNG 后重试。')
  }
  const mask = new Uint8Array(w * h)
  const counts = new Uint32Array(256)
  let total = 0, low = 255, high = 0
  for (let p = 0, i = 0; i < mask.length; p += 4, i++) {
    const gray = (299 * rgba[p] + 587 * rgba[p + 1] + 114 * rgba[p + 2]) / 1000
    const value = Math.round(255 - (255 - gray) * rgba[p + 3] / 255)
    counts[value]++
    total += value
    low = Math.min(low, value)
    high = Math.max(high, value)
    mask[i] = value
  }
  if (high - low < 30) throw new Error('图纸对比度太低，请换用浅底深色、墙线清楚的户型图。')

  // Otsu threshold. Treat transparent paper as white, including on PNG exports.
  let n = 0, sum = 0, best = -1, threshold = low, ink = 0
  for (let v = low; v < high; v++) {
    n += counts[v]
    sum += v * counts[v]
    const score = (sum * mask.length - total * n) ** 2 / (n * (mask.length - n))
    if (score > best) {
      best = score
      threshold = v
      ink = n
    }
  }
  if (ink > mask.length * 0.45) throw new Error('图纸深色区域过多，请换用浅底深色的平面图。')
  for (let i = 0; i < mask.length; i++) mask[i] = +(mask[i] <= threshold)
  return mask
}

function root(run) {
  while (run.parent) {
    if (run.parent.parent) run.parent = run.parent.parent
    run = run.parent
  }
  return run
}

// Adjacent scanline runs form components. Wall traces allow diagonal contact,
// but room interiors require a shared edge so a corner never leaks outdoors.
function components(mask, w, h, vertical, minLength, interior = false) {
  const rows = vertical ? w : h, cols = vertical ? h : w
  const step = vertical ? w : 1, offset = vertical ? 1 : w
  const match = interior ? 0 : 1
  const runs = []
  let prev = []
  for (let y = 0; y < rows; y++) {
    const row = []
    let cursor = 0
    for (let x = 0, p = y * offset; x < cols;) {
      if (mask[p] !== match) {
        x++
        p += step
        continue
      }
      const start = x
      do {
        x++
        p += step
      } while (x < cols && mask[p] === match)
      if (x - start < minLength) continue
      const run = { start, end: x, y, parent: null }
      const pad = interior ? 1 : 0
      while (cursor < prev.length && prev[cursor].end < start + pad) cursor++
      for (let j = cursor; j < prev.length && prev[j].start <= x - pad; j++) {
        const parent = root(prev[j])
        if (!run.parent) run.parent = parent
        else if (run.parent !== parent) parent.parent = run.parent
      }
      runs.push(run)
      row.push(run)
    }
    if (runs.length > 180000) throw new Error(wallError)
    prev = row
  }
  const merged = new Map()
  for (const run of runs) {
    const key = root(run)
    let component = merged.get(key)
    if (!component) {
      component = { l: run.start, r: run.end, t: run.y, b: run.y + 1, area: 0, runs: [] }
      merged.set(key, component)
    }
    component.l = Math.min(component.l, run.start)
    component.r = Math.max(component.r, run.end)
    component.b = run.y + 1
    component.area += run.end - run.start
    component.runs.push(run)
  }
  return merged.values()
}

function percentile(values, fraction) {
  values.sort((a, b) => a - b)
  const index = (values.length - 1) * fraction
  const left = Math.floor(index)
  return values[left] + (values[Math.ceil(index)] - values[left]) * (index - left)
}

function traces(mask, w, h, vertical, length) {
  const boxes = []
  for (const { l, t, r, b, area, runs } of components(mask, w, h, vertical, length)) {
    const thickness = b - t
    if (thickness < 2 || thickness > Math.min(w, h) * 0.08 || r - l < thickness * 2.1) continue
    // Trim dimension leaders that protrude on just a few scanlines.
    const starts = [], ends = []
    let last = -1
    for (const { start, end, y } of runs) {
      if (last !== y) {
        starts.push(start)
        ends.push(end)
        last = y
      } else ends[ends.length - 1] = end
    }
    const left = Math.floor(percentile(starts, 0.5))
    const right = Math.ceil(percentile(ends, 0.5))
    if (right - left >= length && area >= 0.66 * (right - left) * thickness) {
      boxes.push(vertical ? [t, left, b, right] : [left, t, right, b])
    }
  }
  return boxes
}

function findWalls(canvas) {
  const mask = inkMask(canvas)
  const { width: w, height: h } = canvas
  const short = Math.min(w, h)
  let boxes
  // A very thick perpendicular wall can itself pass the first length filter.
  for (const ratio of [0.062, 0.085]) {
    const length = Math.max(13, Math.round(short * ratio) | 1)
    boxes = [...traces(mask, w, h, false, length), ...traces(mask, w, h, true, length)]
    if (boxes.length > 500) throw new Error(wallError)
    if (boxes.length < 4) continue
    const thickness = boxes.map(([l, t, r, b]) => Math.min(r - l, b - t))
    // On plans with bold exterior walls, keep thinner interior partitions.
    // Bound the cutoff in image space so dimension rules stay below it.
    const typical = percentile([...thickness], 0.75)
    const limit = Math.min(typical * 0.5, short * 0.009, Math.max(typical * 0.30, short * 0.004))
    boxes = boxes.filter((_, i) => thickness[i] >= limit)
    if (boxes.length >= 4) break
  }
  if (boxes.length < 4) throw new Error(wallError)
  const x = Math.min(...boxes.map(b => b[0]))
  const y = Math.min(...boxes.map(b => b[1]))
  const width = Math.max(...boxes.map(b => b[2])) - x
  const height = Math.max(...boxes.map(b => b[3])) - y
  if (Math.min(width, height) < Math.max(50, 0.17 * Math.max(width, height)) || width * height < 0.05 * w * h) {
    throw new Error('墙线在图中占比太小，请裁出一个完整户型，保留外墙和尺寸标注。')
  }
  return {
    bounds: { x, y, w: width, h: height },
    boxes: boxes.map(([l, t, r, b]) => [l - x, t - y, r - x, b - y])
  }
}

function dimensions({ w, h }, width, height, numbers, warnings) {
  const mismatch = (a, b) => Math.abs(a * h / (w * b) - 1) > 0.08
  const scaled = (a, b, scale) => ({ width: Math.round(a), height: Math.round(b), scale })
  if (width && height) {
    if (mismatch(width, height)) warnings.push('填写的宽深比与图上比例相差超过 8%，已按填写值分别缩放两个方向。')
    return scaled(width, height, 'manual')
  }
  if (width || height) {
    warnings.push('只填写了一个方向的尺寸，另一边按图上比例推算，请复尺。')
  } else {
    const plausible = n => Number.isFinite(n) && n >= 1800 && n <= 30000
    width = plausible(numbers?.width) ? numbers.width : null
    height = plausible(numbers?.height) ? numbers.height : null
    if (width && height) {
      if (!mismatch(width, height)) {
        warnings.push('总宽和进深取自图边标注，单位按毫米处理。请核对这两个数字是否包含外墙。')
        return scaled(width, height, 'ocr')
      }
      warnings.push('识别出的宽深比与图上比例不符，已舍弃这组读数。')
      width = height = null
    } else if (width || height) {
      if (plausible(width ? width * h / w : height * w / h)) {
        warnings.push('只识别到' + (width ? '总宽 ' : '进深 ') + (width || height) + ' mm，另一边按图上比例推算，请核对。')
      } else {
        warnings.push('按单边标注推算的另一边超出常见住宅尺寸，已舍弃读数。')
        width = height = null
      }
    }
  }
  if (width || height) {
    const ratio = width ? width / w : height / h
    return scaled(w * ratio, h * ratio, 'mixed')
  }
  warnings.push('无法确认总尺寸，暂按长边 10000 mm 等比估算。请填写实测尺寸后再生成。')
  const ratio = 10000 / Math.max(w, h)
  return scaled(w * ratio, h * ratio, 'estimate')
}

// Bits 1 and 2 mark original horizontal and vertical walls. Bit 4 is a
// temporary bridge. It must extend a wall along its own axis, never join two
// parallel walls across a hallway or influence the second pass.
function bridge(mask, w, h, vertical, mmPerPixel) {
  const rows = vertical ? w : h, cols = vertical ? h : w
  const step = vertical ? w : 1, offset = vertical ? 1 : w
  const direction = vertical ? 2 : 1
  const maxGap = Math.round(Math.min(cols * 0.26, 1250 / mmPerPixel))
  for (let y = 0; y < rows; y++) {
    let previous = -1
    for (let x = 0, p = y * offset; x < cols; x++, p += step) {
      if (!(mask[p] & 3)) continue
      if (previous >= 0 && p - previous > step && p - previous <= (maxGap + 1) * step &&
          ((mask[p] | mask[previous]) & direction)) {
        for (let q = previous + step; q < p; q += step) mask[q] = 4
      }
      previous = p
    }
  }
}

// Largest interior-only axis-aligned rectangle of an irregular room.
// A monotone stack finds the best rectangle ending on each scanline.
function insideRectangle({ l, t, r, b, runs }) {
  const size = r - l
  const heights = new Uint16Array(size + 1)
  const starts = new Uint16Array(size)
  const levels = new Uint16Array(size)
  let best = 0, rect, cursor = 0
  for (let y = t; y < b; y++) {
    let last = 0
    while (cursor < runs.length && runs[cursor].y === y) {
      const { start, end } = runs[cursor++]
      heights.fill(0, last, start - l)
      for (let x = start - l; x < end - l; x++) heights[x]++
      last = end - l
    }
    heights.fill(0, last)
    let depth = 0
    for (let x = 0; x <= size; x++) {
      let left = x
      while (depth && levels[depth - 1] > heights[x]) {
        const level = levels[--depth]
        left = starts[depth]
        const area = (x - left) * level
        if (area > best) {
          best = area
          rect = [l + left, y + 1 - level, l + x, y + 1]
        }
      }
      if (heights[x] && (!depth || levels[depth - 1] < heights[x])) {
        starts[depth] = left
        levels[depth++] = heights[x]
      }
    }
  }
  return rect
}

function findRooms(boxes, { w, h }, sx, sy, warnings) {
  const mask = new Uint8Array(w * h)
  for (const [l, t, r, b] of boxes) {
    const bit = r - l > b - t ? 1 : 2
    for (let y = t; y < b; y++) {
      for (let p = y * w + l; p < y * w + r; p++) mask[p] |= bit
    }
  }
  bridge(mask, w, h, false, sx)
  bridge(mask, w, h, true, sy)
  const rooms = []
  let irregular = false
  for (const region of components(mask, w, h, false, 1, true)) {
    const { l, t, r, b, area } = region
    if (!l || !t || r === w || b === h || area < w * h * 0.005) continue
    const full = (r - l) * (b - t)
    const rect = area === full ? [l, t, r, b] : insideRectangle(region)
    if (Math.min((rect[2] - rect[0]) * sx, (rect[3] - rect[1]) * sy) < 500) continue
    if (area < full * 0.96) irregular = true
    rooms.push(rect)
  }
  if (!rooms.length || rooms.length > 60) throw new Error(roomError)
  if (irregular) warnings.push('部分房间形状不规则，图中只标出可放家具的矩形净空。请核对分区和通道。')
  return rooms.sort((a, b) => a[1] - b[1] || a[0] - b[0])
}

function axes([l, t, r, b]) {
  return r - l > b - t
    ? [l, (t + b) / 2, r, (t + b) / 2, b - t]
    : [(l + r) / 2, t, (l + r) / 2, b, r - l]
}

function previewImage(canvas, { x, y }, walls, rooms) {
  const scale = Math.min(1, 1280 / Math.max(canvas.width, canvas.height))
  const preview = document.createElement('canvas')
  preview.width = Math.round(canvas.width * scale)
  preview.height = Math.round(canvas.height * scale)
  const ctx = preview.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, preview.width, preview.height)
  ctx.drawImage(canvas, 0, 0, preview.width, preview.height)
  ctx.translate(x * scale, y * scale)
  ctx.strokeStyle = '#ff6420'
  for (const [l, t, r, b, thickness] of walls) {
    ctx.lineWidth = Math.max(2, thickness * scale * 0.48)
    ctx.beginPath()
    ctx.moveTo(l * scale, t * scale)
    ctx.lineTo(r * scale, b * scale)
    ctx.stroke()
  }
  ctx.lineWidth = 1.5
  ctx.strokeStyle = '#009397'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  rooms.forEach(([l, t, r, b], i) => {
    const w = (r - l) * scale, h = (b - t) * scale
    ctx.strokeRect(l * scale, t * scale, w, h)
    const cx = l * scale + Math.min(w / 2, 25)
    const cy = t * scale + Math.min(h / 2, 25)
    const radius = Math.max(7, Math.min(15, w / 2 - 1, h / 2 - 1))
    ctx.fillStyle = '#005f6b'
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = 'white'
    ctx.font = 'bold ' + Math.round(radius * 1.16) + 'px sans-serif'
    ctx.fillText(String(i + 1), cx, cy + 0.5)
  })
  return preview.toDataURL('image/jpeg', 0.91)
}

/** Trace a single upright plan. OCR receives pixel coordinates relative to bounds. */
export async function analyzeFloor(canvas, { width, height, ocr } = {}) {
  for (const n of [width, height]) {
    if (n != null && (!Number.isFinite(n) || n < 500 || n > 100000)) {
      throw new Error('总宽和进深请填写 500 至 100000 之间的毫米数。')
    }
  }
  const { bounds, boxes } = findWalls(canvas)
  const warnings = []
  const read = async rooms => {
    try {
      return await ocr?.(canvas, bounds, rooms)
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      warnings.push(rooms ? '房名识别失败，请手动核对房间用途。' : '尺寸识别失败，请手动填写外墙总尺寸。')
      return null
    }
  }
  const numbers = width || height ? null : await read(null)
  const size = dimensions(bounds, width, height, numbers, warnings)
  const sx = size.width / bounds.w, sy = size.height / bounds.h
  const rooms = findRooms(boxes, bounds, sx, sy, warnings)
  const names = (await read(rooms))?.labels
  const labels = rooms.map((_, i) => typeof names?.[i] === 'string' ? names[i].trim() : '')
  const walls = boxes.map(axes)
  const preview = previewImage(canvas, bounds, walls, rooms)
  const toMM = ([l, t, r, b]) => [Math.round(l * sx), Math.round(t * sy), Math.round(r * sx), Math.round(b * sy)]
  warnings.push('橙色线标出墙体，蓝绿色框标出房间净空。请核对墙厚、门窗缺口和房间编号。')
  return {
    ...size, warnings, labels, preview,
    walls: walls.map(wall => [...toMM(wall), Math.max(1, Math.round(wall[4] * (wall[0] === wall[2] ? sx : sy)))]),
    rooms: rooms.map(toMM)
  }
}
