"""全局配置：路径、.env 加载、LLM 实例。"""

import os
from pathlib import Path

from dotenv import load_dotenv
from langchain_openai import ChatOpenAI

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
POSTS_DIR = BASE_DIR / "posts"
CHECKPOINT_DB = DATA_DIR / "checkpoints.sqlite"
LAST_HINT_FILE = DATA_DIR / "last_hint.txt"

load_dotenv(BASE_DIR / ".env")

DEFAULT_MODEL = "Qwen/Qwen2.5-7B-Instruct"
BASE_URL = "https://api.siliconflow.cn/v1"

_model: ChatOpenAI | None = None


def get_model() -> ChatOpenAI:
    """惰性创建 LLM，缺少 API Key 时给出可读错误而不是导入即崩。"""
    global _model
    if _model is None:
        api_key = os.environ.get("SILICONFLOW_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError(
                "未配置 SILICONFLOW_API_KEY，请复制 backend/.env.example 为 backend/.env 并填写密钥。"
            )
        _model = ChatOpenAI(
            model=os.environ.get("SF_MODEL", DEFAULT_MODEL),
            api_key=api_key,
            base_url=BASE_URL,
            temperature=0.7,
            timeout=60.0,
        )
    return _model


def ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    POSTS_DIR.mkdir(parents=True, exist_ok=True)
