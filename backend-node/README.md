# 文章半自动流水线 — Node/TypeScript 版

`backend/`（Python FastAPI + Deep Agents）的 TypeScript 移植版，HTTP 接口与前端契约保持一致。

## 技术栈

- `deepagents`（JS 版 `createDeepAgent` + `interruptOn` + `SqliteSaver` 持久化）
- `@langchain/openai` `ChatOpenAI` 直连硅基流动（OpenAI 兼容）
- Tavily 走 REST API（`api.tavily.com/search`），不依赖 LangChain 封装
- `fastify` 提供 `/api` 路由；`better-sqlite3` 做 checkpoint 存储

## 运行

```bash
cd backend-node
npm install
cp .env.example .env   # 填 SILICONFLOW_API_KEY / TAVILY_API_KEY
npm run dev            # tsx watch，默认 http://127.0.0.1:8000
```

接口文档与 `backend/` 完全一致（见根目录 README 的接口表）。注意：

- checkpoint 数据存在 `backend-node/data/checkpoints.sqlite`，**与 Python 版不共享**；
  历史会话需要在对应版本里各自恢复。
- 文章默认写入 `backend-node/posts/`。如需与 Python 版共用同一目录，
  在 `.env` 里设置 `POSTS_DIR=../backend/posts`（`DATA_DIR` 同理可覆盖）。
- `PORT` 环境变量可改监听端口（默认 8000）。

## 离线自检

```bash
npm run test:flow -- --offline   # 假模型验证「中断 -> 恢复 -> 落盘」，不联网不耗 Key
```

真实模式：`npx tsx scripts/test_agent_flow.ts [--title 标题] [--content-file draft.md]`。

## 备注

- `package.json` 里 `overrides.better-sqlite3=^13.2.0`：checkpoint-sqlite 声明
  `^12.x`，但 v12 没有 Node 22+ 新版本的预编译产物且本机无 VS 编译环境，
  故强制到 v13（API 兼容，已实测 checkpoint 读写正常）。
- Windows 下 `wechatsync` 同步通过 `cmd /c` 调用 `.cmd` shim，与 Python 版一致。
