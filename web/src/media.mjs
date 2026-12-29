// Media stays in the browser. Only reduced samples, never the source video,
// are read into JavaScript memory.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = v => Math.round(v * 1000) / 1000;
const mean = a => a.reduce((sum, n) => sum + n, 0) / a.length;
const span = a => Math.max(...a) - Math.min(...a);
const luma = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
const channelMean = colors => [0, 1, 2].map(i => mean(colors.map(rgb => rgb[i])));
const imageError = '参考图无法读取，请重新选择完整的 JPG、PNG 或 WebP 图片。';
const videoError = '浏览器无法解码这段视频，请换用 H.264 编码的 MP4 文件后重试。';
const timeoutError = '视频读取超时，请截取较短的室内片段后重试。';

function context(width, height, read = true) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: read });
  if (!ctx) throw new Error('浏览器可用内存不足，请关闭其他页面或缩小文件后重试。');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

async function header(file, message) {
  if (!(file instanceof Blob) || !file.size) throw new Error(message);
  try {
    return String.fromCharCode(...new Uint8Array(await file.slice(0, 32).arrayBuffer()));
  } catch {
    throw new Error(message);
  }
}

function quantiles(values) {
  values.sort((a, b) => a - b);
  return p => {
    const at = (values.length - 1) * p;
    const lo = Math.floor(at);
    return values[lo] + (values[Math.ceil(at)] - values[lo]) * (at - lo);
  };
}

// Reduce every reference to the same grid, so large photos carry no extra weight.
async function stylePixels(file) {
  const h = await header(file, imageError);
  const jpeg = h.startsWith('\xff\xd8\xff');
  const png = h.startsWith('\x89PNG\r\n\x1a\n');
  const webp = h.startsWith('RIFF') && h.slice(8, 12) === 'WEBP';
  if (!jpeg && !png && !webp) throw new Error(imageError);
  if (webp && h.slice(12, 16) === 'VP8X' && (h.charCodeAt(20) & 2)) {
    throw new Error('请将动态参考图保存成静态图片后重试。');
  }
  if (png) {
    // A PNG animation control chunk must precede the first image data chunk.
    let offset = 8;
    for (let i = 0; i < 128 && offset + 8 <= file.size; i++) {
      const chunk = new DataView(await file.slice(offset, offset + 8).arrayBuffer());
      const kind = chunk.getUint32(4);
      if (kind === 0x49444154) break; // IDAT
      if (kind === 0x6163544c) throw new Error('请将动态参考图保存成静态图片后重试。'); // acTL
      offset += 12 + chunk.getUint32(0);
    }
  }
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode().catch(() => { throw new Error(imageError); });
    if (img.naturalWidth * img.naturalHeight > 50_000_000) {
      throw new Error('参考图超过 5000 万像素，请缩小后重试。');
    }
    const ctx = context(128, 128);
    ctx.drawImage(img, 0, 0, 128, 128);
    return ctx.getImageData(0, 0, 128, 128).data;
  } finally {
    img.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

function tones(rgba) {
  const pixels = [];
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const rgb = [rgba[i], rgba[i + 1], rgba[i + 2]];
    const [r, g, b] = rgb;
    const v = luma(rgb), c = span(rgb), y = Math.floor(i / 512) / 128;
    const mid = v > 32 && v < 229;
    const warm = r > g && g > b && c > 14 && c < 135;
    pixels.push({ rgb, v, c, y, mid, warm, lower: y >= .68 && mid, center: y >= .38 && y < .75 && mid });
  }
  if (!pixels.length) throw new Error('参考图完全透明，请换一张有可见内容的图片。');
  const tone = (...rules) => {
    let group = pixels;
    for (const rule of rules) {
      const match = pixels.filter(rule);
      if (match.length >= pixels.length * .018) {
        group = match;
        break;
      }
    }
    return [0, 1, 2].map(i => quantiles(group.map(p => p.rgb[i]))(.5));
  };
  const values = pixels.map(p => p.v);
  const q = quantiles(values);
  const wall = tone(p => p.y < .53 && p.v >= q(.6) && p.c < 72,
    p => p.y < .53 && p.v >= q(.5), p => p.y < .53);
  const oak = tone(p => p.lower && p.warm, p => p.lower, p => p.warm && p.mid, p => p.y >= .68);
  const woodLimit = Math.min(158, mean(oak) - 18);
  const wood = tone(p => p.warm && p.mid && p.v < woodLimit, p => p.warm && p.mid,
    p => p.mid && p.v < 135, p => p.lower);
  const fabricLimit = mean(wall) - 10;
  const fabric = tone(p => p.center && p.c < 50 && p.v < fabricLimit,
    p => p.center && p.c < 75, p => p.center);

  // Compare hue after subtracting the individual color's mean intensity.
  function tint(rgb) {
    const m = mean(rgb);
    return rgb.map(v => v - m);
  }
  const bases = [wall, oak, wood, fabric].map(tint);
  for (const p of pixels) {
    const [r, g, b] = tint(p.rgb);
    p.distance = Math.min(...bases.map(t => Math.hypot(r - t[0], g - t[1], b - t[2])));
  }
  const distance = Math.max(24, quantiles(pixels.map(p => p.distance))(.9));
  const vivid = Math.max(26, quantiles(pixels.map(p => p.c))(.88));
  const accent = tone(p => p.center && p.c > 18 && p.c > .22 * p.v && !p.warm,
    p => p.mid && p.c >= 25 && p.distance >= distance, p => p.mid && p.c >= vivid,
    p => p.mid && p.v < q(.2), p => p.mid);
  return {
    wall, oak, wood, fabric, accent,
    brightness: mean(values), warmth: mean(pixels.map(p => p.rgb[0] - p.rgb[2])), contrast: q(.9) - q(.1)
  };
}

