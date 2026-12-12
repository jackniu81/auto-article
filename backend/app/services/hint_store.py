"""上次提示词的读写（单文件存储，无数据库）。"""

from app.config import LAST_HINT_FILE


def read_last_hint() -> str:
    if not LAST_HINT_FILE.exists():
        return ""
    return LAST_HINT_FILE.read_text(encoding="utf-8").strip()


def write_last_hint(hint: str) -> None:
    LAST_HINT_FILE.parent.mkdir(parents=True, exist_ok=True)
    LAST_HINT_FILE.write_text((hint or "").strip(), encoding="utf-8")
