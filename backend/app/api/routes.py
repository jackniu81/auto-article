"""HTTP 接口：会话创建、状态查询、两次人工恢复。"""

from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.agent import session
from app.services.hint_store import read_last_hint, write_last_hint

router = APIRouter(prefix="/api")


class HintRequest(BaseModel):
    hint: str = Field(min_length=1, description="创作提示词")


class SessionCreated(BaseModel):
    thread_id: str
    state: dict[str, Any]


class SelectTopicRequest(BaseModel):
    topic: str = Field(min_length=1)
    extra: str = ""


class ConfirmArticleRequest(BaseModel):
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
        return {"status": "error", "message": f"{type(exc).__name__}: {exc}"}


@router.get("/hint/last", response_model=HintResponse)
def get_last_hint() -> HintResponse:
    return HintResponse(hint=read_last_hint())


@router.post("/session", response_model=SessionCreated)
def create_session(payload: HintRequest) -> SessionCreated:
    hint = payload.hint.strip()
    if not hint:
        raise HTTPException(status_code=400, detail="提示词不能为空。")
    write_last_hint(hint)
    try:
        thread_id, state = session.start_session(hint)
    except Exception as exc:  # noqa: BLE001
        return SessionCreated(
            thread_id="",
            state={"status": "error", "message": f"{type(exc).__name__}: {exc}"},
        )
    return SessionCreated(thread_id=thread_id, state=state)


@router.get("/session/{thread_id}/state")
def get_session_state(thread_id: str) -> dict[str, Any]:
    return _guard(session.get_state, thread_id)


@router.post("/session/{thread_id}/select-topic")
def select_topic(thread_id: str, payload: SelectTopicRequest) -> dict[str, Any]:
    return _guard(session.select_topic, thread_id, payload.topic.strip(), payload.extra)


@router.post("/session/{thread_id}/confirm-article")
def confirm_article(thread_id: str, payload: ConfirmArticleRequest) -> dict[str, Any]:
    return _guard(session.confirm_article, thread_id, payload.title, payload.content)


@router.get("/health")
def health() -> dict[str, Literal["ok"]]:
    return {"status": "ok"}
