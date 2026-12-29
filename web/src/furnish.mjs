// Browser counterpart of furnish.py. Drafting coordinates and lengths are in mm.
// Only geometry, display names and colours are carried into the viewer plan.
const overlap = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const bounds = (x, y, w, d) => [x - w / 2, y - d / 2, x + w / 2, y + d / 2];
const area = ([a, b, x, y]) => (x - a) * (y - b);
const vector = (v, n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const wetRoom = name => /厨|卫|浴|洗|阳台/.test(name);

// Match Python's round-to-even for colour channels and half-mm coordinates.
function round(value) {
  const lower = Math.floor(value);
  return value - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(value);
}

function paletteFor(style, video) {
  const palette = {
    wall: '#f2eee5', wood: '#79523d', oak: '#cbae87', fabric: '#c9bcac',
    accent: '#567163', white: '#fffaf2', ink: '#263238', brass: '#ba9553',
    tile: '#dfdfd9', clay: '#b86744', leaf: '#526c51', screen: '#384b53'
  };
  for (const key of ['wall', 'wood', 'oak', 'fabric', 'accent']) {
    const value = style?.palette?.[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) {
      throw new Error('配色需要使用六位十六进制色值');
    }
    palette[key] = value;
  }
  const warm = clamp(Number.isFinite(video?.warmth) ? video.warmth : 0, -1, 1);
  const light = clamp(Number.isFinite(video?.brightness) ? video.brightness : 0.5, 0, 1);
  const base = 175 + light * 55;
  const hex = channels => '#' + channels.map(v => round(v).toString(16).padStart(2, '0')).join('');
  palette.bare = hex([15, 3, -13].map(t => base + t * warm));
  for (const [key, source, mix] of [['grain', 'oak', 0.12], ['linen', 'fabric', 0.32], ['rug', 'fabric', 0.58]]) {
    palette[key] = hex([1, 3, 5].map(i =>
      parseInt(palette[source].slice(i, i + 2), 16) * (1 - mix) + 255 * mix));
  }
  return { palette, level: round(100 - light * 35) };
}

function namesFor(rooms, names, labels) {
  if (names != null) {
    if (!Array.isArray(names) || names.length !== rooms.length ||
        names.some(n => typeof n !== 'string' || !n.trim())) {
      throw new Error('请按图中房间顺序为每间房填写一个名称');
    }
    return names.map(n => n.trim());
  }
  const counts = new Map();
  const result = rooms.map(() => '');
  function assign(index, role) {
    const count = (counts.get(role) || 0) + 1;
    counts.set(role, count);
    result[index] = role + (count > 1 ? count : '');
  }
  // Count all recognised names first, even when the largest room is unlabelled.
  if (Array.isArray(labels) && labels.length === rooms.length) {
    labels.forEach((role, i) => {
      if (typeof role === 'string' && role.trim()) assign(i, role.trim());
    });
  }
  const order = rooms.map((_, i) => i).sort((i, j) => area(rooms[j]) - area(rooms[i]));
  for (const i of order) {
    if (result[i]) continue;
    const [a, b, x, y] = rooms[i];
    const narrow = Math.min(x - a, y - b);
    if (narrow < 1350) assign(i, '过道');
    else if (!counts.has('客厅')) assign(i, '客厅');
    else if (narrow >= 2400 && area(rooms[i]) >= 8e6) assign(i, counts.has('主卧') ? '次卧' : '主卧');
    else if (area(rooms[i]) >= 5e6) assign(i, counts.has('书房') ? '厨房' : '书房');
    else assign(i, '储物间');
  }
  return result;
}

// u is measured along a wall, v from the wall surface into the room.
class Side {
  constructor(face, surface, start, end) {
    this.face = face;
    this.surface = surface;
    this.start = start;
    this.end = end;
    this.vertical = 'EW'.includes(face);
    this.sign = 'SE'.includes(face) ? 1 : -1;
  }

  xy(u, v) {
    const t = this.surface + this.sign * v;
    return this.vertical ? [t, u] : [u, t];
  }

  size(w, d) {
    return this.vertical ? [d, w] : [w, d];
  }

  rect(center, w, d) {
    return bounds(...this.xy(center, d / 2), ...this.size(w, d));
  }
}

function sidesFor([a, b, x, y], walls) {
  const sides = [], gaps = [];
  for (const [face, edge, lo, hi] of [['S', b, a, x], ['N', y, a, x], ['E', a, b, y], ['W', x, b, y]]) {
    const vertical = 'EW'.includes(face);
    const i = vertical ? 1 : 0;
    const spans = [];
    for (const { box, upright } of walls) {
      if (upright !== vertical) continue;
      const surface = box[1 - i + ('SE'.includes(face) ? 2 : 0)];
      const tolerance = Math.max(35, (box[3 - i] - box[1 - i]) / 2 + 25);
      const start = Math.max(lo, box[i]), end = Math.min(hi, box[i + 2]);
      if (Math.abs(edge - surface) <= tolerance && end > start) {
        sides.push(new Side(face, surface, start, end));
        spans.push([start, end]);
      }
    }
    let cursor = lo;
    spans.sort(([s], [t]) => s - t);
    spans.push([hi, hi]);
    for (const [start, end] of spans) {
      if (start - cursor >= 400) {
        const gap = new Side(face, edge, cursor, start);
        gaps.push(gap.rect((cursor + start) / 2, start - cursor + 120, 950));
      }
      cursor = Math.max(cursor, end);
    }
  }
  sides.sort((a, b) => (b.end - b.start) - (a.end - a.start));
  return { sides, gaps };
}

class Room {
  constructor(plan, room, walls, occupied, ceiling) {
    this.plan = plan;
    this.ceiling = ceiling;
    this.name = room.name;
    [this.a, this.b, this.x, this.y] = room.bounds;
    const { sides, gaps } = sidesFor(room.bounds, walls);
    this.sides = sides;
    this.gaps = gaps;
    this.occupied = occupied;
    this.prefix = room.id + '_';
    this.count = 0;
  }

  // Depth reserves the entire range of motion. Clearance adds a fit check
  // in front of the item, but this walking space may be shared.
  place(width, depth, faces = 'SENW', { margin = 45, clearance = 0, target = null } = {}) {
    for (const face of faces) {
      for (const side of this.sides) {
        if (side.face !== face) continue;
        const lo = Math.ceil(side.start + margin + width / 2);
        const hi = Math.floor(side.end - margin - width / 2);
        if (hi < lo) continue;
        let anchors = [round((lo + hi) / 2), lo, hi];
        for (let u = lo + 100; u < hi; u += 100) anchors.push(u);
        if (target != null) {
          anchors.push(clamp(target, lo, hi));
          const distance = u => Math.abs(u - target);
          anchors = anchors.filter(u => distance(u) <= 450).sort((a, b) => distance(a) - distance(b));
        }
        for (const center of anchors) {
          const box = side.rect(center, width, depth);
          const full = side.rect(center, width, depth + clearance);
          // The floor reader rounds wall centres, thicknesses and room edges separately.
          if (full[0] < this.a - 2 || full[1] < this.b - 2 ||
              full[2] > this.x + 2 || full[3] > this.y + 2) continue;
          if (this.occupied.some(r => overlap(full, r)) || this.gaps.some(r => overlap(box, r))) continue;
          this.occupied.push(box);
          return { side, center };
        }
      }
    }
    return null;
  }

  add(at, size, mat, kind, options = {}) {
    const id = this.prefix + kind + '_' + ++this.count;
    this.plan.parts.push({ id, at, size, mat, phase: 'design', ...options });
  }

  local({ side, center }, kind, defaults = {}) {
    return (u, v, z, w, d, h, mat, options) => {
      this.add([...side.xy(center + u, v), z], [...side.size(w, d), h], mat, kind,
        { ...defaults, ...options });
    };
  }

  floor(wet) {
    const w = this.x - this.a, d = this.y - this.b;
    const x = (this.a + this.x) / 2, y = (this.b + this.y) / 2;
    this.add([x, y, -5], [w, d, 10], 'bare', 'floor', { phase: 'existing' });
    const n = wet ? 1 : clamp(round(d / 210), 1, 36);
    for (let i = 0; i < n; i++) {
      this.add([x, this.b + (i + 0.5) * d / n, -5], [w, Math.max(d / n - 2, d / n * 0.9), 10],
        wet ? 'tile' : (i % 4 === 1 ? 'grain' : 'oak'), 'floor');
    }
    this.add([x, y, this.ceiling + 30], [w, d, 60], 'white', 'ceiling', { roof: true, phase: 'both' });
  }

  cabinet(kind, faces = 'SEWN', target = null) {
    const tall = ['衣柜', '书柜', '储物柜'].includes(kind);
    const depth = ['衣柜', '橱柜'].includes(kind) ? 555 : 400;
    const height = tall ? Math.min(2160, this.ceiling - 130) : (kind === '电视柜' ? 620 : 850);
    let site, w;
    for (w of [1040, 840, 660]) {
      site = this.place(w + 70, depth + w / 2 + 65, faces, { clearance: 180, target });
      if (site) break;
    }
    if (!site) return false;
    const { side, center } = site;
    const add = this.local(site, 'case');
    add(0, 18, height / 2, w - 36, 16, height - 36, 'wood');
    for (const sign of [-1, 1]) {
      add(sign * (w / 2 - 9), depth / 2 + 5, height / 2, 18, depth - 10, height, 'wood');
    }
    for (const z of [10, 287, height - 10]) add(0, depth / 2 + 5, z, w - 36, depth - 10, 20, 'wood');
    for (let z = 640; z < height - 120; z += 360) add(0, depth / 2 + 15, z, w - 36, depth - 30, 18, 'oak');
    if (height >= 800) {
      for (let j = 0; j < 5; j++) {
        const h = 145 + j * 16;
        add((j - 2) * 53, depth - 130, 297 + h / 2, 45, 190, h, ['clay', 'oak', 'accent', 'linen', 'white'][j]);
      }
    }
    for (const [sign, leaf, title] of [[-1, 'left', '左门'], [1, 'right', '右门']]) {
      const action = this.prefix + leaf;
      const rot = side.sign * (side.vertical ? -1 : 1);
      const pivot = side.xy(center + sign * (w / 2 - 4), depth + 24);
      this.plan.actions.push({ id: action, name: this.name + kind + title, type: 'hinge', pivot, degrees: -sign * rot * 90 });
      add(sign * w / 4, depth + 14, (height + 300) / 2, w / 2 - 8, 18, height - 308,
        'linen', { action, round: 4 });
      add(sign * 46, depth + 34, Math.min(1030, (height + 300) / 2), 15, 22, 135, 'brass', { action, round: 6 });
    }
    const action = this.prefix + 'drawer';
    this.plan.actions.push({ id: action, name: this.name + kind + '抽屉', type: 'slide',
      delta: [...side.size(0, side.sign * (depth - 85)), 0] });
    add(0, depth + 14, 149, w - 8, 18, 282, 'oak', { action, round: 4 });
    add(0, depth + 34, 184, 170, 22, 15, 'brass', { action, round: 6 });
    add(0, (depth + 52) / 2, 47, w - 66, depth - 52, 16, 'wood', { action });
    for (const sign of [-1, 1]) {
      add(sign * (w / 2 - 41), (depth + 52) / 2, 125, 16, depth - 52, 140, 'oak', { action });
    }
    add(0, 60, 125, w - 98, 16, 140, 'oak', { action });
    if (kind === '电视柜') {
      const display = round((w - 30) * 9 / 16);
      add(0, 180, height + 15, 460, 220, 30, 'ink');
      add(0, 180, height + 30 + display / 2, w - 30, 48, display, 'ink', { round: 18 });
      add(0, 208, height + 30 + display / 2, w - 66, 8, display - 36, 'screen');
    } else if (kind === '橱柜' || kind === '洗手台') {
      add(0, depth / 2 + 16, height + 18, w, depth + 16, 36, 'white');
      add(0, depth * 0.6, height + 40, w * 0.6, depth * 0.55, 8, 'screen', { round: 4 });
      add(0, 80, height + 128, 26, 26, 184, 'brass', { shape: 'cylinder' });
      add(0, 144, height + 220, 26, 150, 26, 'brass', { round: 9 });
    }
    return true;
  }

  curtain() {
    for (const width of [2200, 1600, 1100, 800]) {
      const site = this.place(width, 145, 'SN');
      if (!site) continue;
      const { side, center } = site;
      const action = this.prefix + 'shade';
      const add = this.local(site, 'curtain');
      this.plan.actions.push({ id: action, name: this.name + '窗帘试位', type: 'curtain',
        pivot: side.xy(center - width / 2, 70), scale: width / 200 });
      add(0, 70, this.ceiling - 65, width, 44, 30, 'wood');
      for (let i = 0; i < 8; i++) {
        add(-width / 2 + 12.5 + 25 * i, i % 2 ? 76 : 60, this.ceiling / 2 - 20,
          25, 65, this.ceiling - 120, i % 2 ? 'linen' : 'fabric', { action, round: 10 });
      }
      return;
    }
  }

  lounge() {
    let site, w;
    for (w of [2560, 1960, 1460]) {
      site = this.place(w + 40, 1160, 'NEWS', { clearance: 300 });
      if (site) break;
    }
    if (!site) {
      this.cabinet('边柜');
      this.curtain();
      return;
    }
    const { side, center } = site;
    const action = this.prefix + 'seat';
    this.plan.actions.push({ id: action, name: this.name + '沙发前移', type: 'slide',
      delta: [...side.size(0, side.sign * 250), 0] });
    const sofa = this.local(site, 'sofa', { action });
    sofa(0, 470, 165, w, 850, 300, 'accent', { round: 70 });
    for (const s of [-1, 1]) sofa(s * (w / 2 - 75), 470, 390, 150, 850, 380, 'accent', { round: 70 });
    const n = w > 2000 ? 3 : 2, span = (w - 300) / n;
    for (let i = 0; i < n; i++) {
      const u = (i - (n - 1) / 2) * span;
      sofa(u, 178, 595, span - 6, 245, 560, 'fabric', { round: 90 });
      sofa(u, 595, 395, span - 6, 580, 160, 'linen', { round: 65 });
    }
    for (const s of [-1, 1]) {
      sofa(s * (w / 2 - 360), 395, 645, 340, 190, 340, s > 0 ? 'accent' : 'clay', { round: 85 });
    }
    const table = this.local(site, 'table');
    for (const size of [740, 510]) {
      const v = 1400 + size / 2;
      const box = bounds(...side.xy(center, v), size + 140, size + 140);
      if (this.a + 300 < box[0] && this.b + 300 < box[1] && this.x - 300 > box[2] &&
          this.y - 300 > box[3] && !this.occupied.some(b => overlap(box, b)) && !this.gaps.some(b => overlap(box, b))) {
        this.occupied.push(box);
        table(0, v, 7, size + 130, size + 130, 14, 'rug', { shape: 'cylinder' });
        table(0, v, 168, size * 0.65, size * 0.65, 308, 'wood', { shape: 'cylinder' });
        table(0, v, 343, size, size, 42, 'white', { shape: 'cylinder' });
        table(0, v, 380, 225, 155, 32, 'accent', { round: 5 });
        break;
      }
    }
    const opposite = { N: 'S', E: 'W', W: 'E', S: 'N' }[side.face];
    if (!this.cabinet('电视柜', opposite, center)) this.cabinet('边柜');
    this.curtain();
    const pot = this.place(500, 525, 'ESWN');
    if (pot) {
      const plant = this.local(pot, 'plant');
      plant(0, 260, 170, 338, 338, 340, 'clay', { shape: 'cylinder' });
      [-116, 105, -32, 42].forEach((u, i) => {
        plant(u, 214 + i % 2 * 94, 500 + i * 50, 175, 198, 420 + i * 70,
          i % 2 ? 'leaf' : 'accent', { shape: 'ball' });
      });
    }
  }

  bedroom() {
    for (const w of [1800, 1500, 1200, 940]) {
      const site = this.place(w + 90, 2080, 'ESWN', { clearance: 420 });
      if (!site) continue;
      const bed = this.local(site, 'bed');
      bed(0, 1050, 138, w, 2020, 276, 'wood', { round: 32 });
      bed(0, 82, 570, w + 60, 110, 590, 'accent', { round: 50 });
      bed(0, 1100, 387, w - 12, 1900, 222, 'white', { round: 65 });
      bed(0, 1315, 544, w + 32, 1490, 92, 'linen', { round: 45 });
      bed(0, 1720, 610, w + 48, 425, 40, 'accent', { round: 18 });
      for (const s of [-1, 1]) bed(s * w / 4, 363, 560, w * 0.42, 380, 124, 'fabric', { round: 58 });
      break;
    }
    this.curtain();
    this.cabinet('衣柜');
  }

  work(dining) {
    for (const w of [1460, 1080, 840]) {
      const site = this.place(w + 60, 1840, 'SEWN', { clearance: 200 });
      if (!site) continue;
      const add = this.local(site, dining ? 'dining' : 'desk');
      add(0, 365, 732, w, 670, 56, 'oak', { round: 24 });
      for (const s of [-1, 1]) {
        for (const t of [-1, 1]) add(s * (w / 2 - 50), 365 + t * 270, 352, 62, 62, 704, 'wood');
      }
      if (!dining) {
        add(0, 224, 918, 50, 45, 316, 'ink');
        add(0, 270, 1080, 640, 50, 380, 'screen', { round: 15 });
        add(0, 540, 770, 430, 145, 20, 'fabric', { round: 6 });
      }
      const seats = dining && w >= 1080 ? [-w / 4, w / 4] : [0];
      seats.forEach((u, i) => {
        const { side } = site;
        const action = this.prefix + 'chair' + (i + 1);
        this.plan.actions.push({ id: action, name: this.name + '拉椅' + (i + 1), type: 'slide',
          delta: [...side.size(0, side.sign * 360), 0] });
        add(u, 1010, 201, 88, 88, 402, 'wood', { shape: 'cylinder', action });
        add(u, 1010, 24, 382, 382, 48, 'wood', { shape: 'cylinder', action });
        add(u, 1010, 449, 464, 464, 94, 'accent', { shape: 'cylinder', action });
        add(u, 1220, 663, 445, 72, 350, 'fabric', { round: 35, action });
      });
      break;
    }
    this.curtain();
    this.cabinet(dining ? '餐边柜' : '书柜');
  }

  furnish() {
    const name = this.name, wet = wetRoom(name);
    this.floor(wet);
    if (name.includes('厨')) this.cabinet('橱柜');
    else if (wet) this.cabinet('洗手台');
    else if (/客厅|客餐|起居|会客/.test(name)) this.lounge();
    else if (/卧|儿童|客房|老人|睡/.test(name)) this.bedroom();
    else if (/书|办公|工作|餐/.test(name)) this.work(name.includes('餐'));
    else if (!/走廊|过道|通道|楼梯/.test(name)) this.cabinet('储物柜');
  }

  points(level) {
    const p = this.plan;
    const point = ({ side, center }, z) => ({ at: [...side.xy(center, 9), z], face: side.face });
    const first = p.circuits.length < 8 && this.place(180, 120, 'SENW', { margin: 90 });
    if (first) {
      const key = this.prefix + 'main';
      const x = round((this.a + this.x) / 2), y = round((this.b + this.y) / 2);
      p.circuits.push({ id: key, name: this.name + '主灯', kelvin: 3500, fixtures: [[x, y, this.ceiling - 35, 135]] });
      p.presets.日常[key] = 70;
      p.presets.补光[key] = level;
      p.presets.夜间[key] = 12;
      const second = this.place(180, 120, 'NWES', { margin: 90 });
      for (const [site, label] of [[first, '开关'], [second, '联控']]) {
        if (site) p.stations.push({ id: 'S' + (p.stations.length + 1), name: this.name + label,
          keys: [key], ...point(site, 1220) });
      }
    }
    if (!/卫|浴|阳台|洗/.test(this.name)) {
      const site = this.place(240, 140, 'EWSN', { margin: 95 });
      if (site) p.outlets.push({ id: 'P' + (p.outlets.length + 1), name: this.name + '备用插座',
        count: 2, ...point(site, this.name.includes('厨') ? 1100 : 350) });
    }
  }

  nightLight() {
    const p = this.plan, main = this.prefix + 'main';
    if (p.circuits.length >= 8 || !(main in p.presets.日常) || wetRoom(this.name)) return;
    const site = this.place(220, 205, 'ESWN', { margin: 90 });
    if (!site) return;
    this.local(site, 'night')(0, 100, 103, 132, 132, 206, 'brass', { shape: 'cylinder' });
    const key = this.prefix + 'night';
    p.circuits.push({ id: key, name: this.name + '夜灯', kelvin: 2700,
      fixtures: [[...site.side.xy(site.center, 100), 219, 76]] });
    for (const station of p.stations) {
      if (station.keys.includes(main)) station.keys.push(key);
    }
    p.presets.夜间[main] = 0;
    p.presets.夜间[key] = 30;
    p.presets.补光[key] = 45;
  }
}

export function makePlan(floor, video, style, { ceiling = 2700, roomNames = null } = {}) {
  if (!Array.isArray(floor?.rooms) || !floor.rooms.length || !Array.isArray(floor.walls) || !floor.walls.length) {
    throw new Error('没有可用的房间或墙线，请核对户型图');
  }
  const { width, height, rooms } = floor;
  if (!Number.isFinite(ceiling) || ceiling < 1800) throw new Error('请核对层高，单位为毫米');
  if (!Number.isFinite(width) || !Number.isFinite(height) || width > 100000 || height > 100000) {
    throw new Error('请核对户型总尺寸，单位为毫米');
  }
  for (const r of rooms) {
    if (!vector(r, 4) || !(0 <= r[0] && r[0] < r[2] && r[2] <= width &&
        0 <= r[1] && r[1] < r[3] && r[3] <= height)) {
      throw new Error('请核对房间净边界和户型总尺寸');
    }
  }
  const names = namesFor(rooms, roomNames, floor.labels);
  const { palette, level } = paletteFor(style, video);
  const scales = { manual: '按输入尺寸', ocr: '图纸读数待核', mixed: '部分估算' };
  const scale = Object.hasOwn(scales, floor.scale) ? scales[floor.scale] : '尺寸估算';
  const plan = {
    version: 1, title: '住宅改造预览',
    caption: scale + (roomNames == null ? ' · 房间用途为建议' : '') + ' · 布置示意',
    rooms: rooms.map((r, i) => ({ id: 'r' + (i + 1), name: names[i], bounds: [...r] })),
    palette, parts: [], actions: [], circuits: [], stations: [], outlets: [],
    presets: { 日常: {}, 补光: {}, 夜间: {}, 全关: {} }
  };
  const walls = floor.walls.map((wall, i) => {
    if (!vector(wall, 5) || (wall[0] === wall[2]) === (wall[1] === wall[3]) || wall[4] <= 0) {
      throw new Error('请核对墙线，需要非零水平或垂直墙段和正墙厚');
    }
    const [a, b, x, y, thickness] = wall;
    const dx = Math.abs(x - a) || thickness, dy = Math.abs(y - b) || thickness;
    const cx = (a + x) / 2, cy = (b + y) / 2;
    const box = bounds(cx, cy, dx, dy), upright = a === x;
    const cut = upright ? box[2] >= width - 20 : box[3] >= height - 20;
    plan.parts.push({ id: 'wall' + (i + 1), at: [cx, cy, ceiling / 2],
      size: [dx, dy, ceiling], mat: 'wall', cut, phase: 'both' });
    return { box, upright };
  });
  plan.parts.push({ id: 'slab', at: [width / 2, height / 2, -73], size: [width, height, 126],
    mat: 'wood', phase: 'both' });
  const occupied = walls.map(w => w.box);
  const order = [...plan.rooms].sort((a, b) => area(b.bounds) - area(a.bounds));
  const layouts = order.map(room => {
    const layout = new Room(plan, room, walls, occupied, ceiling);
    layout.furnish();
    layout.points(level);
    return layout;
  });
  // Reserve the viewer's eight light slots for main lights before adding night lights.
  for (const layout of layouts) layout.nightLight();
  for (const action of plan.actions) {
    if (action.type === 'curtain') continue;
    const prefix = action.id.split('_')[0] + '_';
    action.against = plan.parts.filter(o =>
      (o.id.startsWith(prefix) || o.id.startsWith('wall')) &&
      o.action !== action.id && o.phase !== 'existing').map(o => o.id);
  }
  return plan;
}
