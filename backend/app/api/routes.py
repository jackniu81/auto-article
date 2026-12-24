"""HTTP 接口：会话创建、状态查询、两次人工恢复。"""

import logging
import subprocess
from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.agent import session
from app.agent.prompts import ARTICLE_TEMPLATES
from app.services import post_store, wechatsync
from app.services.hint_store import read_last_hint, write_last_hint

router = APIRouter(prefix="/api")

logger = logging.getLogger("article_pipeline.api")


class HintRequest(BaseModel):
    hint: str = Field(min_length=1, description="创作提示词")
    template: str = Field(default="", description="写作模板 id")


class SessionCreated(BaseModel):
    thread_id: str
    state: dict[str, Any]


class SelectTopicRequest(BaseModel):
    topic: str = Field(min_length=1)
    extra: str = ""


class RegenerateTopicsRequest(BaseModel):
    feedback: str = ""


class ConfirmArticleRequest(BaseModel):
    title: str = ""
    content: str = ""


class PublishRequest(BaseModel):
    platforms: list[str] = Field(default_factory=list)


class UpdatePostRequest(BaseModel):
    title: str = ""
    content: str = ""


class HintResponse(BaseModel):
    hint: str


def _guard(fn, *args, **kwargs) -> dict[str, Any]:
    """把 Agent 异常收敛成 {status: "error"}，前端不会白屏。"""
    try:
        return fn(*args, **kwargs)
    except session.SessionNotFound:
        raise HTTPException(status_code=404, detail="会话不存在或已过期，请重新开始。") from None
    except session.StepMismatch as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    except Exception as exc:  # noqa: BLE001 - 任何 Agent/网络异常都转成可读文案
        logger.warning("request failed: %s: %s", type(exc).__name__, exc)
        return {"status": "error", "message": f"{type(exc).__name__}: {exc}"}


@router.get("/hint/last", response_model=HintResponse)
def get_last_hint() -> HintResponse:
    return HintResponse(hint=read_last_hint())


@router.get("/templates")
def list_templates() -> dict[str, Any]:
    return {
        "templates": [
            {"id": tid, "name": tpl["name"]}
            for tid, tpl in ARTICLE_TEMPLATES.items()
        ]
    }


@router.post("/session", response_model=SessionCreated)
def create_session(payload: HintRequest) -> SessionCreated:
    hint = payload.hint.strip()
    if not hint:
        raise HTTPException(status_code=400, detail="提示词不能为空。")
    template = payload.template.strip()
    if template and template not in ARTICLE_TEMPLATES:
        raise HTTPException(status_code=400, detail="未知的写作模板。")
    write_last_hint(hint)
    try:
        thread_id, state = session.start_session(hint, template)
    except Exception as exc:  # noqa: BLE001
        return SessionCreated(
            thread_id="",
            state={"status": "error", "message": f"{type(exc).__name__}: {exc}"},
        )
    return SessionCreated(thread_id=thread_id, state=state)


@router.get("/sessions")
def list_sessions() -> dict[str, Any]:
    """列出 checkpoints 里持久化的全部会话，供前端恢复。"""
    try:
        return {"sessions": session.list_sessions()}
    except Exception as exc:  # noqa: BLE001
        return {"sessions": [], "message": f"{type(exc).__name__}: {exc}"}


@router.get("/session/{thread_id}/state")
def get_session_state(thread_id: str) -> dict[str, Any]:
    return _guard(session.get_state, thread_id)


@router.post("/session/{thread_id}/select-topic")
def select_topic(thread_id: str, payload: SelectTopicRequest) -> dict[str, Any]:
    return _guard(session.select_topic, thread_id, payload.topic.strip(), payload.extra)


@router.post("/session/{thread_id}/regenerate-topics")
def regenerate_topics(thread_id: str, payload: RegenerateTopicsRequest) -> dict[str, Any]:
    return _guard(session.regenerate_topics, thread_id, payload.feedback)


@router.post("/session/{thread_id}/confirm-article")
def confirm_article(thread_id: str, payload: ConfirmArticleRequest) -> dict[str, Any]:
    return _guard(session.confirm_article, thread_id, payload.title, payload.content)


@router.get("/posts")
def list_posts() -> dict[str, Any]:
    return {"posts": post_store.list_posts()}


@router.get("/posts/{filename}")
def get_post(filename: str) -> dict[str, Any]:
    try:
        return post_store.read_post(filename)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from None


@router.put("/posts/{filename}")
def update_post(filename: str, payload: UpdatePostRequest) -> dict[str, Any]:
    try:
        return post_store.update_post(filename, payload.title.strip(), payload.content)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from None


@router.delete("/posts/{filename}", status_code=204)
def delete_post(filename: str) -> None:
    try:
        post_store.delete_post(filename)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from None


@router.get("/publish/platforms")
def publish_platforms() -> dict[str, Any]:
    """列出 Wechatsync 支持的平台及登录状态；CLI 未安装时返回 error。"""
    try:
        return wechatsync.list_platforms()
    except wechatsync.PublishUnavailable as exc:
        return {"status": "error", "message": str(exc)}
    except Exception as exc:  # noqa: BLE001
        return {"status": "error", "message": f"{type(exc).__name__}: {exc}"}


@router.post("/session/{thread_id}/publish")
def publish_session(thread_id: str, payload: PublishRequest) -> dict[str, Any]:
    """把该会话已保存的文章同步到 Wechatsync 平台（草稿）。"""
    state = _guard(session.get_state, thread_id)
    if state.get("status") != "completed":
        return {
            "status": "error",
            "message": "会话尚未完成保存，无法发布。",
        }
    file_path = state.get("data", {}).get("file_path", "")
    try:
        result = wechatsync.sync_file(file_path, platforms=payload.platforms or None)
    except (wechatsync.PublishUnavailable, FileNotFoundError, ValueError) as exc:
        return {"status": "error", "message": str(exc)}
    except subprocess.TimeoutExpired:
        return {"status": "error", "message": "wechatsync 同步超时，请检查 Chrome 扩展连接。"}
    except Exception as exc:  # noqa: BLE001
        return {"status": "error", "message": f"{type(exc).__name__}: {exc}"}
    return {"status": "ok", "result": result}


@router.get("/health")
def health() -> dict[str, Literal["ok"]]:
    return {"status": "ok"}
