"""Convert a measured or estimated axis-aligned floor plan into a v1 preview.

All distances are millimetres. The shell is immutable across phases. Furniture
occupies conservative rectangles including the full travel of doors/drawers.
"""
from __future__ import annotations

from dataclasses import dataclass
import math
import re


def _overlap(a, b):
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def _bounds(x, y, w, d):
    return x - w / 2, y - d / 2, x + w / 2, y + d / 2


def _area(r):
    return (r[2] - r[0]) * (r[3] - r[1])


def _palette(style, video):
    colors = dict(wall='#f2eee5', wood='#79523d', oak='#cbae87', fabric='#c9bcac',
                  accent='#567163', white='#fffaf2', ink='#263238', brass='#ba9553',
                  tile='#dfdfd9', clay='#b86744', leaf='#526c51', screen='#384b53')
    for key in ('wall', 'wood', 'oak', 'fabric', 'accent'):
        value = (style or {}).get('palette', {}).get(key, colors[key])
        if not isinstance(value, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', value):
            raise ValueError('配色需要使用六位十六进制色值')
        colors[key] = value
    warm = max(-1, min(1, (video or {}).get('warmth', 0)))
    light = max(0, min(1, (video or {}).get('brightness', .5)))
    base = 175 + light * 55
    colors['bare'] = '#' + ''.join(f'{round(base + t * warm):02x}' for t in (15, 3, -13))
    for key, src, pct in [('grain', 'oak', .12), ('linen', 'fabric', .32), ('rug', 'fabric', .58)]:
        colors[key] = '#' + ''.join(f'{round(int(colors[src][i:i+2], 16)*(1-pct)+255*pct):02x}'
                                    for i in (1, 3, 5))
    return colors, round(100 - light * 35)


def _names(rooms, names, labels=None):
    if names is not None:
        if isinstance(names, str) or len(names) != len(rooms) or any(
                not isinstance(n, str) or not n.strip() for n in names):
            raise ValueError('请按图中房间顺序为每间房填写一个名称')
        return [n.strip() for n in names]
    result = [''] * len(rooms)
    counts = {}
    if labels and len(labels) == len(rooms):
        for i, role in enumerate(labels):
            if role:
                counts[role] = counts.get(role, 0) + 1
                result[i] = role + (str(counts[role]) if counts[role] > 1 else '')
    for index in sorted(range(len(rooms)), key=lambda i: -_area(rooms[i])):
        if result[index]:
            continue
        r = rooms[index]
        narrow = min(r[2] - r[0], r[3] - r[1])
        if narrow < 1350:
            role = '过道'
        elif not counts.get('客厅'):
            role = '客厅'
        elif narrow >= 2400 and _area(r) >= 8e6:
            role = '主卧' if '主卧' not in counts else '次卧'
        elif _area(r) >= 5e6:
            role = '书房' if '书房' not in counts else '厨房'
        else:
            role = '储物间'
        counts[role] = counts.get(role, 0) + 1
        result[index] = role + (str(counts[role]) if counts[role] > 1 else '')
    return result


@dataclass(frozen=True)
class _Side:
    """A usable length of solid wall, with local coordinates along and into the room."""
    face: str
    surface: float
    start: float
    end: float

    @property
    def vertical(self):
        return self.face in 'EW'

    @property
    def sign(self):
        return 1 if self.face in 'SE' else -1

    def xy(self, u, v):
        t = self.surface + self.sign * v
        return [t, u] if self.vertical else [u, t]

    def size(self, w, d):
        return [d, w] if self.vertical else [w, d]

    def rect(self, center, w, d):
        return _bounds(*self.xy(center, d / 2), *self.size(w, d))


def _sides(room, walls):
    """Find wall faces at the clear room bounds. Keep gaps clear for access."""
    a, b, x, y = room
    sides, passages = [], []
    for face, edge, lo, hi in [('S', b, a, x), ('N', y, a, x), ('E', a, b, y), ('W', x, b, y)]:
        vertical = face in 'EW'
        i = 1 if vertical else 0
        spans = []
        for rect, upright in walls:
            if upright != vertical:
                continue
            surface = rect[(1-i) + (2 if face in 'SE' else 0)]
            tolerance = max(35, (rect[3-i] - rect[1-i]) / 2 + 25)
            start, end = max(lo, rect[i]), min(hi, rect[i+2])
            if abs(edge - surface) <= tolerance and end > start:
                sides.append(_Side(face, surface, start, end))
                spans.append((start, end))
        cursor = lo
        for start, end in sorted(spans) + [(hi, hi)]:
            if start - cursor >= 400:
                gap = _Side(face, edge, cursor, start)
                passages.append(gap.rect((cursor + start) / 2, start - cursor + 120, 950))
            cursor = max(end, cursor)
    return sides, passages


class _Room:
    def __init__(self, plan, room, walls, occupied, ceiling):
        self.p, self.r, self.ceiling = plan, room, ceiling
        self.name = room['name']
        self.a, self.b, self.x, self.y = room['bounds']
        self.sides, self.gaps = _sides(room['bounds'], walls)
        self.occupied = occupied
        self.prefix = room['id'] + '_'
        self.count = 0

    def place(self, width, depth, faces='SENW', *, margin=45, clearance=0, target=None):
        """Look for a solid backing, testing both centered and off-center placements."""
        for face in faces:
            for side in sorted(self.sides, key=lambda s: s.start - s.end):
                if side.face != face:
                    continue
                lo = math.ceil(side.start + margin + width / 2)
                hi = math.floor(side.end - margin - width / 2)
                if hi < lo:
                    continue
                mid = round((lo + hi) / 2)
                anchors = [mid, lo, hi, *range(lo + 100, hi, 100)]
                if target is not None:
                    anchors.append(min(hi, max(lo, target)))
                    anchors = sorted((a for a in anchors if abs(a-target) <= 450),
                                     key=lambda a: abs(a-target))
                for center in anchors:
                    box = side.rect(center, width, depth)
                    full = side.rect(center, width, depth + clearance)
                    # Wall centres, thickness and net room bounds are rounded separately.
                    if (full[0] < self.a-2 or full[1] < self.b-2 or
                            full[2] > self.x+2 or full[3] > self.y+2):
                        continue
                    if any(_overlap(full, b) for b in self.occupied) or any(
                            _overlap(box, b) for b in self.gaps):
                        continue
                    self.occupied.append(box)
                    return side, center
        return None

    def add(self, center, dims, mat, kind, **kwargs):
        self.count += 1
        self.p['parts'].append(dict(id=f'{self.prefix}{kind}_{self.count}', at=list(center),
                                    size=list(dims), mat=mat, phase='design', **kwargs))

    def local(self, site, kind, **defaults):
        side, center = site

        def add(u, v, z, w, d, h, mat, **kwargs):
            self.add([*side.xy(center + u, v), z], [*side.size(w, d), h], mat, kind,
                     **defaults, **kwargs)
        return add

    def floor(self, wet):
        w, d = self.x - self.a, self.y - self.b
        x, y = (self.a + self.x) / 2, (self.b + self.y) / 2
        self.add([x, y, -5], [w, d, 10], 'bare', 'floor')
        self.p['parts'][-1]['phase'] = 'existing'
        n = 1 if wet else max(1, min(36, round(d / 210)))
        for i in range(n):
            self.add([x, self.b + (i+.5)*d/n, -5], [w, max(d/n-2, d/n*.9), 10],
                     'tile' if wet else ('grain' if i % 4 == 1 else 'oak'), 'floor')
        self.add([x, y, self.ceiling + 30], [w, d, 60], 'white', 'ceiling', roof=True)
        self.p['parts'][-1]['phase'] = 'both'

    def cabinet(self, kind, faces='SEWN', target=None):
        tall = kind in ('衣柜', '书柜', '储物柜')
        depth = 555 if kind in ('衣柜', '橱柜') else 400
        height = min(2160, self.ceiling - 130) if tall else (620 if kind == '电视柜' else 850)
        for w in (1040, 840, 660):
            site = self.place(w+70, depth + w/2 + 65, faces, clearance=180, target=target)
            if site:
                break
        else:
            return False
        side, c = site
        add = self.local(site, 'case')
        add(0, 18, height/2, w-36, 16, height-36, 'wood')
        for sign in (-1, 1):
            add(sign*(w/2-9), depth/2+5, height/2, 18, depth-10, height, 'wood')
        for z in (10, 287, height-10):
            add(0, depth/2+5, z, w-36, depth-10, 20, 'wood')
        for z in range(640, height-120, 360):
            add(0, depth/2+15, z, w-36, depth-30, 18, 'oak')
        if height >= 800:
            for j in range(5):
                h = 145 + j*16
                add((j-2)*53, depth-130, 297+h/2, 45, 190, h,
                    ('clay', 'oak', 'accent', 'linen', 'white')[j])
        for sign, leaf, title in [(-1, 'left', '左门'), (1, 'right', '右门')]:
            action = self.prefix + leaf
            rot = side.sign * (-1 if side.vertical else 1)
            pivot = side.xy(c + sign*(w/2-4), depth + 24)
            self.p['actions'].append(dict(id=action, name=self.name + kind + title,
                                          type='hinge', pivot=pivot, degrees=-sign*rot*90))
            add(sign*w/4, depth+14, (height+300)/2, w/2-8, 18, height-308,
                'linen', action=action, round=4)
            add(sign*46, depth+34, min(1030, (height+300)/2), 15, 22, 135,
                'brass', action=action, round=6)
        action = self.prefix + 'drawer'
        self.p['actions'].append(dict(id=action, name=self.name + kind + '抽屉', type='slide',
                                      delta=[*side.size(0, side.sign*(depth-85)), 0]))
        add(0, depth+14, 149, w-8, 18, 282, 'oak', action=action, round=4)
        add(0, depth+34, 184, 170, 22, 15, 'brass', action=action, round=6)
        add(0, (depth+52)/2, 47, w-66, depth-52, 16, 'wood', action=action)
        for sign in (-1, 1):
            add(sign*(w/2-41), (depth+52)/2, 125, 16, depth-52, 140, 'oak', action=action)
        add(0, 60, 125, w-98, 16, 140, 'oak', action=action)
        if kind == '电视柜':
            display = round((w-30)*9/16)
            add(0, 180, height+15, 460, 220, 30, 'ink')
            add(0, 180, height+30+display/2, w-30, 48, display, 'ink', round=18)
            add(0, 208, height+30+display/2, w-66, 8, display-36, 'screen')
        elif kind in ('橱柜', '洗手台'):
            add(0, depth/2+16, height+18, w, depth+16, 36, 'white')
            add(0, depth*.6, height+40, w*.6, depth*.55, 8, 'screen', round=4)
            add(0, 80, height+128, 26, 26, 184, 'brass', shape='cylinder')
            add(0, 144, height+220, 26, 150, 26, 'brass', round=9)
        return True

    def curtain(self):
        for width in (2200, 1600, 1100, 800):
            site = self.place(width, 145, 'SN')
            if site:
                break
        else:
            return
        side, c = site
        action = self.prefix + 'shade'
        add = self.local(site, 'curtain')
        self.p['actions'].append(dict(id=action, name=self.name+'窗帘试位', type='curtain',
                                      pivot=side.xy(c-width/2, 70), scale=width/200))
        add(0, 70, self.ceiling-65, width, 44, 30, 'wood')
        for i in range(8):
            add(-width/2+12.5+25*i, 76 if i%2 else 60, self.ceiling/2-20,
                25, 65, self.ceiling-120, 'linen' if i%2 else 'fabric', action=action, round=10)

    def lounge(self):
        for w in (2560, 1960, 1460):
            site = self.place(w+40, 1160, 'NEWS', clearance=300)
            if site:
                break
        else:
            self.cabinet('边柜')
            self.curtain()
            return
        side, center = site
        action = self.prefix + 'seat'
        self.p['actions'].append(dict(id=action, name=self.name + '沙发前移', type='slide',
                                      delta=[*side.size(0, side.sign*250), 0]))
        add = self.local(site, 'sofa', action=action)
        add(0, 470, 165, w, 850, 300, 'accent', round=70)
        for s in (-1, 1):
            add(s*(w/2-75), 470, 390, 150, 850, 380, 'accent', round=70)
        n = 3 if w > 2000 else 2
        span = (w-300)/n
        for i in range(n):
            u = (i-(n-1)/2)*span
            add(u, 178, 595, span-6, 245, 560, 'fabric', round=90)
            add(u, 595, 395, span-6, 580, 160, 'linen', round=65)
        for s in (-1, 1):
            add(s*(w/2-360), 395, 645, 340, 190, 340,
                'accent' if s > 0 else 'clay', round=85)
        add = self.local(site, 'table')
        for size in (740, 510):
            box = _bounds(*side.xy(center, 1400+size/2), size+140, size+140)
            if (self.a+300 < box[0] and self.b+300 < box[1] and self.x-300 > box[2]
                    and self.y-300 > box[3] and not any(_overlap(box, b) for b in self.occupied+self.gaps)):
                self.occupied.append(box)
                add(0, 1400+size/2, 7, size+130, size+130, 14, 'rug', shape='cylinder')
                add(0, 1400+size/2, 168, size*.65, size*.65, 308, 'wood', shape='cylinder')
                add(0, 1400+size/2, 343, size, size, 42, 'white', shape='cylinder')
                add(0, 1400+size/2, 380, 225, 155, 32, 'accent', round=5)
                break
        opposite = {'N':'S', 'E':'W', 'W':'E', 'S':'N'}[side.face]
        if not self.cabinet('电视柜', opposite, target=center):
            self.cabinet('边柜')
        self.curtain()
        pot = self.place(500, 525, 'ESWN')
        if pot:
            add = self.local(pot, 'plant')
            add(0, 260, 170, 338, 338, 340, 'clay', shape='cylinder')
            for i, u in enumerate((-116, 105, -32, 42)):
                add(u, 214+i%2*94, 500+i*50, 175, 198, 420+i*70,
                    'leaf' if i%2 else 'accent', shape='ball')

    def bedroom(self):
        for w in (1800, 1500, 1200, 940):
            site = self.place(w+90, 2080, 'ESWN', clearance=420)
            if site:
                add = self.local(site, 'bed')
                add(0, 1050, 138, w, 2020, 276, 'wood', round=32)
                add(0, 82, 570, w+60, 110, 590, 'accent', round=50)
                add(0, 1100, 387, w-12, 1900, 222, 'white', round=65)
                add(0, 1315, 544, w+32, 1490, 92, 'linen', round=45)
                add(0, 1720, 610, w+48, 425, 40, 'accent', round=18)
                for s in (-1, 1):
                    add(s*w/4, 363, 560, w*.42, 380, 124, 'fabric', round=58)
                break
        self.curtain()
        self.cabinet('衣柜')

    def work(self, dining):
        for w in (1460, 1080, 840):
            site = self.place(w+60, 1840, 'SEWN', clearance=200)
            if site:
                add = self.local(site, 'dining' if dining else 'desk')
                add(0, 365, 732, w, 670, 56, 'oak', round=24)
                for s in (-1, 1):
                    for t in (-1, 1):
                        add(s*(w/2-50), 365+t*270, 352, 62, 62, 704, 'wood')
                if not dining:
                    add(0, 224, 918, 50, 45, 316, 'ink')
                    add(0, 270, 1080, 640, 50, 380, 'screen', round=15)
                    add(0, 540, 770, 430, 145, 20, 'fabric', round=6)
                for i, u in enumerate((-w/4, w/4) if dining and w >= 1080 else (0,)):
                    side = site[0]
                    action = self.prefix+'chair'+str(i+1)
                    self.p['actions'].append(dict(id=action, name=self.name+'拉椅'+str(i+1),
                                                  type='slide', delta=[*side.size(0, side.sign*360), 0]))
                    add(u, 1010, 201, 88, 88, 402, 'wood', shape='cylinder', action=action)
                    add(u, 1010, 24, 382, 382, 48, 'wood', shape='cylinder', action=action)
                    add(u, 1010, 449, 464, 464, 94, 'accent', shape='cylinder', action=action)
                    add(u, 1220, 663, 445, 72, 350, 'fabric', round=35, action=action)
                break
        self.curtain()
        self.cabinet('餐边柜' if dining else '书柜')

    def furnish(self):
        name = self.name
        wet = any(k in name for k in ('厨', '卫', '浴', '洗', '阳台'))
        self.floor(wet)
        if '厨' in name:
            self.cabinet('橱柜')
        elif wet:
            self.cabinet('洗手台')
        elif any(k in name for k in ('客厅', '客餐', '起居', '会客')):
            self.lounge()
        elif any(k in name for k in ('卧', '儿童', '客房', '老人', '睡')):
            self.bedroom()
        elif any(k in name for k in ('书', '办公', '工作', '餐')):
            self.work('餐' in name)
        elif not any(k in name for k in ('走廊', '过道', '通道', '楼梯')):
            self.cabinet('储物柜')

    def points(self, level):
        p = self.p

        def point(site, z):
            side, u = site
            return dict(at=[*side.xy(u, 9), z], face=side.face)

        if len(p['circuits']) < 8 and (first := self.place(180, 120, margin=90)):
            key = self.prefix + 'main'
            x, y = round((self.a+self.x)/2), round((self.b+self.y)/2)
            p['circuits'].append(dict(id=key, name=self.name+'主灯', kelvin=3500,
                                      fixtures=[[x, y, self.ceiling-35, 135]]))
            p['presets']['日常'][key] = 70
            p['presets']['补光'][key] = level
            p['presets']['夜间'][key] = 12
            for site, label in [(first, '开关'), (self.place(180, 120, 'NWES', margin=90), '联控')]:
                if site:
                    p['stations'].append(dict(id='S'+str(len(p['stations'])+1), name=self.name+label,
                                              keys=[key], **point(site, 1220)))
        if not any(k in self.name for k in ('卫', '浴', '阳台', '洗')):
            site = self.place(240, 140, 'EWSN', margin=95)
            if site:
                p['outlets'].append(dict(id='P'+str(len(p['outlets'])+1), name=self.name+'备用插座',
                                         count=2, **point(site, 1100 if '厨' in self.name else 350)))

    def night_light(self):
        p = self.p
        main = self.prefix+'main'
        if len(p['circuits']) >= 8 or main not in p['presets']['日常']:
            return
        if any(k in self.name for k in ('厨', '卫', '浴', '洗', '阳台')):
            return
        site = self.place(220, 205, 'ESWN', margin=90)
        if site:
            add = self.local(site, 'night')
            add(0, 100, 103, 132, 132, 206, 'brass', shape='cylinder')
            key = self.prefix + 'night'
            side, c = site
            p['circuits'].append(dict(id=key, name=self.name+'夜灯', kelvin=2700,
                                      fixtures=[[*side.xy(c, 100), 219, 76]]))
            for station in p['stations']:
                if main in station['keys']:
                    station['keys'].append(key)
            p['presets']['夜间'][main] = 0
            p['presets']['夜间'][key] = 30
            p['presets']['补光'][key] = 45


def make_plan(floor, video, style, *, ceiling=2700, room_names=None):
    """Return a self-contained v1 plan, with no source file paths or private notes."""
    width, height = floor['width'], floor['height']
    rooms = floor['rooms']
    if not rooms or not floor['walls']:
        raise ValueError('没有可用的房间或墙线，请核对户型图')
    if not math.isfinite(ceiling) or ceiling < 1800:
        raise ValueError('请核对层高，单位为毫米')
    for a, b, x, y in rooms:
        if not (0 <= a < x <= width and 0 <= b < y <= height):
            raise ValueError('请核对房间净边界和户型总尺寸')
    names = _names(rooms, room_names, floor.get('labels'))
    palette, level = _palette(style, video)
    scale = {'manual': '按输入尺寸', 'ocr': '图纸读数待核', 'mixed': '部分估算'}.get(floor.get('scale'), '尺寸估算')
    p = dict(version=1, title='住宅改造预览',
             caption=scale + (' · 房间用途为建议' if room_names is None else '') + ' · 布置示意',
             rooms=[dict(id='r'+str(i+1), name=n, bounds=list(r)) for i, (n,r) in enumerate(zip(names, rooms))],
             palette=palette, parts=[], actions=[], circuits=[], stations=[], outlets=[],
             presets={'日常': {}, '补光': {}, '夜间': {}, '全关': {}})
    walls = []
    for i, (a, b, x, y, thickness) in enumerate(floor['walls']):
        if (a == x) == (b == y) or thickness <= 0:
            raise ValueError('请核对墙线，需要非零水平或垂直墙段和正墙厚')
        dx, dy = abs(x-a) or thickness, abs(y-b) or thickness
        cx, cy = (a+x)/2, (b+y)/2
        box = _bounds(cx, cy, dx, dy)
        walls.append((box, a == x))
        cut = box[2] >= width-20 if a == x else box[3] >= height-20
        p['parts'].append(dict(id='wall'+str(i+1), at=[cx, cy, ceiling/2],
                               size=[dx, dy, ceiling], mat='wall', cut=cut, phase='both'))
    p['parts'].append(dict(id='slab', at=[width/2, height/2, -73], size=[width,height,126],
                           mat='wood', phase='both'))
    occupied = [box for box, _ in walls]
    layouts = []
    for room in sorted(p['rooms'], key=lambda r: -_area(r['bounds'])):
        layout = _Room(p, room, walls, occupied, ceiling)
        layout.furnish()
        layout.points(level)
        layouts.append(layout)
    for layout in layouts:
        layout.night_light()
    for action in p['actions']:
        if action['type'] == 'curtain':
            continue
        prefix = action['id'].split('_')[0] + '_'
        action['against'] = [o['id'] for o in p['parts']
                             if (o['id'].startswith(prefix) or o['id'].startswith('wall'))
                             and o.get('action') != action['id'] and o['phase'] != 'existing']
    return p