function swatch(rgb, low, high, chroma) {
  const level = luma(rgb);
  const scale = Math.min(1, chroma / Math.max(1, span(rgb)));
  const channel = v => clamp(Math.round(clamp(level, low, high) + (v - level) * scale), 0, 255);
  return '#' + rgb.map(v => channel(v).toString(16).padStart(2, '0')).join('');
}

export async function analyzeStyle(files) {
  if (!files?.length) throw new Error('请至少选择一张参考图。');
  if (files.length > 8) throw new Error('一次最多选择 8 张参考图。');
  const stats = [];
  for (const file of files) stats.push(tones(await stylePixels(file)));
  const limits = {
    wall: [185, 244, 40], wood: [59, 137, 85], oak: [150, 209, 76],
    fabric: [112, 199, 55], accent: [47, 166, 115]
  };
  const palette = {};
  for (const [key, limit] of Object.entries(limits)) {
    palette[key] = swatch(channelMean(stats.map(s => s[key])), ...limit);
  }
  const brightness = mean(stats.map(s => s.brightness));
  const warmths = stats.map(s => s.warmth), warmth = mean(warmths);
  const contrast = mean(stats.map(s => s.contrast));
  const base = brightness > 164 ? '浅色' : brightness < 110 ? '深色' : '中等明度';
  const temperature = warmth > 10 ? '暖调' : warmth < -10 ? '冷调' : '中性调';
  const label = base + temperature + '，明暗对比' + (contrast > 105 ? '鲜明' : '柔和');
  const warnings = ['色板按参考图中的颜色和位置搭配，墙地面和家具用色需对照实物样板确认。'];
  if (contrast < 12) warnings.push('参考图明暗变化较少，已拉开不同材质的明度。');
  if (span(warmths) > 48) warnings.push('参考图之间的冷暖差异较大，色板取各图的平均色。');
  return { palette, label, warnings, count: stats.length };
}

// Seek without playing the video. Some browsers dispatch loadeddata before
// seeked, some after. Wait until a complete frame is available either way.
function waitVideo(video, events, start, ready, timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(timeoutError), timeout);
    function finish(error) {
      clearTimeout(timer);
      video.removeEventListener('error', fail);
      for (const event of events) video.removeEventListener(event, check);
      if (error) reject(new Error(error));
      else resolve();
    }
    function check() { if (ready()) finish(); }
    function fail() { finish(videoError); }
    video.addEventListener('error', fail);
    for (const event of events) video.addEventListener(event, check);
    try {
      start();
      if (video.error) fail();
      else check();
    } catch {
      fail();
    }
  });
}

async function openVideo(video, url) {
  video.muted = video.defaultMuted = video.playsInline = true;
  video.preload = 'auto';
  await waitVideo(video, ['loadedmetadata'], () => {
    video.src = url;
    video.load();
  }, () => video.readyState >= 1, 15000);
  // Some locally recorded WebM files do not include a duration in their header.
  if (video.duration === Infinity) {
    await waitVideo(video, ['durationchange', 'seeked'], () => { video.currentTime = 1e9; },
      () => Number.isFinite(video.duration), 12000);
  }
  if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth || !video.videoHeight) {
    throw new Error('没有可用的视频画面或时长，请重新选择完整的室内视频。');
  }
  if (video.videoWidth * video.videoHeight > 40_000_000) {
    throw new Error('视频分辨率过高，请降低分辨率后重试。');
  }
}

