"""Agent 可用的全部工具：搜索 + 2 个人工卡点 + 1 个确定性落盘。不做任何发布。"""

import json
import logging
import os

from langchain_core.tools import tool
from langchain_tavily import TavilySearch

from app.services.hexo_writer import write_post

_tavily: TavilySearch | None = None

logger = logging.getLogger("article_pipeline.tools")


def _get_tavily() -> TavilySearch:
    global _tavily
    if _tavily is None:
        if not os.environ.get("TAVILY_API_KEY", "").strip():
            raise RuntimeError(
                "未配置 TAVILY_API_KEY，请复制 backend/.env.example 为 backend/.env 并填写密钥。"
            )
        _tavily = TavilySearch(max_results=5, topic="general")
    return _tavily


@tool
def tavily_search(query: str) -> str:
    """联网搜索，返回与 query 相关的最新资料（JSON 字符串）。"""
    try:
        # TavilySearch 并没有直接的 timeout 参数，但我们可以通过 .with_config 或设置环境变量控制。
        # 这里的 _get_tavily() 已经初始化了实例。
        result = _get_tavily().invoke({"query": query})
        return json.dumps(result, ensure_ascii=False)[:4000]
    except Exception as e:
        logger.warning("tavily_search failed: %s: %s", type(e).__name__, e)
        return json.dumps({
            "error": "搜索暂时不可用，请根据已知知识库回答。",
            "details": str(e)
        }, ensure_ascii=False)


@tool
def present_topics(topics: list[str]) -> str:
    """展示 10 个备选选题给人选择。调用会触发人工中断。"""
    return "TOPICS_PRESENTED"


@tool
def confirm_article(title: str, content: str) -> str:
    """展示文章初稿给人编辑确认。调用会触发人工中断。"""
    return "ARTICLE_CONFIRMED"


@tool
def save_hexo_post(title: str, content: str) -> str:
    """将最终标题和正文保存为 Hexo 格式 Markdown，返回文件路径。"""
    path = write_post(title, content)
    return str(path)
