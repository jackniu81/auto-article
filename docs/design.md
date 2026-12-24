下面按 **“第一步只做到保存 Hexo 文件，多平台发布全部留到下一步”** 重新整理。你可以直接把「Task Breakdown」和「AI IDE 开场指令」交给 IDE 开工。

---
 
# 一、范围与关键决策

## 1. 第一步做什么

本地运行一条半自动流水线：

1. 人工输入提示词，自动回填上次提示词；
2. 联网搜索，生成 **10 个备选选题**；
3. 人选择一个选题，可选补充描述，也可跳过；
4. 自动生成文章初稿；
5. 标题、正文可编辑；
6. 保存为 **Hexo 格式 Markdown/YAML 文件**；
7. 展示保存路径，流程结束。

## 2. 第一步明确不做

- 不做多平台发布；
- 不调用 Wechatsync CLI；
- 不接 Wechatsync 插件 / WebSocket / 前端 JS API；
- 不做图片生成；
- 不做数据库、用户系统、部署；
- 不做历史文章管理列表。

**发布预留方式**：前端保留“完成页”，只展示保存路径；后端不提供 `/api/publish`。下一步在 `confirm_article` 之后新增发布节点或接口即可，不影响现有流程。

## 3. 框架与模型

- Agent 框架：**Deep Agents**，用 `create_deep_agent()`；
- 人工卡点：`interrupt_on={"present_topics": True, "confirm_article": True}`；
- 状态持久化：`SqliteSaver`，文件 `backend/data/checkpoints.sqlite`；
- LLM：硅基流动，`ChatOpenAI(base_url="https://api.siliconflow.cn/v1")`；
- 搜索：`langchain-tavily` 的 `TavilySearch`；
- 后端：FastAPI；
- 前端：React + Vite + TypeScript。

**原则**：Agent 负责“搜索、出选题、写初稿”；FastAPI 负责“会话、回填上次提示、调度中断恢复、Hexo 落盘”。落盘是确定性工具，不交给 Agent 自主决定路径和格式。

---

# 二、架构与目录

```text
article-pipeline/
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── agent/
│   │   │   ├── factory.py
│   │   │   ├── tools.py
│   │   │   └── prompts.py
│   │   ├── services/
│   │   │   ├── hint_store.py
│   │   │   └── hexo_writer.py
│   │   └── api/
│   │       └── routes.py
│   ├── scripts/
│   │   └── test_agent_flow.py
│   ├── data/
│   │   ├── last_hint.txt
│   │   └── checkpoints.sqlite
│   ├── posts/
│   ├── pyproject.toml
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── App.tsx
│   │   ├── api/client.ts
│   │   ├── types.ts
│   │   └── components/
│   │       ├── HintStep.tsx
│   │       ├── TopicStep.tsx
│   │       ├── ArticleStep.tsx
│   │       └── DoneStep.tsx
│   ├── package.json
│   └── vite.config.ts
└── README.md
```

流程：

```text
HintStep
  → POST /api/session
  → Agent 搜索 + 生成10选题，挂起在 present_topics
TopicStep
  → POST /api/session/{thread_id}/select-topic
  → Agent 写初稿，挂起在 confirm_article
ArticleStep
  → POST /api/session/{thread_id}/confirm-article
  → Agent 调 save_hexo_post 落盘
DoneStep
  → 展示 file_path
```

---

# 三、后端实现规格

## 1. 环境变量 `.env.example`

```bash
SILICONFLOW_API_KEY=sk-...
SF_MODEL=Qwen/Qwen2.5-7B-Instruct
TAVILY_API_KEY=tvly-...
```

## 2. 配置 `config.py`

```python
import os
from pathlib import Path
from langchain_openai import ChatOpenAI

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
POSTS_DIR = BASE_DIR / "posts"
CHECKPOINT_DB = DATA_DIR / "checkpoints.sqlite"
LAST_HINT_FILE = DATA_DIR / "last_hint.txt"

model = ChatOpenAI(
    model=os.environ.get("SF_MODEL", "Qwen/Qwen2.5-7B-Instruct"),
    api_key=os.environ["SILICONFLOW_API_KEY"],
    base_url="https://api.siliconflow.cn/v1",
)
```

## 3. Agent 工具 `agent/tools.py`

只定义 3 个工具，**不定义发布工具**：

```python
from langchain.tools import tool
from langchain_tavily import TavilySearch
from app.services.hexo_writer import write_post

tavily_search = TavilySearch(max_results=5, topic="general")

@tool
def present_topics(topics: list[str]) -> str:
    """展示10个备选选题给人选择。调用会触发人工中断。"""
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
```

## 4. Agent 工厂 `agent/factory.py`

