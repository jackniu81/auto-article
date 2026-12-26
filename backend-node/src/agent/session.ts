import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import Database from "better-sqlite3";
import { Command } from "@langchain/langgraph";
import { HumanMessage, ToolMessage, type BaseMessage } from "langchain";
import type { RunnableConfig } from "@langchain/core/runnables";
import type { Interrupt } from "@langchain/langgraph";
import { getAgent, setAgentForTest, buildAgent } from "./factory.js";
import type { DeepAgent } from "deepagents";
import { applyTemplate } from "./prompts.js";
import { CHECKPOINT_DB } from "../config.js";
import { logInfo, logWarn } from "../logger.js";

const SCOPE = "article_pipeline.session";

const RECURSION_LIMIT = 80;
const TOPIC_TOOL = "present_topics";
const ARTICLE_TOOL = "confirm_article";
const SAVE_TOOL = "save_hexo_post";

// Agent 调用失败时的重试策略：最多 2 次尝试，间隔 2 秒
const INVOKE_MAX_ATTEMPTS = 2;
const INVOKE_RETRY_DELAY_MS = 2_000;

export class SessionNotFound extends Error {}
export class StepMismatch extends Error {}

export function newThreadId(): string {
  return randomUUID().replaceAll("-", "");
}

async function getSnapshot(threadId: string): Promise<any> {
  return getAgent().getState(config(threadId));
}

function config(threadId: string): RunnableConfig {
  return {
    configurable: { thread_id: threadId },
    recursionLimit: RECURSION_LIMIT,
  };
}

function lastUsage(result: Record<string, any>): { input: number; output: number; total: number } | null {
  /** 取本次 invoke 里最后一次模型调用的 token 用量。 */
  const messages = (result?.messages as BaseMessage[] | undefined) ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const usage = (messages[i] as any).usage_metadata;
    if (usage) {
      return {
        input: Number(usage.input_tokens ?? 0),
        output: Number(usage.output_tokens ?? 0),
        total: Number(usage.total_tokens ?? 0),
      };
    }
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run(threadId: string, payload: unknown): Promise<Record<string, any>> {
  /** 调用 Agent 图：失败重试一次，记录耗时与 token 用量。 */
  let lastExc: unknown = null;
  for (let attempt = 1; attempt <= INVOKE_MAX_ATTEMPTS; attempt++) {
    const started = Date.now();
    try {
      const result = (await getAgent().invoke(payload as any, config(threadId))) as Record<string, any>;
      const elapsed = (Date.now() - started) / 1000;
      const usage = lastUsage(result);
      if (usage) {
        logInfo(SCOPE, `agent invoke ok thread=${threadId.slice(0, 8)} attempt=${attempt} elapsed=${elapsed.toFixed(1)}s tokens=${JSON.stringify(usage)}`);
      } else {
        logInfo(SCOPE, `agent invoke ok thread=${threadId.slice(0, 8)} attempt=${attempt} elapsed=${elapsed.toFixed(1)}s`);
      }
      return result;
    } catch (exc) {
      lastExc = exc;
      const elapsed = (Date.now() - started) / 1000;
      const err = exc instanceof Error ? exc : new Error(String(exc));
      logWarn(SCOPE, `agent invoke failed thread=${threadId.slice(0, 8)} attempt=${attempt}/${INVOKE_MAX_ATTEMPTS} elapsed=${elapsed.toFixed(1)}s error=${err.name}: ${err.message}`);
      if (attempt < INVOKE_MAX_ATTEMPTS) await sleep(INVOKE_RETRY_DELAY_MS);
    }
  }
  throw lastExc;
}

function asTopics(raw: unknown): string[] {
  let value: unknown = raw;
  if (typeof value === "string") {
    const text = value;
    try {
      value = JSON.parse(text);
    } catch {
      value = text.split(/\r?\n/);
    }
  }
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

interface ActionRequest {
  name?: string;
  args?: Record<string, any>;
}

interface HitlValue {
  actionRequests?: ActionRequest[];
}

async function pendingInterrupt(threadId: string): Promise<HitlValue | null> {
  /** 读取 checkpoint 里挂起的中断载荷（HITLRequest）。 */
  const snap: any = await getSnapshot(threadId);
  for (const task of snap.tasks ?? []) {
    for (const intr of (task as any).interrupts ?? []) {
      const value = (intr as Interrupt<unknown>).value as HitlValue | undefined;
      if (value && Array.isArray(value.actionRequests)) {
        return value;
      }
    }
  }
  return null;
}

async function ensureExists(threadId: string): Promise<void> {
  /** thread_id 不存在时抛 SessionNotFound，让 HTTP 层返回 404。 */
  const snap: any = await getSnapshot(threadId);
  const messages = (snap.values as any)?.messages;
  if (!snap.values || !Array.isArray(messages) || messages.length === 0) {
    throw new SessionNotFound(threadId);
  }
}

function actionRequests(interruptValue: HitlValue | null): ActionRequest[] {
  return interruptValue?.actionRequests ?? [];
}

function respond(actions: ActionRequest[], payload: Record<string, unknown>): Command {
  /** 每个挂起的 gated 调用都要一条 decision，用 respond 把人工结果喂回模型。 */
  const message = JSON.stringify(payload);
  const decisions =
    actions.length > 0
      ? actions.map(() => ({ type: "respond" as const, message }))
      : [{ type: "respond" as const, message }];
  return new Command({ resume: { decisions } });
}

async function firstTopic(threadId: string): Promise<string> {
  /** 标题兜底：取第一次 present_topics 的第 1 个选题。 */
  const snap: any = await getSnapshot(threadId);
  const messages = ((snap.values as any)?.messages as BaseMessage[] | undefined) ?? [];
  for (const message of messages) {
    const calls = (message as any).tool_calls as
      | Array<{ name?: string; args?: Record<string, any> }>
      | undefined;
    for (const call of calls ?? []) {
      if (call?.name === TOPIC_TOOL) {
        const topics = asTopics(call.args?.topics);
        if (topics.length) return topics[0];
      }
    }
  }
  return "";
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        typeof part === "string"
          ? part
          : typeof (part as any)?.text === "string"
            ? (part as any).text
            : "",
      )
      .join("");
  }
  return String(content ?? "");
}

