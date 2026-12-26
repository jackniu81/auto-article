# 文章半自动流水线

本地运行的中文技术文章自动写作工具：联网搜索出选题，两处人工确认后保存为 Hexo Markdown，可选把已保存文章同步到多平台草稿。
```
输入提示词（可选写作模板）
  → 联网搜索，生成 10 个选题
  →（人工选题，或换一批）
  → 生成初稿
  →（人工编辑确认）
  → 保存 Hexo Markdown
  → 展示路径，可选 Wechatsync 同步草稿
```

两个人工卡点由 Deep Agents 的 `interrupt_on` 实现，状态存在 `SqliteSaver` 里，恢复靠 `Command(resume=...)`。

![界面截图](docs/image.png)

## 目录

```text
backend/
├── app/
│   ├── main.py              # FastAPI 入口，滚动日志
│   ├── config.py            # 路径 + .env + LLM（硅基流动）
│   ├── agent/
│   │   ├── factory.py       # create_deep_agent + interrupt_on + SqliteSaver
│   │   ├── tools.py         # tavily_search / present_topics / confirm_article / save_hexo_post
│   │   ├── prompts.py       # System Prompt + 写作模板
│   │   └── session.py       # 启动 / 恢复中断 / 换一批选题 / 会话列表
│   ├── services/
│   │   ├── hint_store.py    # 上次提示词
│   │   ├── hexo_writer.py   # 确定性 Hexo 落盘
│   │   ├── post_store.py    # 历史文章列表、读取、编辑、删除
│   │   └── wechatsync.py    # 可选：@wechatsync/cli 同步草稿
│   └── api/routes.py        # HTTP 接口
├── scripts/test_agent_flow.py
├── data/                    # last_hint.txt、checkpoints.sqlite、app.log（滚动 3×2MB）
└── posts/                   # 生成的 Hexo .md
frontend/
└── src/
    ├── App.tsx              # 四步流程 + 历史文章 + 会话记录
    ├── api/client.ts
    ├── types.ts
    └── components/          # HintStep / TopicStep / ArticleStep / DoneStep
                             # PostsPage / SessionsPage / MarkdownPreview
```

## 1. 环境变量

```bash
cd backend
cp .env.example .env
```

| 变量 | 说明 |
|---|---|
| `SILICONFLOW_API_KEY` | 硅基流动 API Key，`sk-` 开头 |
| `SF_MODEL` | 模型名，默认 `Qwen/Qwen2.5-7B-Instruct`。建议换成支持 tool calling 的较大模型（如 `Qwen/Qwen2.5-72B-Instruct`），否则可能不会调用工具 |
| `TAVILY_API_KEY` | Tavily 搜索 Key，`tvly-` 开头 |
| `WECHATSYNC_PLATFORMS` | 可选。发布默认平台，逗号分隔，如 `zhihu,juejin`；留空则用 CLI 默认 |
| `WECHATSYNC_RUN_TIMEOUT` | 可选。单次同步超时秒数，默认 300 |
| `WECHATSYNC_CONNECT_TIMEOUT_MS` | 可选。等待 Chrome 扩展连接的毫秒数，默认 30000 |

## 2. 后端

```bash
cd backend
uv sync
uv run uvicorn app.main:app --reload --port 8000
```

- 接口文档：<http://localhost:8000/docs>
- 健康检查：`curl http://localhost:8000/api/health`

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | `{"status":"ok"}` |
| GET | `/api/hint/last` | 上次提示词 |
| GET | `/api/templates` | 写作模板：不限风格 / 深度解析 / 快速上手 / 手把手教程 |
| POST | `/api/session` | `{"hint","template?"}` → `{thread_id, state}`，并记住提示词 |
| GET | `/api/sessions` | 已持久化会话列表（摘要、更新时间、当前状态） |
| GET | `/api/session/{thread_id}/state` | 当前 `SessionState` |
| POST | `/api/session/{thread_id}/select-topic` | `{"topic","extra?"}` 选定选题并继续写初稿 |
| POST | `/api/session/{thread_id}/regenerate-topics` | `{"feedback?"}` 换一批选题 |
| POST | `/api/session/{thread_id}/confirm-article` | `{"title","content"}` 确认终稿并落盘 |
| GET | `/api/posts` | 历史文章摘要 |
| GET | `/api/posts/{filename}` | 单篇（正文不含 front matter） |
| PUT | `/api/posts/{filename}` | `{"title","content"}` 改标题和正文，保留其余 front matter |
| DELETE | `/api/posts/{filename}` | 删除文章，成功返回 204 |
| GET | `/api/publish/platforms` | Wechatsync 平台与登录状态；CLI 不可用时 `{status:"error"}` |
| POST | `/api/session/{thread_id}/publish` | `{"platforms":["zhihu","juejin"]}`（可空，用默认）。仅已完成会话，且文件必须在 `backend/posts/` 内 |