```python
from deepagents import create_deep_agent
from langgraph.checkpoint.sqlite import SqliteSaver
from app.agent.tools import (
    tavily_search,
    present_topics,
    confirm_article,
    save_hexo_post,
)
from app.agent.prompts import SYSTEM_PROMPT
from app.config import model, CHECKPOINT_DB

def build_agent():
    checkpointer = SqliteSaver.from_conn_string(str(CHECKPOINT_DB))
    return create_deep_agent(
        model=model,
        tools=[
            tavily_search,
            present_topics,
            confirm_article,
            save_hexo_post,
        ],
        system_prompt=SYSTEM_PROMPT,
        middleware=[CurrentDateMiddleware()],
        interrupt_on={
            "present_topics": True,
            "confirm_article": True,
        },
        checkpointer=checkpointer,
    )
```

## 5. System Prompt `agent/prompts.py`

```python
# {date} 占位符由 factory 里的 CurrentDateMiddleware 在每次模型调用时替换为当天日期
SYSTEM_PROMPT = """你是一个中文技术文章写作助手。今天是 {date}。

严格按流程执行：
1. 根据用户提示，使用 tavily_search 搜索相关话题。
2. 基于搜索结果，产出恰好 10 个备选选题，调用 present_topics 展示给人。
3. 等待人选择；恢复后你会收到 selected_topic 和可选 extra_notes。
4. 基于选中选题、补充说明和搜索结果撰写完整文章初稿，调用 confirm_article 展示。
5. 等待人确认；恢复后你会收到最终 title 和 content。
6. 调用 save_hexo_post 保存最终稿。

不要跳过 present_topics 和 confirm_article。
不要自行发布文章。第一步没有发布能力。
"""
```

## 6. Hint 与 Hexo 服务

`services/hint_store.py`：

```python
from pathlib import Path
from app.config import LAST_HINT_FILE

def read_last_hint() -> str:
    if not LAST_HINT_FILE.exists():
        return ""
    return LAST_HINT_FILE.read_text(encoding="utf-8").strip()

def write_last_hint(hint: str) -> None:
    LAST_HINT_FILE.parent.mkdir(parents=True, exist_ok=True)
    LAST_HINT_FILE.write_text(hint.strip(), encoding="utf-8")
```

`services/hexo_writer.py`：

```python
import re
import yaml
from datetime import datetime
from pathlib import Path
from app.config import POSTS_DIR

def _slugify(title: str) -> str:
    slug = re.sub(r"[^\w\u4e00-\u9fff-]+", "-", title.strip())
    return slug.strip("-")[:80] or datetime.now().strftime("post-%Y%m%d-%H%M%S")

def write_post(title: str, content: str) -> Path:
    POSTS_DIR.mkdir(parents=True, exist_ok=True)
    path = POSTS_DIR / f"{_slugify(title)}.md"
    front = {
        "title": title,
        "date": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "tags": [],
        "categories": [],
    }
    text = (
        "---\n"
        + yaml.dump(front, allow_unicode=True, sort_keys=False)
        + "---\n\n"
        + content.strip()
        + "\n"
    )
    path.write_text(text, encoding="utf-8")
    return path
```

## 7. HTTP 接口契约 `api/routes.py`

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/api/hint/last` | — | `{"hint": "..."}` |
| POST | `/api/session` | `{"hint": "..."}` | `{"thread_id": "...", "state": SessionState}` |
| GET | `/api/session/{thread_id}/state` | — | `SessionState` |
| POST | `/api/session/{thread_id}/select-topic` | `{"topic": "...", "extra": "..."}` | `SessionState` |
| POST | `/api/session/{thread_id}/confirm-article` | `{"title": "...", "content": "..."}` | `SessionState` |

`SessionState`：

```ts
type SessionState =
  | { status: "interrupted"; step: "topics"; data: { topics: string[] } }
  | { status: "interrupted"; step: "article"; data: { title: string; content: string } }
  | { status: "completed"; data: { file_path: string } }
  | { status: "error"; message: string };
```

实现要点：

- `POST /api/session`：写 `last_hint`，生成 `thread_id`，`agent.invoke({"messages":[...]}, config={"configurable":{"thread_id":thread_id}})`，直到 `present_topics` 中断，返回 state。
- `select-topic`：`agent.invoke(Command(resume={"topic": topic, "extra": extra}), config=...)`，直到 `confirm_article` 中断。
- `confirm-article`：`agent.invoke(Command(resume={"title": title, "content": content}), config=...)`，直到完成，从最后消息或 state 中取 `file_path`。
- 不需要 `/api/publish`。发布下一步再加。

解析中断时，从 `agent.get_state(config).tasks[].interrupts` 或 invoke 结果中取中断 payload。前端只需要拿到上面 `SessionState`。

## 8. Agent 流程验证脚本 `scripts/test_agent_flow.py`

不经过 HTTP，直接验证：创建会话 → 挂起 topics → resume 选题 → 挂起 article → resume 终稿 → `posts/` 下出现文件。这个脚本先跑通，再写 FastAPI。

---

# 四、前端实现规格

## 1. 页面状态

```ts
type Page =
  | { name: "hint" }
  | { name: "topics"; threadId: string; topics: string[] }
  | { name: "article"; threadId: string; title: string; content: string }
  | { name: "done"; filePath: string };
