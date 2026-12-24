"""会话编排：启动 / 恢复中断 / 把运行结果解析成前端要的 SessionState。

中间层只做三件事：
1. 持有 thread_id -> SqliteSaver 里的对话状态；
2. 把人工的决定包成 HITL 的 respond decision 交回图里；
3. 把图的结果翻译成 SessionState。
"""

import json
import logging
import sqlite3
import time
import uuid
from typing import Any

from langchain_core.messages import ToolMessage
from langgraph.types import Command

from app.agent.factory import get_agent
from app.agent.prompts import apply_template
from app.config import CHECKPOINT_DB

RECURSION_LIMIT = 80
TOPIC_TOOL = "present_topics"
ARTICLE_TOOL = "confirm_article"
SAVE_TOOL = "save_hexo_post"

# Agent 调用失败时的重试策略：最多 2 次尝试，间隔 2 秒
INVOKE_MAX_ATTEMPTS = 2
INVOKE_RETRY_DELAY = 2.0

logger = logging.getLogger("article_pipeline.session")


class SessionNotFound(Exception):
    """thread_id 没有对应的对话状态。"""


class StepMismatch(Exception):
    """当前挂起的卡点和请求的动作不匹配。"""


def new_thread_id() -> str:
    return uuid.uuid4().hex


def _config(thread_id: str) -> dict[str, Any]:
    return {
        "configurable": {"thread_id": thread_id},
        "recursion_limit": RECURSION_LIMIT,
    }


def _last_usage(result: dict[str, Any]) -> dict[str, int] | None:
    """取本次 invoke 里最后一次模型调用的 token 用量。"""
    for message in reversed(result.get("messages") or []):
        usage = getattr(message, "usage_metadata", None)
        if usage:
            return {
                "input": int(usage.get("input_tokens") or 0),
                "output": int(usage.get("output_tokens") or 0),
                "total": int(usage.get("total_tokens") or 0),
            }
    return None


def _run(thread_id: str, payload: Any) -> dict[str, Any]:
    """调用 Agent 图：失败重试一次，记录耗时与 token 用量。"""
    last_exc: Exception | None = None
    for attempt in range(1, INVOKE_MAX_ATTEMPTS + 1):
        started = time.monotonic()
        try:
            result = get_agent().invoke(payload, config=_config(thread_id))
        except Exception as exc:  # noqa: BLE001 - 统一走重试/上抛
            last_exc = exc
            elapsed = time.monotonic() - started
            logger.warning(
                "agent invoke failed thread=%s attempt=%s/%s elapsed=%.1fs error=%s: %s",
                thread_id[:8], attempt, INVOKE_MAX_ATTEMPTS, elapsed,
                type(exc).__name__, exc,
            )
            if attempt < INVOKE_MAX_ATTEMPTS:
                time.sleep(INVOKE_RETRY_DELAY)
            continue
        elapsed = time.monotonic() - started
        usage = _last_usage(result)
        if usage:
            logger.info(
                "agent invoke ok thread=%s attempt=%s elapsed=%.1fs tokens=%s",
                thread_id[:8], attempt, elapsed, usage,
            )
        else:
            logger.info(
                "agent invoke ok thread=%s attempt=%s elapsed=%.1fs",
                thread_id[:8], attempt, elapsed,
            )
        return result
    raise last_exc  # type: ignore[misc]


def _as_topics(raw: Any) -> list[str]:
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            raw = [line for line in raw.splitlines()]
    if not isinstance(raw, (list, tuple)):
        return []
    return [str(item).strip() for item in raw if str(item).strip()]


def _pending_interrupt(thread_id: str) -> dict[str, Any] | None:
    """读取 checkpoint 里挂起的中断载荷（HITLRequest）。"""
    state = get_agent().get_state(_config(thread_id))
    for task in state.tasks or ():
        for intr in getattr(task, "interrupts", ()) or ():
            value = getattr(intr, "value", None)
            if isinstance(value, dict) and "action_requests" in value:
                return value
    return None


