"""FastAPI 入口：挂载 /api 路由。"""

import logging
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler

from fastapi import FastAPI

from app.api.routes import router
from app.config import CHECKPOINT_DB, ensure_dirs


def _setup_logging() -> None:
    """控制台 + 滚动文件双输出；日志写到 backend/data/app.log。"""
    ensure_dirs()
    formatter = logging.Formatter(
        "%(asctime)s %(levelname)s %(name)s %(message)s"
    )
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    if not root.handlers:
        console = logging.StreamHandler()
        console.setFormatter(formatter)
        root.addHandler(console)
        file_handler = RotatingFileHandler(
            CHECKPOINT_DB.parent / "app.log",
            maxBytes=2_000_000,
            backupCount=3,
            encoding="utf-8",
        )
        file_handler.setFormatter(formatter)
        root.addHandler(file_handler)


_setup_logging()


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_dirs()
    yield


app = FastAPI(title="Article Pipeline", version="0.1.0", lifespan=lifespan)
app.include_router(router)
