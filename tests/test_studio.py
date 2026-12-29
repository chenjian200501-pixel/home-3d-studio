"""Offline API tests. Set HOME3D_NODE_MODULES to an initialized project's
node_modules directory to include real FFmpeg and Node builds.
"""
from io import BytesIO
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from init_project import initialize
import studio


def upload(name, content=b"invalid data"):
    return BytesIO(content), name


def finished_job():
    job = studio.new_job()
    studio.write(job / "status.json", {"stage": 6})
    (job / "build").mkdir()
    for key in ("plan.json", "build/index.html", "build/model.glb", "build/points.csv"):
        (job / key).write_bytes(b"final")
    return job


class StudioTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        mask = os.umask(0o077)
        try:
            self.root = initialize(Path(temp.name) / "studio")
        finally:
            os.umask(mask)
        paths = patch.multiple(studio, BASE=self.root, TOOLS=self.root / "tools",
                               JOBS=self.root / "private/jobs")
        paths.start()
        self.addCleanup(paths.stop)
        # Exercise the real session substitution independently of UI markup.
        (studio.TOOLS / "ui/index.html").write_text("__SESSION__", encoding="utf-8")
        app = studio.application()
        app.testing = True
        self.client = app.test_client()
        self.token = self.client.get("/").get_data(as_text=True)
        self.headers = {"X-Studio": self.token, "Origin": "http://localhost"}

    def submit(self, data, stage=6):
        response = self.client.post("/jobs", data=data, headers=self.headers)
        self.assertEqual(response.status_code, 202, response.data)
        uid = response.json["id"]
        self.assertRegex(uid, r"^[0-9a-f]{24}$")
        # Generation and source cleanup finish before the worker releases the lock.
        self.assertTrue(studio.LOCK.acquire(timeout=150), "worker did not finish")
        studio.LOCK.release()
        job = studio.JOBS / uid
        self.assertFalse((job / "source").exists())
        status = self.client.get("/job/" + uid).json
        self.assertEqual(status["stage"], stage, status)
        return job, status

    def test_local_access_and_session(self):
        page = self.client.get("/")
        self.assertEqual(page.headers["Cache-Control"], "no-store")
        self.assertEqual(page.headers["Referrer-Policy"], "no-referrer")
        self.assertIn("frame-ancestors 'self'", page.headers["Content-Security-Policy"])
        self.assertEqual(self.client.get("/", base_url="http://untrusted.invalid").status_code, 400)
        remote = self.client.get("/", environ_overrides={"REMOTE_ADDR": "192.0.2.1"})
        self.assertEqual(remote.status_code, 403)
        for headers in ({}, {"X-Studio": "wrong"}, {**self.headers, "Origin": "http://localhost:1"}):
            self.assertEqual(self.client.post("/jobs", headers=headers).status_code, 403)
        with studio.LOCK:
            self.assertEqual(self.client.post("/jobs", headers=self.headers).status_code, 409)
        self.assertFalse(studio.JOBS.exists())

    def test_invalid_options(self):
        for field, value in [("page", "0"), ("width", "499"), ("height", "100001"),
                             ("ceiling", "2700.5"), ("names", "<b>"), ("names", "-1")]:
            with self.subTest(field=field, value=value):
                result = self.client.post("/jobs", data={field: value}, headers=self.headers)
                self.assertEqual(result.status_code, 400)
                self.assertTrue(result.json["error"])
                self.assertFalse(studio.LOCK.locked())
        self.assertFalse(studio.JOBS.exists())

    def test_rejected_uploads_leave_no_partial_jobs(self):
        for change in ({"floor": []}, {"reference": []}, {"video": upload("v.mp4", b"")},
                       {"video": [upload("a.mov"), upload("b.mov")]},
                       {"reference": [upload("r.jpg") for _ in range(9)]},
                       {"reference": upload("r.txt")}):
            data = dict(floor=upload("f.png"), video=upload("v.mp4"), reference=upload("r.jpg"))
            data.update(change)
            result = self.client.post("/jobs", data=data, headers=self.headers)
            self.assertEqual(result.status_code, 400)
            self.assertTrue(result.json["error"])
            self.assertFalse(studio.LOCK.locked())
            self.assertFalse(list(studio.JOBS.glob("*")))
        self.client.application.config["MAX_CONTENT_LENGTH"] = 128
        response = self.client.post("/jobs", data={"floor": upload("f.png")}, headers=self.headers)
        self.assertEqual(response.status_code, 413)
        self.assertTrue(response.json["error"])
        self.assertFalse(studio.LOCK.locked())

    def test_failed_job_is_private_and_cannot_be_refined(self):
        data = dict(floor=upload("private-drawing.PNG"), video=upload("private-tour.mp4"),
                    reference=upload("private-room.jpg"))
        with patch.object(studio, "analyze_floor", side_effect=RuntimeError("private detail")) as read:
            job, status = self.submit(data, stage=-1)
        self.assertEqual(read.call_args.args[0], job / "source/floor0.png")
        self.assertNotIn("private", str(status))
        self.assertNotIn(str(self.root), str(status))
        for uid in (job.name, "invalid", "0" * 24):
            response = self.client.post("/jobs", data={"previous": uid}, headers=self.headers)
            self.assertEqual(response.status_code, 404)
        self.assertEqual(list(studio.JOBS.iterdir()), [job])
        self.assertFalse(studio.LOCK.locked())

    def test_downloads_require_finished_job_and_allowed_file(self):
        job = studio.new_job()
        if os.name == "posix":
            for folder in (self.root / "private", studio.JOBS, job):
                self.assertEqual(folder.stat().st_mode & 0o077, 0)
        base = "/job/" + job.name + "/"
        studio.write(job / "plan.json", {})
        self.assertEqual(self.client.get(base + "plan.json").status_code, 404)
        studio.write(job / "status.json", {"stage": 6})
        for name in ("status.json", "error.log", "build.log", "source.mp4"):
            (job / name).touch()
            self.assertEqual(self.client.get(base + name).status_code, 404)
        with self.client.get(base + "plan.json?save=1") as response:
            self.assertEqual(response.status_code, 200)
            self.assertIn("attachment", response.headers["Content-Disposition"])
        if os.name == "posix":
            (job / "report.json").symlink_to(job / "status.json")
            self.assertEqual(self.client.get(base + "report.json").status_code, 404)

    def test_export_uses_only_project_files_and_final_outputs(self):
        job = finished_job()
        for key in ("report.json", "floor-preview.jpg", "video-preview.jpg", "build/log.txt"):
            (job / key).write_bytes(b"private")
        studio.export(job)
        with ZipFile(job / "project.zip") as archive:
            expected = """private/ build.mjs geometry.mjs viewer.mjs check.mjs template.html
                          package.json package-lock.json .gitignore tools/share.mjs tools/release.py
                          tools/smoke.mjs tools/evidence.py plan.json build/index.html
                          build/model.glb build/points.csv""".split()
            self.assertCountEqual(archive.namelist(), ["home/" + name for name in expected])
            self.assertEqual(archive.read("home/plan.json"), b"final")

    @unittest.skipUnless(os.name == "posix", "requires symlink support")
    def test_linked_files_and_parent_directories_are_never_exported(self):
        job = finished_job()
        studio.export(job)
        original = (job / "project.zip").read_bytes()
        for path in (self.root / "template.html", studio.TOOLS, job / "build", job / "plan.json",
                     job / "project.zip", job, studio.JOBS, self.root / "private"):
            with self.subTest(path=path.name):
                moved = path.rename(path.with_name("moved"))
                path.symlink_to(moved, target_is_directory=moved.is_dir())
                try:
                    with self.assertRaises(ValueError):
                        studio.export(job)
                    self.assertEqual((job / "project.zip").read_bytes(), original)
                    if path == job / "build" or path == job or path in job.parents:
                        self.assertEqual(self.client.get(f"/job/{job.name}/index.html").status_code, 404)
                    if path in job.parents:
                        self.assertEqual(self.client.get(f"/job/{job.name}").status_code, 404)
                        with self.assertRaises(ValueError):
                            studio.new_job()
                finally:
                    path.unlink()
                    moved.rename(path)

    @unittest.skipUnless(os.name == "posix", "requires symlink support")
    def test_refinement_rejects_a_linked_preview(self):
        previous = finished_job()
        floor = dict(width=8000, height=5000, rooms=[], walls=[])
        studio.write(previous / "report.json", dict(floor=floor, video={}, style={}))
        (previous / "floor-preview.jpg").touch()
        (previous / "video-preview.jpg").symlink_to(previous / "floor-preview.jpg")
        job, _ = self.submit(dict(previous=previous.name, width=8100, height=5000), stage=-1)
        self.assertFalse(list(job.glob("*-preview.jpg")))

    def use_dependencies(self, folder):
        if not os.environ.get("HOME3D_NODE_MODULES"):
            self.skipTest("set HOME3D_NODE_MODULES for offline builds")
        modules = Path(os.environ["HOME3D_NODE_MODULES"]).expanduser().resolve(strict=True)
        if os.name == "nt":
            shutil.copytree(modules, folder / "node_modules")
        else:
            (folder / "node_modules").symlink_to(modules, target_is_directory=True)

    def test_cli_uses_copied_tools_and_preserves_inputs(self):
        self.use_dependencies(self.root)
        examples = studio.TOOLS / "examples"
        files = [examples / name for name in ("floor.png", "tour.mp4", "warm.jpg")]
        original = [file.read_bytes() for file in files]
        command = [sys.executable, "-B", "tools/studio.py", "build", "--floor", files[0],
                   "--video", files[1], "--reference", files[2], "--width", "8600", "--height", "5600"]
        result = subprocess.run(command, cwd=self.root, timeout=150, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        model = Path(result.stdout.strip())
        self.assertTrue(model.is_file())
        self.assertEqual(model.parents[2].resolve(), studio.JOBS.resolve())
        self.assertFalse((model.parents[1] / "source").exists())
        self.assertEqual([file.read_bytes() for file in files], original)

    def test_sample_upload_refine_and_rebuild_export(self):
        self.use_dependencies(self.root)
        _, status = self.submit({"sample": "yes"})
        info = status["result"]
        self.assertEqual(len(info["floor"]["rooms"]), 3)
        self.assertEqual(len(info["floor"]["walls"]), 9)
        self.assertGreater(len(info["video"]["frames"]), 1)
        self.assertEqual(info["style"]["count"], 1)
        self.assertTrue(all(value > 0 for value in info["counts"].values()))

        examples = studio.TOOLS / "examples"
        originals = [(examples / name).read_bytes() for name in ("floor.png", "tour.mp4", "warm.jpg")]
        cool = BytesIO()
        Image.new("RGB", (96, 96), "#6080a0").save(cool, format="PNG")
        originals.append(cool.getvalue())
        job, status = self.submit(dict(floor=upload("unique-source.PNG", originals[0]),
                                       video=upload("unique-source.mp4", originals[1]),
                                       reference=[upload("unique-source.jpg", originals[2]),
                                                  upload("unique-source.png", originals[3])],
                                       width=8600, height=5600))
        report = status["result"]
        self.assertEqual(report["style"]["count"], 2)
        self.assertNotEqual(report["style"]["palette"], info["style"]["palette"])
        self.assertEqual(report["floor"]["scale"], "manual")
        self.assertEqual(report["video"], info["video"])
        self.assertNotIn("unique-source", str(status))
        old = (job / "plan.json").read_bytes()
        revised, status = self.submit(dict(previous=job.name, width=9460, height=6160,
                                           ceiling=2840, names="客厅，书房、主卧"))
        self.assertEqual((job / "plan.json").read_bytes(), old)
        result = status["result"]
        self.assertEqual(result["names"], ["客厅", "书房", "主卧"])
        self.assertEqual(result["style"], report["style"])
        self.assertEqual(result["video"], report["video"])
        self.assertEqual(result["floor"]["rooms"], [[round(v * 1.1) for v in bounds]
                                                     for bounds in report["floor"]["rooms"]])
        for name in ("floor-preview.jpg", "video-preview.jpg"):
            self.assertEqual((job / name).read_bytes(), (revised / name).read_bytes())
            originals.append((job / name).read_bytes())

        private = [*originals, b"unique-source", self.token.encode(), bytes(self.root)]
        for version in (job, revised):
            with ZipFile(version / "project.zip") as archive:
                for item in archive.namelist():
                    payload = archive.read(item)
                    self.assertFalse(any(text in payload for text in private), item)
        with self.client.get(f"/job/{revised.name}/project.zip?save=1") as response:
            self.assertEqual(response.status_code, 200)
            with ZipFile(BytesIO(response.data)) as archive:
                plan = json.loads(archive.read("home/plan.json"))
                self.assertEqual([r["name"] for r in plan["rooms"]], result["names"])
                self.assertEqual([r["bounds"] for r in plan["rooms"]], result["floor"]["rooms"])
                self.assertEqual({p["size"][2] for p in plan["parts"] if p["mat"] == "wall"}, {2840})
                for key, value in result["style"]["palette"].items():
                    self.assertEqual(plan["palette"][key], value)
                glb = archive.read("home/build/model.glb")
                self.assertEqual(struct.unpack_from("<4sII", glb), (b"glTF", 2, len(glb)))
                self.assertIn("书房", archive.read("home/build/points.csv").decode("utf-8-sig"))
                archive.extractall(self.root / "unpacked")
        exported = self.root / "unpacked/home"
        self.use_dependencies(exported)
        (exported / "build/index.html").unlink()
        subprocess.run(["node", "build.mjs"], cwd=exported, check=True, timeout=120, capture_output=True)
        self.assertEqual((exported / "build/index.html").read_bytes(), (revised / "build/index.html").read_bytes())


if __name__ == "__main__":
    unittest.main()
