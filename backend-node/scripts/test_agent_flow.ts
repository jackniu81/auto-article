/** 不经过 HTTP，直接验证「启动 -> 选题中断 -> 恢复 -> 初稿中断 -> 恢复 -> 落盘」闭环。
 *
 * 用法（在 backend-node/ 下执行）：
 *   npx tsx scripts/test_agent_flow.ts             # 真实调用，需要 .env 里两个 Key
 *   npx tsx scripts/test_agent_flow.ts --offline   # 假模型验证中断/恢复机制，不联网、不用 Key
 */

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fakeModel } from "@langchain/core/testing";
import { AIMessage } from "langchain";
import * as session from "../src/agent/session.js";
import { buildAgent } from "../src/agent/factory.js";
import { POSTS_DIR } from "../src/config.js";
import { readdirSync } from "node:fs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(HERE, "..");

const HINT = "帮我写一篇关于 LangGraph 人工中断（human-in-the-loop）的技术文章";
const TOPICS = Array.from({ length: 10 }, (_, i) => `离线验证选题 ${i + 1}`);
let DRAFT_TITLE = "用 LangGraph 做人机协同：中断与恢复实战";
let FINAL_TITLE = "用 LangGraph 做人机协同：中断与恢复实战（终稿）";
let FINAL_CONTENT =
  "## 一、为什么要人工中断\n\n这里是终稿正文。\n\n```python\nprint('hello')\n```\n";

function parseArgs(): { offline: boolean; title?: string; contentFile?: string } {
  const args = process.argv.slice(2);
  const opts: { offline: boolean; title?: string; contentFile?: string } = {
    offline: false,
  };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--offline") opts.offline = true;
    else if (args[i] === "--title") opts.title = args[++i];
    else if (args[i] === "--content-file") opts.contentFile = args[++i];
  }
  return opts;
}

function offlineModel() {
  /** 按脚本逐条吐 AIMessage 的假模型，只用于离线验证图的中断/恢复机制。 */
  return fakeModel()
    .respondWithTools([
      { name: "present_topics", args: { topics: TOPICS }, id: "call_topics" },
    ])
    .respondWithTools([
      {
        name: "confirm_article",
        args: { title: DRAFT_TITLE, content: "初稿正文，等待人工编辑。" },
        id: "call_article",
      },
    ])
    .respondWithTools([
      {
        name: "save_hexo_post",
        args: { title: FINAL_TITLE, content: FINAL_CONTENT },
        id: "call_save",
      },
    ])
    .respond(new AIMessage("已保存。"));
}

async function runFlow(): Promise<void> {
  console.log(`[1/4] 启动会话：${HINT}`);
  const [threadId, state] = await session.startSession(HINT);
  console.log(`      thread_id = ${threadId}`);
  console.log(`      state = ${JSON.stringify(state).slice(0, 200)}`);
  if (state.status !== "interrupted" || state.step !== "topics") {
    throw new Error(`期望 topics 中断，实际：${JSON.stringify(state)}`);
  }
  const topics = state.data.topics as string[];
  console.log(`      选题数量 = ${topics.length}`);

  const chosen = topics[0] ?? "兜底选题";
  console.log(`[2/4] 恢复选题：${chosen}`);
  const s2 = await session.selectTopic(threadId, chosen, "要带可运行代码示例");
  console.log(`      state = ${JSON.stringify(s2).slice(0, 200)}`);
  if (s2.status !== "interrupted" || s2.step !== "article") {
    throw new Error(`期望 article 中断，实际：${JSON.stringify(s2)}`);
  }
  const draftTitle = s2.data.title;

  console.log(`[3/4] 恢复终稿：${FINAL_TITLE}`);
  const s3 = await session.confirmArticle(threadId, FINAL_TITLE, FINAL_CONTENT);
  console.log(`      state = ${JSON.stringify(s3).slice(0, 200)}`);
  if (s3.status !== "completed") {
    throw new Error(`期望 completed，实际：${JSON.stringify(s3)}`);
  }

  const filePath = String(s3.data.file_path);
  console.log(`[4/4] 落盘检查：${filePath}`);
  if (!existsSync(filePath)) throw new Error(`文件不存在：${filePath}`);
  const text = readFileSync(filePath, "utf-8");
  if (!text.startsWith("---\n")) throw new Error("缺少 YAML front matter");
  if (!text.includes(`title: ${FINAL_TITLE}`)) throw new Error("front matter 里的标题不对");
  if (!text.includes(FINAL_CONTENT.trim())) throw new Error("正文没有写进文件");

  console.log(`      初稿标题（来自 confirm_article 参数）= ${draftTitle}`);
  console.log(`      文件大小 = ${text.length} 字符`);
  console.log(`      posts 目录下共 ${readdirSync(POSTS_DIR).filter((f) => f.endsWith(".md")).length} 个 .md`);
  console.log("PASS：中断 -> 恢复 -> 落盘 闭环正常");
}

async function main(): Promise<void> {
  const args = parseArgs();
  if (args.contentFile) {
    FINAL_CONTENT = readFileSync(path.resolve(BACKEND_DIR, args.contentFile), "utf-8");
  }
  if (args.title) FINAL_TITLE = args.title;

  if (args.offline) {
    const agent = buildAgent(offlineModel());
    session.setAgentForTest(agent);
    await runFlow();
    return;
  }

  await runFlow();
}

main().catch((exc) => {
  console.error(exc);
  process.exit(1);
});
