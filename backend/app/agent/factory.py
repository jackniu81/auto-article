"""构建 Deep Agent：4 个工具 + 2 个人工中断 + SqliteSaver 持久化。"""

import sqlite3

from deepagents import create_deep_agent
from langgraph.checkpoint.sqlite import SqliteSaver

from app.agent.prompts import SYSTEM_PROMPT
from app.agent.tools import (
    confirm_article,
    present_topics,
    save_hexo_post,
    tavily_search,
)
from app.config import CHECKPOINT_DB, ensure_dirs, get_model

# 两个卡点工具：调用即中断，等待人工决定后由 Command(resume=...) 恢复
INTERRUPT_ON = {
    "present_topics": True,
    "confirm_article": True,
}

_saver: SqliteSaver | None = None
_agent = None


def get_checkpointer() -> SqliteSaver:
    """SqliteSaver.from_conn_string 是上下文管理器，这里复用一条长连接。"""
    global _saver
    if _saver is None:
        ensure_dirs()
        conn = sqlite3.connect(str(CHECKPOINT_DB), check_same_thread=False, timeout=30.0)
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA busy_timeout=30000;")
        _saver = SqliteSaver(conn)
    return _saver


def build_agent(model=None):
    """model 参数只给离线验证脚本注入假模型用，正常调用走 get_model()。"""
    return create_deep_agent(
        model=model if model is not None else get_model(),
        tools=[
            tavily_search,
            present_topics,
            confirm_article,
            save_hexo_post,
        ],
        system_prompt=SYSTEM_PROMPT,
        interrupt_on=INTERRUPT_ON,
        checkpointer=get_checkpointer(),
    )


def get_agent():
    global _agent
    if _agent is None:
        _agent = build_agent()
    return _agent