function seek(video, time) {
  return waitVideo(video, ['seeked', 'loadeddata', 'canplay'], () => {
    video.currentTime = time;
  }, () => !video.seeking && video.readyState >= 2, 10000);
}

function measure(ctx, time) {
  const { width: w, height: h } = ctx.canvas;
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const count = w * h;
  const gray = new Uint8Array(count);
  const hist = new Uint32Array(256);
  const bands = [0, 0, 0];
  const top = Math.floor(h / 6), bottom = Math.floor(h * 5 / 6);
  const left = Math.ceil(w / 3), right = Math.floor(w / 3);
  let sum = 0, visible = 0, warmth = 0, allWarmth = 0;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const r = pixels[i * 4], g = pixels[i * 4 + 1], b = pixels[i * 4 + 2];
      const v = Math.round(.299 * r + .587 * g + .114 * b);
      gray[i] = v;
      hist[v]++;
      sum += v;
      allWarmth += r - b;
      if (v > 15 && v < 240) {
        visible++;
        warmth += r - b;
      }
      if (y >= top && y < bottom) bands[x < left ? 0 : x < w - right ? 1 : 2] += v;
    }
  }
  const brightness = sum / (255 * count);
  if (brightness < .015 || brightness > .985) return null;
  function percentile(p) {
    let n = 0;
    for (let i = 0; i < 256; i++) {
      n += hist[i];
      if (n > (count - 1) * p) return i;
    }
    return 255;
  }
  const contrast = round((percentile(.95) - percentile(.05)) / 255);
  const widths = [left, w - left - right, right];
  const levels = bands.map((v, i) => v / (255 * widths[i] * (bottom - top)));
  const [low, mid, high] = levels.slice().sort((a, b) => a - b);
  const side = high > .55 && high - low > .16 && high - mid > .08 ?
    ['画面左侧', '画面中部', '画面右侧'][levels.indexOf(high)] : '不明显';
  // Variance of the four-neighbour Laplacian, reflecting at the image border.
  let total = 0, squares = 0;
  for (let y = 0, i = 0; y < h; y++) {
    const up = y ? -w : w, down = y < h - 1 ? w : -w;
    for (let x = 0; x < w; x++, i++) {
      const d = gray[i + (x ? -1 : 1)] + gray[i + (x < w - 1 ? 1 : -1)]
        + gray[i + up] + gray[i + down] - 4 * gray[i];
      total += d;
      squares += d * d;
    }
  }
  const sharpness = squares / count - (total / count) ** 2;
  // Some hardware decoders preserve limited-range black/white as 16 and 235.
  if (sharpness < 1 && contrast < .008 && (brightness < .08 || brightness > .91)
      && Math.abs(allWarmth / count) < 3) return null;
  const info = {
    time: round(time), brightness: round(brightness),
    warmth: round(clamp((visible ? warmth / visible : allWarmth / count) / 100, -1, 1)),
    contrast, bright_side: side, sharpness: Math.round(sharpness * 10) / 10
  };
  const quality = .5 * Math.min(1, Math.log1p(sharpness) / 7) + .3 * contrast + .2 * visible / count;
  return { info, quality };
}

function distance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) if (i % 4 !== 3) sum += Math.abs(a[i] - b[i]);
  return sum / (a.length * .75 * 255);
}

function choose(samples, duration) {
  const chosen = [samples.reduce((a, b) => b.quality > a.quality ? b : a)];
  while (chosen.length < 9) {
    let best, score = -1;
    for (const frame of samples) {
      const delta = Math.min(...chosen.map(old => distance(frame.signature, old.signature)));
      if (delta < .055) continue;
      const gap = Math.min(...chosen.map(old => Math.abs(frame.info.time - old.info.time)));
      const rank = frame.quality + Math.min(.35, delta) + .16 * Math.min(1, 6 * gap / duration);
      if (rank > score) {
        best = frame;
        score = rank;
      }
    }
    if (!best) break;
    chosen.push(best);
  }
  return chosen.sort((a, b) => a.info.time - b.info.time);
}

