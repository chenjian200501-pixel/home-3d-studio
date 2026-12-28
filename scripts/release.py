"""Publish a previously reviewed encrypted home preview. No default network calls."""
import argparse
import base64
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

PRIVATE = Path("private")
SITE = Path("publish")
PAYLOAD = re.compile(rb'<script id="payload" type="application/octet-stream">([A-Za-z0-9+/]+={0,2})</script>')


def digest256(data):
    return hashlib.sha256(data).hexdigest()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def config(name):
    path = PRIVATE / name
    require(not path.is_symlink() and path.is_file() and path.stat().st_nlink == 1, f"缺少普通文件 private/{name}")
    return json.loads(path.read_text("utf-8"))


def payload(page):
    entries = PAYLOAD.findall(page)
    require(len(entries) == 1, "页面缺少唯一密文块")
    binary = base64.b64decode(entries[0], validate=True)
    require(len(binary) > 28, "密文不完整")
    return digest256(binary)


def preflight():
    require(not PRIVATE.is_symlink() and not SITE.is_symlink(), "发布目录或私密目录是链接")
    path = SITE / "index.html"
    require(list(SITE.iterdir()) == [path] and not path.is_symlink() and path.is_file() and path.stat().st_nlink == 1,
            "publish/ 应当只含 index.html 普通文件")
    page = path.read_bytes()
    check = config("check.json")
    require(digest256(page) == check["publicSha256"] and payload(page) == check["payloadSha256"],
            "加密页与自检记录不符，请重新打包并验证")
    source = Path("build/index.html")
    require(source.is_file() and digest256(source.read_bytes()) == check["sourceSha256"],
            "源页面已变化，请重新打包或恢复对应的构建版本")
    return page


def target_config(name):
    info = config("deploy.json")[name]
    url = info["url"]
    if name == "github":
        repo, branch = info["repo"], info["branch"]
        require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9][A-Za-z0-9._-]*", repo)
                and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", branch), "请检查仓库名和分支名")
        owner, project = repo.split("/")
        root = f"{owner.lower()}.github.io"
        expected = "https://" + root + "/" + ("" if project.lower() == root else project + "/")
        require(url == expected, "只支持与仓库对应的默认 Pages 地址")
    else:
        require(re.fullmatch(r"https://[a-z0-9-]+\.netlify\.app/", url)
                and re.fullmatch(r"[0-9a-fA-F-]{36}", info["id"]), "请检查 Netlify 站点 ID 和默认网址")
    require(url in config("check.json")["urls"], "目标未列入原分享地址，请先核对项目归属")
    return info


def cli(argv, folder, body=None):
    exe = shutil.which(argv[0])
    require(exe, f"未找到 {argv[0]} CLI")
    env = dict(os.environ, NETLIFY_CLI_TELEMETRY_DISABLED="1", GH_PROMPT_DISABLED="1",
               GH_HOST="github.com", CI="1")
    env.pop("NETLIFY_SITE_ID", None)
    data = json.dumps(body).encode() if body is not None else b""
    result = subprocess.run([exe, *argv[1:]], cwd=folder, env=env, input=data,
                            capture_output=True, timeout=180)
    require(result.returncode == 0, f"{argv[0]} 操作未确认，请核实授权和远端状态")
    return json.loads(result.stdout)


def remote(name, info, folder):
    if name == "github":
        repo = "repos/" + info["repo"]
        pages = cli(["gh", "api", repo + "/pages"], folder)
        require(pages["html_url"] == info["url"] and pages["source"]["branch"] == info["branch"]
                and pages["source"]["path"] == "/" and pages.get("build_type") != "workflow",
                "Pages 网址、根目录或源分支不符，请改用对应的发布流程")
        tree = cli(["gh", "api", repo + "/git/trees/" + info["branch"]], folder)
        items = {f["path"]: f for f in tree["tree"]}
        require(not tree.get("truncated") and set(items) <= {"index.html", ".nojekyll"}
                and items.get("index.html", {}).get("mode") == "100644", "请使用专门托管单文件的 Pages 分支")
        return items["index.html"]["sha"]
    site = cli(["netlify", "api", "getSite", "--data", json.dumps({"site_id": info["id"]})], folder)
    require(site["id"] == info["id"] and site["ssl_url"].rstrip("/") + "/" == info["url"]
            and not (site.get("build_settings") or {}).get("repo_url"),
            "Netlify 站点不符或已关联仓库，请检查原发布方式")
    return site["published_deploy"]["id"]


