"""FastAPI 入口：挂载 /api 路由。"""

from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.routes import router
from app.config import ensure_dirs


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_dirs()
    yield


app = FastAPI(title="Article Pipeline", version="0.1.0", lifespan=lifespan)
app.include_router(router)