async function savedPath(threadId: string, result: Record<string, any>): Promise<string> {
  /** save_hexo_post 的 ToolMessage 内容就是落盘路径。 */
  const messages = (result?.messages as BaseMessage[] | undefined) ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (ToolMessage.isInstance(m) && (m as any).name === SAVE_TOOL) {
      return contentToText(m.content).trim();
    }
  }
  return savedPathFromState(threadId);
}

async function savedPathFromState(threadId: string): Promise<string> {
  const snap: any = await getSnapshot(threadId);
  const messages = ((snap.values as any)?.messages as BaseMessage[] | undefined) ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (ToolMessage.isInstance(m) && (m as any).name === SAVE_TOOL) {
      return contentToText(m.content).trim();
    }
  }
  return "";
}

export async function toState(
  threadId: string,
  result: Record<string, any>,
): Promise<Record<string, any>> {
  /** 把一次 invoke 的结果翻译成 SessionState（dict 形式，直接返回给前端）。 */
  for (const action of actionRequests(await pendingInterrupt(threadId))) {
    const name = action.name;
    const args = action.args ?? {};
    if (name === TOPIC_TOOL) {
      return {
        status: "interrupted",
        step: "topics",
        data: { topics: asTopics(args.topics) },
      };
    }
    if (name === ARTICLE_TOOL) {
      return {
        status: "interrupted",
        step: "article",
        data: {
          title: String(args.title ?? ""),
          content: String(args.content ?? ""),
        },
      };
    }
  }

  const path = await savedPath(threadId, result);
  if (path) {
    return { status: "completed", data: { file_path: path } };
  }
  return {
    status: "error",
    message: "Agent 既没有挂起卡点，也没有保存文件，请重试。",
  };
}

function logStep(step: string, threadId: string, started: number, state: Record<string, any>): void {
  const detail = state.step ?? state.status;
  logInfo(SCOPE, `step=${step} thread=${threadId.slice(0, 8)} -> ${detail} elapsed=${((Date.now() - started) / 1000).toFixed(1)}s`);
}

export async function startSession(
  hint: string,
  template = "",
): Promise<[string, Record<string, any>]> {
  const threadId = newThreadId();
  const started = Date.now();
  const effective = applyTemplate(hint, template);
  const result = await run(threadId, {
    messages: [new HumanMessage(effective)],
  });
  const state = await toState(threadId, result);
  logStep("start_session", threadId, started, state);
  return [threadId, state];
}

