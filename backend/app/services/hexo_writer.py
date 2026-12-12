"""Hexo 文章落盘：确定性生成 YAML front matter + 正文。"""

import re
from datetime import datetime
from pathlib import Path

import yaml

from app.config import POSTS_DIR

_SLUG_MAX_LEN = 80


def _slugify(title: str) -> str:
    slug = re.sub(r"[^\w\u4e00-\u9fff-]+", "-", (title or "").strip())
    return slug.strip("-")[:_SLUG_MAX_LEN] or datetime.now().strftime("post-%Y%m%d-%H%M%S")


def _unique_path(stem: str) -> Path:
    """同名文章不覆盖，追加 -2/-3 后缀。"""
    path = POSTS_DIR / f"{stem}.md"
    index = 2
    while path.exists():
        path = POSTS_DIR / f"{stem}-{index}.md"
        index += 1
    return path


def write_post(title: str, content: str) -> Path:
    POSTS_DIR.mkdir(parents=True, exist_ok=True)
    path = _unique_path(_slugify(title))
    front = {
        "title": title,
        "date": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "tags": [],
        "categories": [],
    }
    text = (
        "---\n"
        + yaml.dump(front, allow_unicode=True, sort_keys=False)
        + "---\n\n"
        + (content or "").strip()
        + "\n"
    )
    path.write_text(text, encoding="utf-8")
    return path
