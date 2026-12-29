"""Synthetic fixtures only. Run with python -m unittest discover -s tests."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from media import analyze_style, analyze_video  # noqa: E402


def room():
    image = Image.new("RGB", (240, 160), "#efdcc8")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 116, 239, 159), fill="#d2ad86")
    draw.rectangle((14, 29, 52, 115), fill="#805538")
    draw.rectangle((60, 63, 186, 112), fill="#aba498")
    draw.rectangle((130, 67, 174, 98), fill="#427851")
    return image


def view():
    image = Image.new("RGB", (240, 160), "#876648")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 9, 69, 144), fill="#fff9ed")
    draw.rectangle((148, 14, 208, 148), outline="#372619", width=4)
    for x in range(4, 69, 20):
        draw.line((x, 9, x, 144), fill="#745134", width=2)
    return image


class MediaTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.work = Path(folder.name)
        self.out = self.work / "private"
        self.out.mkdir()

    def test_fake_playlist_and_remote_names_do_not_reach_ffmpeg(self):
        fake = self.work / "movie.mp4"
        fake.write_bytes(b"#EXTM3U\n#EXTINF:5,\nhttps://example.invalid/a\nfile:///another.mp4")
        empty = self.work / "empty.png"
        empty.touch()
        with patch("subprocess.run") as run:
            for path in [fake, empty, self.work, Path("https://example.invalid/v.mp4"),
                         Path("//remote/share/a.mov"), Path("concat:movies.txt")]:
                with self.subTest(path=path):
                    with self.assertRaises(ValueError):
                        analyze_video(path, self.out)
                    with self.assertRaises(ValueError):
                        analyze_style([path], self.out)
            run.assert_not_called()
        self.assertEqual(list(self.out.iterdir()), [])

    def test_reject_empty_or_invisible_references(self):
        image = self.work / "invisible.png"
        Image.new("RGBA", (8, 8), (0, 0, 0, 0)).save(image)
        for paths in ([], [image]):
            with self.assertRaises(ValueError):
                analyze_style(paths, self.out)

    def test_reference_palette(self):
        reference = self.work / "客厅.png"
        room().save(reference)
        result = analyze_style([reference], self.out)
        json.dumps(result, allow_nan=False)
        self.assertIn("暖调", result["label"])
        colors = result["palette"]
        self.assertEqual(set(colors), {"wall", "oak", "fabric", "wood", "accent"})
        for swatch in colors.values():
            self.assertRegex(swatch, r"^#[0-9a-f]{6}$")
        self.assertEqual(colors["wall"], "#efdcc8")
        self.assertEqual(colors["oak"], "#d2ad86")
        self.assertEqual(colors["wood"], "#805538")
        self.assertEqual(colors["fabric"], "#aba498")
        self.assertEqual(colors["accent"], "#427851")

    def test_each_reference_has_equal_weight(self):
        warm, cool = self.work / "a.jpg", self.work / "b.png"
        Image.new("RGB", (1200, 600), "#c59d7a").save(warm)
        Image.new("RGB", (32, 64), "#7a9dc5").save(cool)
        result = analyze_style([warm, cool], self.out)
        self.assertIn("中性调", result["label"])
        self.assertIn("冷调", analyze_style([cool], self.out)["label"])
        self.assertEqual(result, analyze_style([cool, warm], self.out))
        self.assertEqual(result["count"], 2)
        self.assertTrue(any("冷暖差异" in item for item in result["warnings"]))
        self.assertEqual(list(self.out.iterdir()), [])

    def test_large_floor_does_not_hide_dark_wood_or_small_accents(self):
        image = room()
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 116, 239, 159), fill="#bb8d5c")
        draw.rectangle((60, 63, 186, 112), fill="#b3bca7")
        draw.rectangle((130, 67, 174, 98), fill="#4a6145")
        reference = self.work / "green.png"
        image.save(reference)
        colors = analyze_style([reference], self.out)["palette"]
        self.assertEqual(colors["wood"], "#805538")
        self.assertEqual(colors["accent"], "#4a6145")

    def make_video(self, frames, suffix=".mp4"):
        path = self.work / ("-家 100% ;" + suffix)
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-f", "rawvideo",
                        "-pixel_format", "rgb24", "-video_size", "240x160", "-framerate", "6",
                        "-i", "pipe:0", "-c:v", "mpeg4", "-q:v", "2", "-g", "3", str(path)],
                       input=b"".join(frame.tobytes() for frame in frames), check=True, timeout=20)
        return path

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg")
    def test_views_sharpness_duplicates_and_preview(self):
        left = view()
        right = left.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        blurred = left.filter(ImageFilter.GaussianBlur(3))
        movie = self.make_video([blurred] * 6 + [left] * 6 + [right] * 6 + [left] * 6)
        result = analyze_video(movie, self.out)
        json.dumps(result, allow_nan=False)
        self.assertEqual(result["duration"], 4)
        self.assertGreater(result["sampled"], len(result["frames"]))
        self.assertGreater(result["warmth"], 0.1)
        self.assertTrue(0 < result["brightness"] < 1)
        frames = result["frames"]
        self.assertEqual(len(frames), 2)
        self.assertCountEqual([f["bright_side"] for f in frames], ["画面左侧", "画面右侧"])
        self.assertTrue(1 <= frames[0]["time"] < frames[1]["time"] < 4)
        preview = self.out / "video-preview.jpg"
        self.assertEqual(list(self.out.iterdir()), [preview])
        with Image.open(preview) as sheet:
            self.assertEqual(sheet.format, "JPEG")
            self.assertGreater(sheet.width, sheet.height)
            sheet.verify()

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg")
    def test_static_cool_view_and_empty_video(self):
        dark = Image.new("RGB", (240, 160), "#28436f")
        result = analyze_video(self.make_video([dark] * 6, ".mkv"), self.out)
        self.assertLess(result["warmth"], 0)
        self.assertLess(result["brightness"], 0.3)
        self.assertEqual(len(result["frames"]), 1)
        self.assertEqual(result["frames"][0]["bright_side"], "不明显")
        self.assertTrue(result["warnings"])
        blank = self.make_video([Image.new("RGB", (240, 160))] * 3, ".avi")
        with self.assertRaises(ValueError):
            analyze_video(blank, self.out)
        broken = self.work / "broken.mov"
        broken.write_bytes(b"\0\0\0\x10ftypqt  \0\0\0\0")
        with self.assertRaises(ValueError):
            analyze_video(broken, self.out)
        self.assertEqual([p.name for p in self.out.iterdir()], ["video-preview.jpg"])


if __name__ == "__main__":
    unittest.main()