export async function selectTopic(
  threadId: string,
  topic: string,
  extra = "",
): Promise<Record<string, any>> {
  await ensureExists(threadId);
  const actions = actionRequests(await pendingInterrupt(threadId));
  if (!actions.length) {
    throw new StepMismatch("当前会话没有等待选题的中断。");
  }
  if (!actions.some((a) => a.name === TOPIC_TOOL)) {
    throw new StepMismatch("当前会话等待的不是选题，请刷新状态。");
  }
  const started = Date.now();
  const result = await run(
    threadId,
    respond(actions, { selected_topic: topic, extra_notes: (extra ?? "").trim() }),
  );
  const state = await toState(threadId, result);
  logStep("select_topic", threadId, started, state);
  return state;
}

export async function regenerateTopics(
  threadId: string,
  feedback = "",
): Promise<Record<string, any>> {
  /** 用户对选题不满意：让 Agent 重新生成一批选题（会再次中断在 topics）。 */
  await ensureExists(threadId);
  const actions = actionRequests(await pendingInterrupt(threadId));
  if (!actions.length) {
    throw new StepMismatch("当前会话没有等待选题的中断。");
  }
  if (!actions.some((a) => a.name === TOPIC_TOOL)) {
    throw new StepMismatch("当前会话等待的不是选题，请刷新状态。");
  }
  const started = Date.now();
  const result = await run(
    threadId,
    respond(actions, {
      action: "regenerate_topics",
      feedback: (feedback ?? "").trim(),
    }),
  );
  const state = await toState(threadId, result);
  logStep("regenerate_topics", threadId, started, state);
  return state;
}

export async function confirmArticle(
  threadId: string,
  title: string,
  content: string,
): Promise<Record<string, any>> {
  await ensureExists(threadId);
  const actions = actionRequests(await pendingInterrupt(threadId));
  if (!actions.length) {
    throw new StepMismatch("当前会话没有等待确认初稿的中断。");
  }
  if (!actions.some((a) => a.name === ARTICLE_TOOL)) {
    throw new StepMismatch("当前会话等待的不是初稿确认，请刷新状态。");
  }

  const finalTitle = (title ?? "").trim() || (await firstTopic(threadId)) || "未命名文章";
  const started = Date.now();
  const result = await run(
    threadId,
    respond(actions, { title: finalTitle, content: (content ?? "").trim() }),
  );
  const state = await toState(threadId, result);
  logStep("confirm_article", threadId, started, state);
  return state;
}

export async function getState(threadId: string): Promise<Record<string, any>> {
  await ensureExists(threadId);
  return toState(threadId, {});
}

function allThreadIds(): string[] {
  /** 从 checkpoints 库枚举所有 thread_id；库不存在或表缺失时返回空。 */
  if (!existsSync(CHECKPOINT_DB)) return [];
  try {
    const conn = new Database(CHECKPOINT_DB, { readonly: true, fileMustExist: true });
    try {
      const rows = conn
        .prepare(
          "SELECT DISTINCT thread_id FROM checkpoints UNION SELECT DISTINCT thread_id FROM writes",
        )
        .all() as Array<{ thread_id: string }>;
      return rows.map((r) => String(r.thread_id));
    } finally {
      conn.close();
    }
  } catch {
    return [];
  }
}

function messageType(message: BaseMessage): string {
  try {
    return (message as any).getType?.() ?? (message as any).type ?? "";
  } catch {
    return "";
  }
}

function messageContentText(message: BaseMessage): string {
  return contentToText((message as any).content);
}

function firstHint(messages: BaseMessage[]): string {
  /** 取第一条用户消息作为会话摘要，超长截断。 */
  for (const message of messages) {
    const type = messageType(message);
    if (type === "human" || type === "user") {
      const text = messageContentText(message).trim();
      return text.length > 80 ? text.slice(0, 80) + "…" : text;
    }
  }
  return "";
}

export async function listSessions(): Promise<Array<Record<string, any>>> {
  /** 列出所有已持久化会话及其当前状态，按最近活动倒序。 */
  const sessions: Array<Record<string, any>> = [];
  for (const threadId of allThreadIds()) {
    try {
      const snap: any = await getSnapshot(threadId);
      const values = snap.values as any;
      const messages = values?.messages as BaseMessage[] | undefined;
      if (!values || !Array.isArray(messages) || messages.length === 0) continue;
      sessions.push({
        thread_id: threadId,
        hint: firstHint(messages),
        updated: String(snap.createdAt ?? ""),
        state: await toState(threadId, {}),
      });
    } catch {
      continue; // 单个会话状态损坏不影响列表
    }
  }
  sessions.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  return sessions;
}

/** 供离线验证脚本注入自定义 Agent。 */
export { setAgentForTest, buildAgent };
export type { DeepAgent };