def publish(name, info, page, previous, folder):
    if name == "github":
        content = base64.b64encode(page).decode("ascii")
        req = dict(content=content, message="Update encrypted home preview",
                   branch=info["branch"], sha=previous)
        result = cli(["gh", "api", "repos/" + info["repo"] + "/contents/index.html",
                      "--method", "PUT", "--input", "-"], folder, req)
        blob = git_blob(page)
        require(result["content"]["sha"] == blob, "提交记录与本地文件不符")
        return blob, result["commit"]["sha"]
    out = folder / "site"
    out.mkdir()
    (out / "index.html").write_bytes(page)
    result = cli(["netlify", "deploy", "--prod", "--no-build", "--dir=site",
                  "--site=" + info["id"], "--json"], folder)
    require(result["site_id"] == info["id"], "部署响应中的站点不符")
    return result["deploy_id"], result["deploy_id"]


def git_blob(page):
    return hashlib.sha1(b"blob %d\0" % len(page) + page, usedforsecurity=False).hexdigest()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def verify(url, page, attempts):
    opener = urllib.request.build_opener(NoRedirect)
    request = urllib.request.Request(url, headers={"Cache-Control": "no-cache", "Accept-Encoding": "identity"})
    for i in range(attempts):
        if i:
            time.sleep(5)
        try:
            with opener.open(request, timeout=10) as response:
                actual = response.read(len(page) + 262145)
                if len(actual) <= len(page) + 262144 and response.status == 200 and payload(actual) == payload(page):
                    print("匿名回读成功，" + ("文件一致" if actual == page else "密文一致，页面有差异，请检查平台注入内容"))
                    return
        except (OSError, ValueError):
            pass
    raise ValueError("回读未通过，请核对公开权限、构建状态和缓存，再运行 --verify")


def save_record(name, info, **record):
    path = PRIVATE / "releases.jsonl"
    require(not path.is_symlink() and (not path.exists() or (path.is_file() and path.stat().st_nlink == 1)), "拒绝写入链接文件")
    row = dict(at=datetime.now(timezone.utc).isoformat(), target=name, site=info["url"], **record)
    with path.open("a", encoding="utf-8") as log:
        log.write(json.dumps(row) + "\n")


def main():
    os.umask(0o077)
    p = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    p.add_argument("target", nargs="?", choices=("netlify", "github"))
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="read current host metadata")
    mode.add_argument("--publish", action="store_true", help="replace the designated production preview once")
    mode.add_argument("--verify", action="store_true", help="check the public URL anonymously")
    p.add_argument("--expect", help="reviewed GitHub index.html blob SHA or Netlify deploy ID")
    p.add_argument("--sha256", help="reviewed local encrypted file SHA-256")
    args = p.parse_args()
    page = preflight()
    digest = digest256(page)
    print("本地自检通过，SHA-256", digest)
    if not (args.check or args.publish or args.verify):
        print("仅检查了本地文件，未联网")
        return
    require(args.target, "请指定单个目标")
    name = args.target
    info = target_config(name)
    print("目标", name, info["url"])
    if args.verify:
        verify(info["url"], page, 3)
        return
    if args.publish:
        require(args.expect and digest == args.sha256, "发布需要 --expect 和对应的 --sha256")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        previous = remote(name, info, folder)
        require(previous, "无法确认上一版")
        print("远端版本", previous)
        if args.check:
            return
        require(previous == args.expect, "远端版本已经变化，已停止写入")
        if name == "github" and git_blob(page) == previous:
            print("GitHub 文件已一致，跳过提交")
            verify(info["url"], page, 3)
            return
        row = dict(previous=previous, sha256=digest, payloadSha256=payload(page))
        save_record(name, info, event="attempt", **row)
        current, revision = publish(name, info, page, previous, folder)
        row.update(current=current, revision=revision)
        save_record(name, info, event="submitted", **row)
        print("已提交，待核验", revision)
        verify(info["url"], page, 15)
        require(remote(name, info, folder) == current, "上线后远端版本再次变化，需人工核对")
        save_record(name, info, event="verified", **row)


if __name__ == "__main__":
    try:
        main()
    except ValueError as exc:
        print("停止。", exc if type(exc) is ValueError else "请检查文件编码和格式", file=sys.stderr)
        sys.exit(1)
    except (OSError, subprocess.SubprocessError, KeyError, TypeError, AttributeError) as exc:
        print("停止。请核对配置、文件和远端记录，避免重复提交。", type(exc).__name__, file=sys.stderr)
        sys.exit(1)
