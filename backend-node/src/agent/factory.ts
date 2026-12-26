import Database from "better-sqlite3";
import { createDeepAgent, type DeepAgent } from "deepagents";
import { createMiddleware } from "langchain";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { SystemMessage } from "langchain";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { AGENT_TOOLS } from "./tools.js";
import { SYSTEM_PROMPT } from "./prompts.js";
import { CHECKPOINT_DB, ensureDirs, getModel } from "../config.js";

// 两个人工卡点工具：调用即中断，等待人工决定后由 Command(resume=...) 恢复
const INTERRUPT_ON: Record<string, boolean> = {
  present_topics: true,
  confirm_article: true,
};

let saver: SqliteSaver | null = null;
let agent: DeepAgent | null = null;

const DATE_PLACEHOLDER = "{date}";

function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 每次模型调用前把 System Prompt 里的 {date} 换成当天日期。
 *
 * systemPrompt 在建图时就固定了，长驻进程里不能用启动时求值的
 * 字符串，否则日期会停留在进程启动那天。
 */
const CurrentDateMiddleware = createMiddleware({
  name: "CurrentDateMiddleware",
  wrapModelCall: async (request, handler) => {
    const date = today();
    if (
      typeof request.systemPrompt === "string" &&
      request.systemPrompt.includes(DATE_PLACEHOLDER)
    ) {
      return handler({
        ...request,
        systemPrompt: request.systemPrompt.replaceAll(DATE_PLACEHOLDER, date),
      });
    }
    const sm = request.systemMessage;
    if (
      sm &&
      typeof sm.content === "string" &&
      sm.content.includes(DATE_PLACEHOLDER)
    ) {
      return handler({
        ...request,
        systemMessage: new SystemMessage(
          sm.content.replaceAll(DATE_PLACEHOLDER, date),
        ),
      });
    }
    return handler(request);
  },
});

export function getCheckpointer(): SqliteSaver {
  if (saver === null) {
    ensureDirs();
    const db = new Database(CHECKPOINT_DB);
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.pragma("busy_timeout = 30000");
    saver = new SqliteSaver(db);
  }
  return saver;
}

export function buildAgent(model?: BaseChatModel): DeepAgent {
  /** model 参数只给离线验证脚本注入假模型用，正常调用走 getModel()。 */
  return createDeepAgent({
    model: model ?? getModel(),
    tools: AGENT_TOOLS,
    systemPrompt: SYSTEM_PROMPT,
    middleware: [CurrentDateMiddleware],
    interruptOn: INTERRUPT_ON,
    checkpointer: getCheckpointer(),
  });
}

export function getAgent(): DeepAgent {
  if (agent === null) {
    agent = buildAgent();
  }
  return agent;
}

/** 仅供离线验证脚本注入假 Agent。 */
export function setAgentForTest(custom: DeepAgent | null): void {
  agent = custom;
}
