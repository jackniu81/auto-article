"""不经过 HTTP，直接验证「启动 -> 选题中断 -> 恢复 -> 初稿中断 -> 恢复 -> 落盘」闭环。

用法（在 backend/ 下执行）：
    uv run python scripts/test_agent_flow.py             # 真实调用，需要 .env 里两个 Key
    uv run python scripts/test_agent_flow.py --offline   # 假模型验证中断/恢复机制，不联网、不用 Key
"""

import argparse
import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult

from app.agent import session
from app.agent.factory import build_agent
from app.config import POSTS_DIR

HINT = "帮我写一篇关于 LangGraph 人工中断（human-in-the-loop）的技术文章"
TOPICS = [f"离线验证选题 {i}" for i in range(1, 11)]
DRAFT_TITLE = "用 LangGraph 做人机协同：中断与恢复实战"
FINAL_TITLE = "用 LangGraph 做人机协同：中断与恢复实战（终稿）"
FINAL_CONTENT = "## 一、为什么要人工中断\n\n这里是终稿正文。\n\n```python\nprint('hello')\n```\n"


class ScriptedChatModel(BaseChatModel):
    """按脚本逐条吐 AIMessage 的假模型，只用于离线验证图的中断/恢复机制。"""

    script: list
    tool_round: int = 0

    @property
    def _llm_type(self) -> str:
        return "scripted-fake"

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(self, messages, stop=None, run_manager=None, **kwargs) -> ChatResult:
        # 真实模型会先搜索；离线模式直接跳过搜索，按轮次推进脚本
        round_index = min(self.tool_round, len(self.script) - 1)
        message = self.script[round_index]
        self.tool_round += 1
        return ChatResult(generations=[ChatGeneration(message=message)])


def _call(call_id: str, name: str, args: dict) -> dict:
    return {"name": name, "args": args, "id": call_id, "type": "tool_call"}


def offline_model() -> ScriptedChatModel:
    script = [
        AIMessage(
            content="",
            tool_calls=[_call("call_topics", "present_topics", {"topics": TOPICS})],
        ),
        AIMessage(
            content="",
            tool_calls=[
                _call(
                    "call_article",
                    "confirm_article",
                    {"title": DRAFT_TITLE, "content": "初稿正文，等待人工编辑。"},
                )
            ],
        ),
        AIMessage(
            content="",
            tool_calls=[
                _call(
                    "call_save",
                    "save_hexo_post",
                    {"title": FINAL_TITLE, "content": FINAL_CONTENT},
                )
            ],
        ),
        AIMessage(content="已保存。"),
    ]
    return ScriptedChatModel(script=script)


def run_flow() -> None:
    print(f"[1/4] 启动会话：{HINT}")
    thread_id, state = session.start_session(HINT)
    print(f"      thread_id = {thread_id}")
    print(f"      state = {json.dumps(state, ensure_ascii=False)[:200]}")
    assert state["status"] == "interrupted", state
    assert state["step"] == "topics", state
    topics = state["data"]["topics"]
    print(f"      选题数量 = {len(topics)}")

    chosen = topics[0] if topics else "兜底选题"
    print(f"[2/4] 恢复选题：{chosen}")
    state = session.select_topic(thread_id, chosen, extra="要带可运行代码示例")
    print(f"      state = {json.dumps(state, ensure_ascii=False)[:200]}")
    assert state["status"] == "interrupted", state
    assert state["step"] == "article", state
    draft_title = state["data"]["title"]

    print(f"[3/4] 恢复终稿：{FINAL_TITLE}")
    state = session.confirm_article(thread_id, FINAL_TITLE, FINAL_CONTENT)
    print(f"      state = {json.dumps(state, ensure_ascii=False)[:200]}")
    assert state["status"] == "completed", state

    path = Path(state["data"]["file_path"])
    print(f"[4/4] 落盘检查：{path}")
    assert path.exists(), f"文件不存在：{path}"
    text = path.read_text(encoding="utf-8")
    assert text.startswith("---\n"), "缺少 YAML front matter"
    assert f"title: {FINAL_TITLE}" in text, "front matter 里的标题不对"
    assert FINAL_CONTENT.strip() in text, "正文没有写进文件"

    print(f"      初稿标题（来自 confirm_article 参数）= {draft_title}")
    print(f"      文件大小 = {len(text)} 字符")
    print(f"      posts 目录下共 {len(list(POSTS_DIR.glob('*.md')))} 个 .md")
    print("PASS：中断 -> 恢复 -> 落盘 闭环正常")


def main() -> None:
    global FINAL_TITLE, FINAL_CONTENT
    parser = argparse.ArgumentParser(description="Agent 中断恢复闭环自检")
    parser.add_argument("--offline", action="store_true", help="用假模型跑，不联网")
    parser.add_argument("--title", default=None, help="真实模式下人工输入的终稿标题")
    parser.add_argument("--content-file", default=None, help="真实模式下终稿正文文件")
    args = parser.parse_args()

    if args.content_file:
        FINAL_CONTENT = Path(args.content_file).read_text(encoding="utf-8")
    if args.title:
        FINAL_TITLE = args.title

    if args.offline:
        agent = build_agent(model=offline_model())
        session.get_agent = lambda: agent
        run_flow()
        return

    run_flow()


if __name__ == "__main__":
    main()
