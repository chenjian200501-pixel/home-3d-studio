"""Synthetic floor plans only. Exercise the same collision checker as the viewer."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from furnish import make_plan


def row(count=1, width=4300, depth=4100):
    """A row of rooms with a 900 mm opening at each south edge."""
    walls = [[0, 60, width*count, 60, 120], [60, 0, 60, depth, 120]]
    rooms = []
    for i in range(count):
        a, b = i*width, (i+1)*width
        walls.extend([[b-60, depth, b-60, 0, 120],
                      [a, depth-60, b-1200, depth-60, 120],
                      [b-300, depth-60, b, depth-60, 120]])
        rooms.append([a+120, 120, b-120, depth-120])
    return dict(width=width*count, height=depth, walls=walls, rooms=rooms, scale='manual')


class FurnishTests(unittest.TestCase):
    def test_user_names_override_labels_before_heuristics(self):
        floor = dict(row(3), labels=['书房', '', '客厅'])
        plan = make_plan(floor, None, None)
        self.assertEqual([r['name'] for r in plan['rooms']], ['书房','主卧','客厅'])
        given = ['餐厅', '厨房', '客厅']
        plan = make_plan(floor, None, None, room_names=given)
        self.assertEqual([r['name'] for r in plan['rooms']], given)

    def test_shell_and_access(self):
        floor = row(2)
        floor['walls'][0][1] = floor['walls'][0][3] = 59
        floor['walls'][0][-1] = 121  # 119.5 mm wall face rounds to 120 in rooms
        plan = make_plan(floor, None, None, ceiling=2930, room_names=['客厅', '主卧'])
        self.assertEqual([r['bounds'] for r in plan['rooms']], floor['rooms'])
        walls = [o for o in plan['parts'] if o['mat'] == 'wall']
        self.assertEqual(len(walls), len(floor['walls']))
        self.assertFalse(walls[2]['cut'])  # interior partition
        self.assertTrue(walls[3]['cut'])
        for o, (x, y, u, v, t) in zip(walls, floor['walls']):
            self.assertEqual(o['at'], [(x+u)/2, (y+v)/2, 1465])
            self.assertEqual(o['size'], [abs(x-u) or t, abs(y-v) or t, 2930])
            self.assertEqual(o['phase'], 'both')
        self.assertTrue(any(o['phase'] == 'existing' for o in plan['parts']))
        self.assertTrue(any('_sofa_' in o['id'] for o in plan['parts']))
        self.assertTrue(any('_bed_' in o['id'] for o in plan['parts']))
        for part in plan['parts']:
            x, y, z = part['at']
            w, d, _ = part['size']
            if part['phase'] == 'design' and z > 0:
                for right in (4300, 8600):
                    self.assertFalse(x+w/2 > right-1200 and x-w/2 < right-300 and y+d/2 > 3030)

    def test_proposals_style_and_exposure(self):
        floor = row()
        floor['scale'] = 'estimate'
        style = {'palette': {'accent': '#334422', 'oak': '#997755'}, 'file': 'private/photo.jpg'}
        dim = make_plan(floor, dict(brightness=.1, warmth=.3), style)
        bright = make_plan(floor, dict(brightness=.9, warmth=-.3), style)
        self.assertIn('建议', dim['caption'])
        self.assertIn('估算', dim['caption'])
        self.assertEqual(dim['palette']['accent'], '#334422')
        self.assertNotIn(style['file'], json.dumps(dim))
        self.assertNotEqual(dim['palette']['bare'], bright['palette']['bare'])
        self.assertGreater(dim['presets']['补光']['r1_main'], bright['presets']['补光']['r1_main'])
        self.assertEqual({a['type'] for a in dim['actions']}, {'hinge', 'slide', 'curtain'})
        self.assertTrue(dim['outlets'])
        self.assertEqual(dim['stations'][0]['keys'], dim['stations'][1]['keys'])
        self.assertGreater(len(dim['stations'][0]['keys']), 1)

    def test_cap_and_fit(self):
        many = make_plan(row(11), {}, {})
        self.assertEqual(len(many['rooms']), 11)
        self.assertLessEqual(sum(len(c['fixtures']) for c in many['circuits']), 8)
        narrow = make_plan(row(width=1500, depth=1300), {}, {}, room_names=['卧室'])
        self.assertFalse(any('_bed_' in o['id'] for o in narrow['parts']))
        with self.assertRaises(ValueError):
            make_plan(row(), {}, {}, room_names=['卧室', '书房'])
        with self.assertRaises(ValueError):
            make_plan({**row(), 'walls': [[1, 2, 3, 4, 200]]}, {}, {})

    @unittest.skipUnless(shutil.which('node'), 'requires Node.js')
    def test_builder_validation(self):
        plans = [
            make_plan(row(4), {}, {}, room_names=['客厅', '主卧', '书房', '餐厅']),
            make_plan(row(3, 2120, 2850), {}, {}, room_names=['卫生间', '厨房', '衣帽间']),
            make_plan(row(2, 1670, 1750), {}, {}),
        ]
        code = """import {validate} from './check.mjs';
                  import fs from 'node:fs';
                  console.log(JSON.stringify(JSON.parse(fs.readFileSync(0)).map(validate)));"""
        proc = subprocess.run(['node', '--input-type=module', '-e', code],
                              cwd=ROOT/'assets'/'starter', text=True, capture_output=True,
                              input=json.dumps(plans, allow_nan=False), timeout=30)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertGreater(json.loads(proc.stdout)[0]['sampledPairs'], 0)


if __name__ == '__main__':
    unittest.main()
