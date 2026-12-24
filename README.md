# 文章半自动流水线（第一步：只保存 Hexo 文件）

本地运行的四步半自动写作流程：

```
输入提示词 → 联网搜索生成 10 个选题 →（人工选题）→ 生成初稿 →（人工编辑确认）→ 保存 Hexo Markdown → 展示路径
```

两个人工卡点由 Deep Agents 的 `interrupt_on` 实现，状态存在 `SqliteSaver` 里，恢复靠 `Command(resume=...)`。
保存为 Hexo 文件后，可选通过 Wechatsync 同步到知乎、掘金等多平台（草稿）。本系统不直接发表文章。

![界面截图](docs/image.png)

## 目录

```text
backend/
├── app/
│   ├── main.py            # FastAPI 入口
│   ├── config.py          # 路径 + .env + LLM
│   ├── agent/
│   │   ├── factory.py     # create_deep_agent + interrupt_on + SqliteSaver
│   │   ├── tools.py       # tavily_search / present_topics / confirm_article / save_hexo_post
│   │   ├── prompts.py     # System Prompt
│   │   └── session.py     # 会话编排：启动 / 恢复中断 / 解析 SessionState
│   ├── services/
│   │   ├── hint_store.py  # 上次提示词
│   │   └── hexo_writer.py # 确定性 Hexo 落盘
│   └── api/routes.py      # HTTP 接口（会话 / 选题 / 文章 / 发布 / 文章管理）
├── scripts/test_agent_flow.py
├── data/                  # last_hint.txt、checkpoints.sqlite、app.log（运行日志，滚动 3×2MB）
└── posts/                 # 生成的 Hexo .md
frontend/
└── src/{App.tsx,types.ts,api/client.ts,components/*,PostsPage.tsx}
```

## 1. 环境变量

```bash
cd backend
cp .env.example .env
```

填写三个值：

| 变量 | 说明 |
|---|---|
| `SILICONFLOW_API_KEY` | 硅基流动 API Key，`sk-` 开头 |
| `SF_MODEL` | 模型名，默认 `Qwen/Qwen2.5-7B-Instruct`；建议换成支持 tool calling 的较大模型（如 `Qwen/Qwen2.5-72B-Instruct`），否则可能不会调用工具 |
| `TAVILY_API_KEY` | Tavily 搜索 Key，`tvly-` 开头 |
| `WECHATSYNC_PLATFORMS` | 可选。发布默认平台，逗号分隔，如 `zhihu,juejin`；留空则用 CLI 默认（zhihu,juejin） |
| `WECHATSYNC_RUN_TIMEOUT` | 可选。单次同步超时秒数，默认 300 |
| `WECHATSYNC_CONNECT_TIMEOUT_MS` | 可选。等待 Chrome 扩展连接超时毫秒数，默认 30000 |

## 2. 后端

```bash
cd backend
uv sync
uv run uvicorn app.main:app --reload --port 8000
```

- 接口文档：<http://localhost:8000/docs>
- 健康检查：`curl http://localhost:8000/api/health`

5 个接口：

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/api/hint/last` | — | `{"hint": "..."}` |
| POST | `/api/session` | `{"hint": "..."}` | `{"thread_id": "...", "state": SessionState}` |
| GET | `/api/session/{thread_id}/state` | — | `SessionState` |
| POST | `/api/session/{thread_id}/select-topic` | `{"topic": "...", "extra": "..."}` | `SessionState` |
| POST | `/api/session/{thread_id}/confirm-article` | `{"title": "...", "content": "..."}` | `SessionState` |
| GET | `/api/publish/platforms` | — | `{total, platforms:[{id,name,isAuthenticated,username}]}` 或 `{status:"error"}` |
| POST | `/api/session/{thread_id}/publish` | `{"platforms": ["zhihu","juejin"]}`（可空，用默认） | `{status:"ok", result:{...}}` 或 `{status:"error", message}` |
| GET | `/api/posts` | — | `{"posts": [{file,title,date,tags,categories,modified}]}` |
| GET | `/api/posts/{filename}` | — | `{file,title,date,tags,categories,content}`（正文不含 front matter） |

`SessionState` 是四选一：`interrupted/topics`、`interrupted/article`、`completed`（带 `file_path`）、`error`（带 `message`）。
未知 `thread_id` 返回 404，卡点不匹配返回 409，Agent/网络异常返回 `{"status":"error","message":"..."}`。

## 3. 前端

```bash
cd frontend
npm install
npm run dev
```

打开 <http://localhost:5173>。`vite.config.ts` 已把 `/api` 代理到 `http://localhost:8000`，不需要额外配 CORS。

## 4. 先跑通 Agent 流程（不经过 HTTP）

```bash
cd backend

# 不联网、不消耗 Key：用脚本化假模型验证「中断 -> 恢复 -> 落盘」机制
uv run python scripts/test_agent_flow.py --offline

# 真实调用：需要 .env 里的两个 Key
uv run python scripts/test_agent_flow.py

# 真实调用并指定终稿内容
uv run python scripts/test_agent_flow.py --title "我的终稿标题" --content-file draft.md
```

通过标准：脚本打印 `PASS`，且 `backend/posts/` 下出现新的 `.md` 文件。

## 5. 验证 Hexo 输出

```bash
cd backend
ls posts
head -8 posts/<刚才生成的文件>.md
```

文件结构固定为：

```markdown
---
title: 标题
date: '2026-01-01 12:00:00'
tags: []
categories: []
---

正文...
```

同名标题不会覆盖，重复时自动加 `-2`、`-3` 后缀。

## 6. 流程与失败兜底

- 选题不是 10 个：前端照常展示，并提示「实际返回 N 个」；0 个时提示重新生成。
- 标题留空：后端用第一次 `present_topics` 的第 1 个选题兜底。
- 会话过期/`thread_id` 不存在：404，前端红条提示可重新开始。
- Agent 异常（缺 Key、模型不支持工具、搜索失败）：返回 `status=error`，前端显示可读文案，不白屏。

## 7. 与设计稿的两处实现差异（按实际库版本）

1. `SqliteSaver.from_conn_string()` 在当前 langgraph 里是**上下文管理器**，直接当 checkpointer 传入会得到生成器。这里改为长连接 + `SqliteSaver(conn)`（`app/agent/factory.py`）。
2. `interrupt_on={"present_topics": True}` 生成的中断载荷是 `HITLRequest`，恢复值必须是 `{"decisions": [...]}`。这里用 `{"type": "respond"}` 把人工选择作为工具结果喂回模型（`app/agent/session.py::_respond`），`topic/extra`、`title/content` 的 HTTP 契约不变。

## 8. 发布到多平台（Wechatsync，可选）

完成页（DoneStep）可以把已保存的文章同步到知乎、掘金、公众号等平台，**以草稿形式保存**，不直接发表。

前置条件：

```bash
npm install -g @wechatsync/cli
```

然后安装 Wechatsync Chrome 扩展（https://www.wechatsync.com/#install），在扩展里登录各平台账号，
并开启「同步桥接」（默认 WebSocket `127.0.0.1:9527`）。CLI 未安装或扩展未连接时，
`/api/publish/platforms` 和 `/publish` 会返回 `status:"error"` 的可读文案，前端只显示提示不报错。

发布接口只接受 `backend/posts/` 目录下的文件，路径越界会被拒绝。

## 9. 下一步（不在本次范围）

在 `confirm_article` 之后新增发布节点或接口，并在 `DoneStep` 增加发布按钮即可，现有结构不用改。