`SessionState` 是四选一：`interrupted/topics`、`interrupted/article`、`completed`（带 `file_path`）、`error`（带 `message`）。
未知 `thread_id` 返回 404，卡点不匹配返回 409，Agent/网络异常返回 `{"status":"error","message":"..."}`。

## 3. 前端

```bash
cd frontend
npm install
npm run dev
```

打开 <http://localhost:5173>。`vite.config.ts` 已把 `/api` 代理到 `http://localhost:8000`。

页面：

- **提示词**：回填上次提示词，选择写作模板后开始。
- **选题**：展示备选选题；可补充说明后确认，或带着反馈换一批。
- **初稿**：编辑标题和正文，编辑 / Markdown 预览切换，确认后落盘。
- **完成**：展示文件路径；勾选平台后同步为草稿（CLI 或扩展不可用时只提示，不白屏）。
- **会话记录**：列出 checkpoint 中的会话，点进后回到对应卡点。
- **历史文章**：列表、Markdown 查看、编辑、删除。

## 4. 先跑通 Agent 流程（不经过 HTTP）

```bash
cd backend

# 不联网、不消耗 Key：用脚本化假模型验证「中断 -> 恢复 -> 落盘」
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

- 选题不是 10 个：前端照常展示，并提示实际数量；0 个时提示重新生成。
- 标题留空：后端用第一次 `present_topics` 的第 1 个选题兜底。
- 会话过期或 `thread_id` 不存在：404，前端红条提示可重新开始。
- Agent 异常（缺 Key、模型不支持工具、搜索失败）：返回 `status=error`。搜索失败时工具返回降级 JSON，不直接中断整条链路。
- Agent 调用失败会重试 1 次（间隔 2 秒），日志写入 `backend/data/app.log`（耗时、token 用量）。

## 7. 与设计稿的两处实现差异

1. `SqliteSaver.from_conn_string()` 在当前 langgraph 里是上下文管理器，直接当 checkpointer 传入会得到生成器。这里改为长连接 + `SqliteSaver(conn)`（`app/agent/factory.py`）。
2. `interrupt_on={"present_topics": True}` 的中断载荷是 `HITLRequest`，恢复值必须是 `{"decisions": [...]}`。这里用 `{"type": "respond"}` 把人工选择作为工具结果喂回模型（`app/agent/session.py`）。选题、换一批、终稿的 HTTP 契约保持为普通 JSON。

## 8. 同步到多平台（Wechatsync，可选）

完成页可以把已保存的文章同步到知乎、掘金、公众号等平台，**以草稿形式保存**，不直接发表。

```bash
npm install -g @wechatsync/cli
```

安装 Wechatsync Chrome 扩展（https://www.wechatsync.com/#install），在扩展里登录各平台，并开启同步桥接（默认 WebSocket `127.0.0.1:9527`）。CLI 未安装或扩展未连接时，平台列表和同步接口返回可读错误，前端只显示提示。

发布接口只接受 `backend/posts/` 目录下的文件，路径越界会被拒绝。

## 9. 尚未完成

见 `todo.md`：实机同步联调、发布状态记录、单元测试与 CI、前端切换模型。图片生成、用户系统和公网部署不在范围内。

## 10. Node/TypeScript 版后端

`backend-node/` 是 `backend/` 的 TypeScript 移植版（deepagents JS + Fastify），接口契约一致，详见 `backend-node/README.md`。
