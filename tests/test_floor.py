"""Tests build their own annotated plan. No customer materials or network needed."""
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

import cv2
import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import floor


def plan(rotate=90):
    image = Image.new("L", (1050, 720), 255)
    draw = ImageDraw.Draw(image)
    draw.rectangle((150, 120, 949, 619), outline=0, width=15)
    draw.rectangle((400, 120, 409, 279), fill=0)
    draw.rectangle((400, 360, 409, 619), fill=0)
    draw.rectangle((640, 605, 729, 619), fill=255)
    draw.line((150, 90, 949, 90), fill=0, width=2)
    draw.line((115, 120, 115, 619), fill=0, width=2)
    for txt, angle, position in (("8000", 0, (465, 20)), ("5000", rotate, (20, 280))):
        pixels = np.full((65, 170), 255, np.uint8)
        cv2.putText(pixels, txt, (10, 45), cv2.FONT_HERSHEY_SIMPLEX, 1.5, 0, 2, cv2.LINE_AA)
        image.paste(Image.fromarray(pixels).rotate(angle, expand=True), position)
    return image


class FloorTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        self.file = self.out / "floor.png"
        plan().save(self.file)

    def analyze(self, **kw):
        info = floor.analyze_floor(self.file, self.out, **kw)
        json.dumps(info, allow_nan=False)
        with Image.open(self.out / "floor-preview.jpg") as preview:
            self.assertLessEqual(max(preview.size), 1280)
            preview.verify()
        return info

    def test_manual_clearances_preserve_two_openings(self):
        with patch.object(floor, "_totals", side_effect=AssertionError):
            info = self.analyze(width=8000, height=5000)
        self.assertEqual(info["scale"], "manual")
        self.assertEqual(info["rooms"], [[150, 150, 2500, 4850], [2600, 150, 7850, 4850]])
        self.assertEqual(len(info["walls"]), 7)
        self.assertIn([2550, 0, 2550, 1600, 100], info["walls"])
        self.assertIn([2550, 2400, 2550, 5000, 100], info["walls"])
        self.assertIn([0, 4925, 4900, 4925, 150], info["walls"])
        self.assertIn([5800, 4925, 8000, 4925, 150], info["walls"])

    def test_manual_one_axis(self):
        for kw in (dict(width=8800), dict(height=5500)):
            info = self.analyze(**kw)
            self.assertEqual((info["width"], info["height"], info["scale"]), (8800, 5500, "mixed"))
            self.assertIn("推算", info["warnings"][0])

    def test_door_bridging_keeps_narrow_hallway(self):
        image = plan()
        ImageDraw.Draw(image).rectangle((500, 120, 509, 619), fill=0)
        image.save(self.file)
        info = self.analyze(width=8000, height=5000)
        self.assertIn([2600, 150, 3500, 4850], info["rooms"])
        self.assertEqual(len(info["rooms"]), 3)

    def test_irregular_room_does_not_overlap_cutout(self):
        image = Image.new("L", (840, 540), 255)
        ImageDraw.Draw(image).line(
            [(20, 20), (820, 20), (820, 220), (470, 220), (470, 520),
             (20, 520), (20, 20)], fill=0, width=16)
        image.save(self.file)
        info = self.analyze(width=8160, height=5160)
        self.assertEqual(len(info["rooms"]), 1)
        self.assertLess(info["rooms"][0][2], 4600)
        self.assertIn("不规则", "".join(info["warnings"]))

    def test_no_ocr_or_implausible_numbers(self):
        with patch.object(floor.shutil, "which", return_value=None):
            info = self.analyze()
            self.assertIn("Tesseract", info["warnings"][0])
            self.assertEqual(info["labels"], ["", ""])
            self.assertEqual((info["width"], info["height"], info["scale"]), (10000, 6250, "estimate"))
        for values in ([28000, 5000], [None, 28000]):
            with patch.object(floor.shutil, "which", return_value="tesseract"), \
                    patch.object(floor, "_totals", return_value=values):
                self.assertEqual(self.analyze()["scale"], "estimate")

    @unittest.skipUnless(shutil.which("tesseract"), "Tesseract unavailable")
    def test_public_example_room_labels(self):
        self.file = Path(__file__).resolve().parents[1] / "assets" / "examples" / "floor.png"
        info = self.analyze()
        self.assertEqual(info["labels"], ["客厅", "卧室", "书房"])
        self.assertEqual(len(info["labels"]), len(info["rooms"]))
        self.assertEqual((info["width"], info["height"]), (8600, 5600))

    def test_room_label_whitelist_and_ambiguous_matches(self):
        # Model the TSV returned by two local OCR passes. Room one has a split
        # Chinese label. Room two has notes, a number, and conflicting names.
        def line(block, x, text):
            return f"5\t1\t{block}\t1\t1\t1\t{x}\t230\t16\t16\t94\t{text}\n"
        tsv = (line(1, 100, "次") + line(1, 120, "卧") +
               line(2, 400, "Bedroom") + line(2, 430, "Note") +
               line(3, 420, "9000") + line(4, 410, "未列出的备注"))
        with patch.object(floor.shutil, "which", return_value="tesseract"), \
                patch.object(floor.subprocess, "run") as run:
            pixels = np.array(plan())
            cv2.putText(pixels, "abc", (212, 375), cv2.FONT_HERSHEY_SIMPLEX, 1.0, 0, 2)
            Image.fromarray(pixels).save(self.file)
            run.return_value.returncode = 0
            run.return_value.stdout = tsv.encode()
            info = self.analyze(width=8000, height=5000)
            self.assertEqual(info["labels"], ["次卧", ""])
            self.assertNotIn("未列出的备注", json.dumps(info, ensure_ascii=False))
            self.assertLessEqual(run.call_count, 2)
            run.return_value.stdout = (tsv + line(5, 410, "厨房") + line(6, 420, "主卫")).encode()
            self.assertEqual(self.analyze(width=8000, height=5000)["labels"], ["次卧", ""])

    @unittest.skipUnless(shutil.which("tesseract"), "Tesseract unavailable")
    def test_ocr_both_rotation_directions(self):
        for rotate in (90, 270):
            with self.subTest(rotate=rotate):
                plan(rotate).save(self.file)
                info = self.analyze()
                self.assertEqual((info["width"], info["height"], info["scale"]), (8000, 5000, "ocr"))

    @unittest.skipUnless(shutil.which("pdftoppm"), "Poppler unavailable")
    def test_pdf_page_selection(self):
        self.file = self.file.with_suffix(".pdf")
        blank = Image.new("L", (1050, 720), 255)
        blank.save(self.file, save_all=True, append_images=[plan()])
        self.assertEqual(len(self.analyze(page=2, width=8000, height=5000)["rooms"]), 2)
        for page in (0, 1, 3):
            with self.assertRaises(ValueError):
                self.analyze(page=page)

    def test_rejects_invalid_inputs(self):
        for value in (0, -1, True, float("nan"), float("inf"), "10000"):
            with self.assertRaises(ValueError):
                self.analyze(width=value)
        for image in (Image.new("L", (640, 480), 255), Image.effect_noise((640, 480), 30),
                      Image.new("RGBA", (640, 480), (0, 0, 0, 0))):
            image.save(self.file)
            with self.assertRaises(ValueError):
                self.analyze()
        self.file.write_bytes(b"bad file")
        with self.assertRaises(ValueError) as error:
            self.analyze()
        self.assertNotIn(str(self.out), str(error.exception))


if __name__ == "__main__":
    unittest.main()