async function contactSheet(chosen) {
  const cols = Math.min(3, chosen.length), w = 384, h = 264;
  const ctx = context(cols * w, Math.ceil(chosen.length / cols) * h, false);
  const sheet = ctx.canvas;
  try {
    ctx.fillStyle = '#202426';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.fillStyle = '#faf6ed';
    ctx.font = '17px monospace';
    for (const [i, frame] of chosen.entries()) {
      const x = i % cols * w, y = Math.floor(i / cols) * h;
      const img = new Image();
      img.src = frame.jpeg;
      await img.decode().catch(() => { throw new Error('视频预览生成失败，请关闭其他页面后重试。'); });
      const k = Math.min((w - 12) / img.width, (h - 36) / img.height);
      const width = Math.round(img.width * k), height = Math.round(img.height * k);
      ctx.drawImage(img, x + Math.floor((w - width) / 2), y + Math.floor((h - 30 - height) / 2), width, height);
      const time = frame.info.time;
      const min = String(Math.floor(time / 60)).padStart(2, '0');
      const sec = (time % 60).toFixed(3).padStart(6, '0');
      ctx.fillText(min + ':' + sec, x + 9, y + h - 10);
    }
    return sheet.toDataURL('image/jpeg', .88);
  } finally {
    sheet.width = sheet.height = 0;
  }
}

export async function analyzeVideo(file) {
  // Never hand a disguised playlist to a browser with native HLS playback.
  const h = await header(file, videoError);
  const mp4 = ['ftyp', 'wide', 'mdat', 'moov', 'free'].includes(h.slice(4, 8));
  const webm = h.startsWith('\x1aE\xdf\xa3');
  const avi = h.startsWith('RIFF') && h.slice(8, 12) === 'AVI ';
  if (!mp4 && !webm && !avi) throw new Error(videoError);
  const type = mp4 ? 'video/mp4' : webm ? 'video/webm' : 'video/x-msvideo';
  const url = URL.createObjectURL(file.slice(0, file.size, type));
  const video = document.createElement('video');
  const samples = [];
  let duration, sampled = 0, ctx, tiny, partial = false;
  try {
    await openVideo(video, url);
    duration = video.duration;
    const scale = 480 / Math.max(video.videoWidth, video.videoHeight);
    const width = Math.round(video.videoWidth * scale), height = Math.round(video.videoHeight * scale);
    if (Math.min(width, height) < 12) throw new Error('视频画幅过窄，请换用正常比例的视频。');
    ctx = context(width, height);
    tiny = context(24, 16);
    const step = Math.max(.08, duration / 48);
    for (let i = 0; i < 48 && i * step < duration; i++) {
      try {
        await seek(video, i * step);
      } catch (error) {
        if (!samples.length) throw error;
        // Decoders can fail partway through random access. Keep the frames
        // already measured, and tell the user which portion is missing.
        partial = true;
        break;
      }
      ctx.drawImage(video, 0, 0, width, height);
      sampled++;
      const frame = measure(ctx, video.currentTime);
      if (!frame) continue;
      tiny.drawImage(ctx.canvas, 0, 0, 24, 16);
      frame.signature = tiny.getImageData(0, 0, 24, 16).data;
      // Retain compressed thumbnails, not 48 raw video frames.
      frame.jpeg = ctx.canvas.toDataURL('image/jpeg', .88);
      samples.push(frame);
    }
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    for (const c of [ctx, tiny]) if (c) c.canvas.width = c.canvas.height = 0;
  }
  if (!samples.length) throw new Error('未找到可用画面，请换一段曝光正常的室内视频。');
  const chosen = choose(samples, duration);
  const frames = chosen.map(item => item.info);
  const preview = await contactSheet(chosen);
  const warnings = ['明暗和冷暖受相机曝光、白平衡和室内陈设影响。画面亮区无法确定窗户朝向或实际照度。'];
  if (partial) warnings.unshift('视频读取中断，仅分析了前 ' + samples.at(-1).info.time.toFixed(2)
    + ' 秒内的可用画面。想分析整段视频，请换用 H.264 编码的 MP4 文件。');
  if (frames.length === 1) warnings.push('仅筛出一个视角，建议补拍出入口和相邻房间。');
  if (frames.every(f => f.sharpness < 12)) warnings.push('画面细节较少，建议在门窗和墙角处停稳后补拍。');
  const average = key => round(mean(frames.map(f => f[key])));
  return {
    brightness: average('brightness'), warmth: average('warmth'), contrast: average('contrast'),
    duration: round(duration), sampled, frames, warnings, preview
  };
}
