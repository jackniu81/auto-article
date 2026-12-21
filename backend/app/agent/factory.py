"""构建 Deep Agent：4 个工具 + 2 个人工中断 + SqliteSaver 持久化。"""

import sqlite3
from datetime import datetime

from deepagents import create_deep_agent
from langchain.agents.middleware import AgentMiddleware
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

DATE_PLACEHOLDER = "{date}"


class CurrentDateMiddleware(AgentMiddleware):
    """每次模型调用前把 System Prompt 里的 {date} 换成当天日期。

    system_prompt 在建图时就固定了，长驻进程里不能用 import 时求值的
    f-string，否则日期会停留在进程启动那天。
    """

    def _with_date(self, request):
        message = request.system_message
        if message is None or DATE_PLACEHOLDER not in message.text:
            return request
        content = message.text.replace(
            DATE_PLACEHOLDER, datetime.now().strftime("%Y-%m-%d")
        )
        return request.override(
            system_message=message.model_copy(update={"content": content})
        )

    def wrap_model_call(self, request, handler):
        return handler(self._with_date(request))

    async def awrap_model_call(self, request, handler):
        return await handler(self._with_date(request))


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
        middleware=[CurrentDateMiddleware()],
        interrupt_on=INTERRUPT_ON,
        checkpointer=get_checkpointer(),
    )


def get_agent():
    global _agent
    if _agent is None:
        _agent = build_agent()
    return _agent