def _ensure_exists(thread_id: str) -> None:
    """thread_id 不存在时抛 SessionNotFound，让 HTTP 层返回 404。"""
    state = get_agent().get_state(_config(thread_id))
    if not state.values or not state.values.get("messages"):
        raise SessionNotFound(thread_id)


def _action_requests(interrupt_value: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not interrupt_value:
        return []
    return list(interrupt_value.get("action_requests") or [])


def _respond(actions: list[dict[str, Any]], payload: dict[str, Any]) -> Command:
    """每个挂起的 gated 调用都要一条 decision，用 respond 把人工结果喂回模型。"""
    message = json.dumps(payload, ensure_ascii=False)
    decisions = [{"type": "respond", "message": message} for _ in actions] or [
        {"type": "respond", "message": message}
    ]
    return Command(resume={"decisions": decisions})


def _first_topic(thread_id: str) -> str:
    """标题兜底：取第一次 present_topics 的第 1 个选题。"""
    state = get_agent().get_state(_config(thread_id))
    for message in state.values.get("messages", []):
        for call in getattr(message, "tool_calls", ()) or ():
            if call.get("name") == TOPIC_TOOL:
                topics = _as_topics((call.get("args") or {}).get("topics"))
                if topics:
                    return topics[0]
    return ""


def _saved_path(thread_id: str, result: dict[str, Any]) -> str:
    """save_hexo_post 的 ToolMessage 内容就是落盘路径。"""
    messages = list(result.get("messages") or [])
    for message in reversed(messages):
        if isinstance(message, ToolMessage) and message.name == SAVE_TOOL:
            content = message.content
            if isinstance(content, list):
                content = " ".join(str(part) for part in content)
            return str(content).strip()
    state = get_agent().get_state(_config(thread_id))
    for message in reversed(state.values.get("messages", [])):
        if isinstance(message, ToolMessage) and message.name == SAVE_TOOL:
            return str(message.content).strip()
    return ""


def to_state(thread_id: str, result: dict[str, Any]) -> dict[str, Any]:
    """把一次 invoke 的结果翻译成 SessionState（dict 形式，直接返回给前端）。"""
    for action in _action_requests(_pending_interrupt(thread_id)):
        name = action.get("name")
        args = action.get("args") or {}
        if name == TOPIC_TOOL:
            return {
                "status": "interrupted",
                "step": "topics",
                "data": {"topics": _as_topics(args.get("topics"))},
            }
        if name == ARTICLE_TOOL:
            return {
                "status": "interrupted",
                "step": "article",
                "data": {
                    "title": str(args.get("title") or ""),
                    "content": str(args.get("content") or ""),
                },
            }

    path = _saved_path(thread_id, result)
    if path:
        return {"status": "completed", "data": {"file_path": path}}
    return {
        "status": "error",
        "message": "Agent 既没有挂起卡点，也没有保存文件，请重试。",
    }


def _log_step(step: str, thread_id: str, started: float, state: dict[str, Any]) -> None:
    detail = state.get("step") or state.get("status")
    logger.info(
        "step=%s thread=%s -> %s elapsed=%.1fs",
        step, thread_id[:8], detail, time.monotonic() - started,
    )


def start_session(hint: str, template: str = "") -> tuple[str, dict[str, Any]]:
    thread_id = new_thread_id()
    started = time.monotonic()
    effective = apply_template(hint, template)
    result = _run(thread_id, {"messages": [{"role": "user", "content": effective}]})
    state = to_state(thread_id, result)
    _log_step("start_session", thread_id, started, state)
    return thread_id, state


def select_topic(thread_id: str, topic: str, extra: str = "") -> dict[str, Any]:
    _ensure_exists(thread_id)
    actions = _action_requests(_pending_interrupt(thread_id))
    if not actions:
        raise StepMismatch("当前会话没有等待选题的中断。")
    if not any(a.get("name") == TOPIC_TOOL for a in actions):
        raise StepMismatch("当前会话等待的不是选题，请刷新状态。")
    started = time.monotonic()
    result = _run(
        thread_id,
        _respond(actions, {"selected_topic": topic, "extra_notes": (extra or "").strip()}),
    )
    state = to_state(thread_id, result)
    _log_step("select_topic", thread_id, started, state)
    return state


def regenerate_topics(thread_id: str, feedback: str = "") -> dict[str, Any]:
    """用户对选题不满意：让 Agent 重新生成一批选题（会再次中断在 topics）。"""
    _ensure_exists(thread_id)
    actions = _action_requests(_pending_interrupt(thread_id))
    if not actions:
        raise StepMismatch("当前会话没有等待选题的中断。")
    if not any(a.get("name") == TOPIC_TOOL for a in actions):
        raise StepMismatch("当前会话等待的不是选题，请刷新状态。")
    started = time.monotonic()
    result = _run(
        thread_id,
        _respond(
            actions,
            {"action": "regenerate_topics", "feedback": (feedback or "").strip()},
        ),
    )
    state = to_state(thread_id, result)
    _log_step("regenerate_topics", thread_id, started, state)
    return state


def confirm_article(thread_id: str, title: str, content: str) -> dict[str, Any]:
    _ensure_exists(thread_id)
    actions = _action_requests(_pending_interrupt(thread_id))
    if not actions:
        raise StepMismatch("当前会话没有等待确认初稿的中断。")
    if not any(a.get("name") == ARTICLE_TOOL for a in actions):
        raise StepMismatch("当前会话等待的不是初稿确认，请刷新状态。")

    final_title = (title or "").strip() or _first_topic(thread_id) or "未命名文章"
    started = time.monotonic()
    result = _run(
        thread_id,
        _respond(
            actions,
            {"title": final_title, "content": (content or "").strip()},
        ),
    )
    state = to_state(thread_id, result)
    _log_step("confirm_article", thread_id, started, state)
    return state


def get_state(thread_id: str) -> dict[str, Any]:
    _ensure_exists(thread_id)
    return to_state(thread_id, {})


def _all_thread_ids() -> list[str]:
    """从 checkpoints 库枚举所有 thread_id；库不存在或表缺失时返回空。"""
    if not CHECKPOINT_DB.exists():
        return []
    try:
        conn = sqlite3.connect(
            f"file:{CHECKPOINT_DB}?mode=ro", uri=True, timeout=5.0
        )
        try:
            rows = conn.execute(
                "SELECT DISTINCT thread_id FROM checkpoints"
            ).fetchall()
        finally:
            conn.close()
    except sqlite3.Error:
        return []
    return [str(row[0]) for row in rows]


def _first_hint(messages: list[Any]) -> str:
    """取第一条用户消息作为会话摘要，超长截断。"""
    for message in messages:
        role = getattr(message, "type", None) or (
            message.get("role") if isinstance(message, dict) else None
        )
        if role in ("human", "user"):
            content = getattr(message, "content", None)
            if content is None and isinstance(message, dict):
                content = message.get("content")
            text = str(content).strip()
            return text[:80] + ("…" if len(text) > 80 else "")
    return ""


def list_sessions() -> list[dict[str, Any]]:
    """列出所有已持久化会话及其当前状态，按最近活动倒序。"""
    sessions: list[dict[str, Any]] = []
    for thread_id in _all_thread_ids():
        try:
            snap = get_agent().get_state(_config(thread_id))
        except Exception:  # noqa: BLE001 - 单个会话状态损坏不影响列表
            continue
        values = snap.values or {}
        if not values.get("messages"):
            continue
        sessions.append(
            {
                "thread_id": thread_id,
                "hint": _first_hint(values["messages"]),
                "updated": str(getattr(snap, "created_at", "") or ""),
                "state": to_state(thread_id, {}),
            }
        )
    sessions.sort(key=lambda s: s["updated"], reverse=True)
    return sessions