```

## 2. 组件职责

- `HintStep`：输入框初始值来自 `GET /api/hint/last`；提交调 `POST /api/session`；拿到 topics 后进入 TopicStep。
- `TopicStep`：展示 10 个选题卡片；单选；可选补充 textarea；点击“确定选题”调 `select-topic`，进入 ArticleStep。
- `ArticleStep`：标题 `<input>` 和正文 `<textarea>` 可编辑；点击“确认并保存”调 `confirm-article`，进入 DoneStep。
- `DoneStep`：展示“已保存到：{filePath}”；提供“重新开始”按钮；**不显示发布按钮**。

## 3. API Client

`api/client.ts` 封装 5 个接口即可。`vite.config.ts` 配置 `/api` 代理到 `http://localhost:8000`。

---

# 五、Task Breakdown

按顺序做，每个 Task 有验收标准。

### Task 1 — 后端骨架

初始化 `uv` 项目，安装依赖，建目录。

```bash
cd backend
uv init
uv add fastapi uvicorn deepagents langchain-openai langchain-tavily \
       langgraph langgraph-checkpoint-sqlite pyyaml python-dotenv
```

**验收**：`uv run python -c "import deepagents, fastapi, langgraph"` 无报错。

### Task 2 — 配置与模型

实现 `config.py` 和 `.env.example`，加载 `.env`。

**验收**：单独脚本调用 `model.invoke("你好")` 返回非空文本。

### Task 3 — Hint 与 Hexo 服务

实现 `hint_store.py`、`hexo_writer.py`。

**验收**：调用 `write_post("测试标题", "正文")`，生成文件包含 `---` 包裹的 YAML，`title/date/tags/categories` 正确，正文在第二个 `---` 后。

### Task 4 — Agent 工具与工厂

实现 `tools.py`、`factory.py`、`prompts.py`。

**验收**：`build_agent()` 不报错；用测试提示词 invoke 后，state 显示在 `present_topics` 处中断。

### Task 5 — 中断恢复闭环脚本

实现 `scripts/test_agent_flow.py`，模拟选题和终稿恢复。

**验收**：脚本跑完，`backend/posts/` 下出现 Hexo 格式 `.md`，内容为终稿正文。

### Task 6 — FastAPI 路由

实现 5 个接口，管理 `thread_id`，封装 `SessionState`。

**验收**：用 `/docs` 或 curl 依次调用，从 hint 走到 completed，响应包含 `file_path`。

### Task 7 — 前端脚手架与 Client

Vite React TS 初始化，配置代理，实现 `types.ts` 和 `client.ts`。

**验收**：页面能请求 `/api/hint/last` 并显示上次提示词。

### Task 8 — 三个交互组件

实现 `HintStep`、`TopicStep`、`ArticleStep`、`DoneStep` 和 `App.tsx` 切换。

**验收**：完整点击流从输入提示词走到 DoneStep，不需要手改代码。

### Task 9 — 边界与兜底

- 选题不是 10 个时前端正常展示，并在 UI 提示“实际返回 N 个”；
- 标题为空时用首个选题兜底；
- `thread_id` 不存在返回 404；
- Agent 异常返回 `{status:"error", message}`，前端显示可读错误。

**验收**：手工构造上述异常，前端不白屏。

### Task 10 — README 与一键启动

写清楚：环境变量、后端启动 `uv run uvicorn app.main:app --reload --port 8000`、前端 `npm run dev`、如何验证 `posts/` 输出。

**验收**：按 README 从零操作 10 分钟内跑通。

---

# 六、给 AI IDE 的开场指令

```text
你正在实现一个本地运行的文章半自动流水线。第一步只做到保存 Hexo 文件，多平台发布全部不做。

技术栈：
- 后端 Python + FastAPI + Deep Agents（deepagents 包）
- LLM 硅基流动：ChatOpenAI + base_url="https://api.siliconflow.cn/v1"
- 搜索：langchain-tavily 的 TavilySearch
- 前端 React + Vite + TypeScript
- 落盘 Hexo YAML front matter，保存到 backend/posts/

严格按 Task 1 到 Task 10 实现，每完成一个 Task 输出变更摘要和验证命令。

关键约束：
1. 只定义 3 个 agent 工具：tavily_search、present_topics、confirm_article、save_hexo_post。
   不要定义任何发布工具，不要调用 Wechatsync CLI，不要接 Wechatsync 插件。
2. present_topics 和 confirm_article 必须通过 interrupt_on 触发人工中断，
   配合 SqliteSaver 和 Command(resume=...) 恢复。
3. save_hexo_post 是确定性工具，按指定 Hexo 格式落盘。
4. 不引入数据库、用户系统、图片生成、部署配置。
5. 所有路径使用相对路径，数据在 backend/data，文章在 backend/posts。
6. 先跑通 scripts/test_agent_flow.py，再写 HTTP 和前端。

现在从 Task 1 开始。
```

这份规格已经去掉发布部分，第一步的纵向切片是：**提示词 → 10 选题中断 → 选题恢复 → 初稿中断 → 终稿恢复 → Hexo 落盘 → 前端展示路径**。下一步加发布时，只需在 `confirm_article` 之后增加发布工具/接口和 DoneStep 按钮，不会推翻现有结构。