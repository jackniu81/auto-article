"""Wechatsync 发布：通过 @wechatsync/cli 把已保存的 .md 同步到多平台。

CLI 通过 WebSocket(9527) 连接本机 Chrome 扩展执行实际平台调用，
`--json` 模式下 stdout 是单个 JSON 结果对象。
"""

import json
import os
import re
import shutil
import subprocess
from pathlib import Path

from app.config import POSTS_DIR

CLI_NAME = "wechatsync"
CONNECT_TIMEOUT_MS = 30_000
RUN_TIMEOUT_S = 300
_PLATFORM_RE = re.compile(r"^[a-z0-9_-]+$")


class PublishUnavailable(Exception):
    """未安装 wechatsync CLI 或扩展未连接。"""


def cli_path() -> str | None:
    return shutil.which(CLI_NAME) or shutil.which(f"{CLI_NAME}.cmd")


def default_platforms() -> list[str]:
    raw = os.environ.get("WECHATSYNC_PLATFORMS", "")
    return [p.strip() for p in raw.split(",") if p.strip()]


def _build_cmd(exe: str, args: list[str]) -> list[str]:
    if exe.lower().endswith((".cmd", ".bat")):
        return ["cmd", "/c", exe, *args]
    return [exe, *args]


def _run(args: list[str], timeout: int) -> dict:
    exe = cli_path()
    if not exe:
        raise PublishUnavailable(
            "未找到 wechatsync CLI，请先执行 npm install -g @wechatsync/cli"
        )
    proc = subprocess.run(
        _build_cmd(exe, args),
        capture_output=True,
        text=True,
        timeout=timeout,
        encoding="utf-8",
        errors="replace",
    )
    out = (proc.stdout or "").strip()
    # --json 模式下 stdout 应是纯 JSON；容错取第一个 { 到末尾
    start = out.find("{")
    if start < 0:
        raise PublishUnavailable(
            f"wechatsync 无有效输出（exit={proc.returncode}）：{(proc.stderr or out)[:300]}"
        )
    try:
        return json.loads(out[start:])
    except json.JSONDecodeError as exc:
        raise PublishUnavailable(f"wechatsync 输出解析失败：{exc}") from exc


def _check_platforms(platforms: list[str]) -> list[str]:
    cleaned = [p.strip().lower() for p in platforms if p.strip()]
    bad = [p for p in cleaned if not _PLATFORM_RE.match(p)]
    if bad:
        raise ValueError(f"非法平台 ID：{', '.join(bad)}")
    return cleaned


def list_platforms() -> dict:
    """wechatsync platforms --auth --json，返回 {total, platforms:[...]}。"""
    return _run(["platforms", "--auth", "--json"], timeout=60)


def sync_file(file_path: str | Path, platforms: list[str] | None = None) -> dict:
    """同步单个文章文件到指定平台，返回 CLI 的 JSON 结果。

    platforms 为空时用 WECHATSYNC_PLATFORMS，仍为空则交给 CLI 默认值。
    """
    path = Path(file_path).resolve()
    if POSTS_DIR.resolve() not in path.parents and path.parent != POSTS_DIR.resolve():
        raise ValueError("只能发布 posts 目录下的文章文件。")
    if not path.is_file():
        raise FileNotFoundError(f"文章文件不存在：{path}")

    targets = _check_platforms(platforms) if platforms else default_platforms()
    args = [
        "sync",
        str(path),
        "--json",
        "--timeout",
        str(int(os.environ.get("WECHATSYNC_CONNECT_TIMEOUT_MS", CONNECT_TIMEOUT_MS))),
    ]
    if targets:
        args += ["-p", ",".join(targets)]
    return _run(args, timeout=int(os.environ.get("WECHATSYNC_RUN_TIMEOUT", RUN_TIMEOUT_S)))
