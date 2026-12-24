"""历史文章读取：列出 posts/ 下的 .md 并解析 front matter。"""

import re
from pathlib import Path

import yaml

from app.config import POSTS_DIR

_FRONT_MATTER_RE = re.compile(r"\A---\s*\n(.*?)\n---\s*\n?(.*)\Z", re.DOTALL)


def _read_front_matter(path: Path) -> tuple[dict, str]:
    text = path.read_text(encoding="utf-8")
    match = _FRONT_MATTER_RE.match(text)
    if not match:
        return {}, text
    try:
        meta = yaml.safe_load(match.group(1)) or {}
    except yaml.YAMLError:
        meta = {}
    if not isinstance(meta, dict):
        meta = {}
    return meta, match.group(2)


def list_posts() -> list[dict]:
    """按修改时间倒序返回文章摘要。"""
    posts = []
    for path in POSTS_DIR.glob("*.md"):
        try:
            meta, _ = _read_front_matter(path)
        except OSError:
            continue
        stat = path.stat()
        posts.append(
            {
                "file": path.name,
                "title": str(meta.get("title") or path.stem),
                "date": str(meta.get("date") or ""),
                "tags": meta.get("tags") or [],
                "categories": meta.get("categories") or [],
                "modified": stat.st_mtime,
            }
        )
    posts.sort(key=lambda p: p["modified"], reverse=True)
    return posts


def read_post(filename: str) -> dict:
    """读取单篇文章正文（不含 front matter）。文件名做路径穿越校验。"""
    name = Path(filename).name
    if name != filename or not name.endswith(".md"):
        raise ValueError("非法的文章文件名。")
    path = POSTS_DIR / name
    if not path.is_file():
        raise FileNotFoundError(f"文章不存在：{name}")
    meta, body = _read_front_matter(path)
    return {
        "file": name,
        "title": str(meta.get("title") or path.stem),
        "date": str(meta.get("date") or ""),
        "tags": meta.get("tags") or [],
        "categories": meta.get("categories") or [],
        "content": body.strip(),
    }
