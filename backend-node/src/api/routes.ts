import type { FastifyInstance, FastifyReply } from "fastify";
import * as session from "../agent/session.js";
import { ARTICLE_TEMPLATES } from "../agent/prompts.js";
import {
  InvalidFilenameError,
  PostNotFoundError,
  deletePost,
  listPosts,
  readPost,
  updatePost,
} from "../services/post_store.js";
import { readLastHint, writeLastHint } from "../services/hint_store.js";
import { listPlatforms, syncFile } from "../services/wechatsync.js";
import { logWarn } from "../logger.js";

const SCOPE = "article_pipeline.api";

function errName(exc: unknown): string {
  return exc instanceof Error ? exc.name || exc.constructor.name : String(exc);
}

function errMessage(exc: unknown): string {
  return exc instanceof Error ? exc.message : String(exc);
}

/** 把 Agent 异常收敛成 {status: "error"}，前端不会白屏。返回 null 表示已应答。 */
async function guard(
  reply: FastifyReply,
  fn: () => Promise<Record<string, any>>,
): Promise<Record<string, any> | null> {
  try {
    return await fn();
  } catch (exc) {
    if (exc instanceof session.SessionNotFound) {
      await reply.code(404).send({ detail: "会话不存在或已过期，请重新开始。" });
      return null;
    }
    if (exc instanceof session.StepMismatch) {
      await reply.code(409).send({ detail: errMessage(exc) });
      return null;
    }
    logWarn(SCOPE, `request failed: ${errName(exc)}: ${errMessage(exc)}`);
    return { status: "error", message: `${errName(exc)}: ${errMessage(exc)}` };
  }
}

interface SessionBody {
  hint?: string;
  template?: string;
}

interface TopicBody {
  topic?: string;
  extra?: string;
}

interface FeedbackBody {
  feedback?: string;
}

interface ArticleBody {
  title?: string;
  content?: string;
}

interface PostBody {
  title?: string;
  content?: string;
}

interface PublishBody {
  platforms?: string[];
}

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/hint/last", async () => ({ hint: readLastHint() }));

  app.get("/api/templates", async () => ({
    templates: Object.entries(ARTICLE_TEMPLATES).map(([id, tpl]) => ({
      id,
      name: tpl.name,
    })),
  }));

  app.post<{ Body: SessionBody }>("/api/session", async (req, reply) => {
    const hint = (req.body?.hint ?? "").trim();
    if (!hint) {
      return reply.code(400).send({ detail: "提示词不能为空。" });
    }
    const template = (req.body?.template ?? "").trim();
    if (template && !(template in ARTICLE_TEMPLATES)) {
      return reply.code(400).send({ detail: "未知的写作模板。" });
    }
    writeLastHint(hint);
    try {
      const [threadId, state] = await session.startSession(hint, template);
      return { thread_id: threadId, state };
    } catch (exc) {
      return {
        thread_id: "",
        state: { status: "error", message: `${errName(exc)}: ${errMessage(exc)}` },
      };
    }
  });

  app.get("/api/sessions", async () => {
    /** 列出 checkpoints 里持久化的全部会话，供前端恢复。 */
    try {
      return { sessions: await session.listSessions() };
    } catch (exc) {
      return {
        sessions: [],
        message: `${errName(exc)}: ${errMessage(exc)}`,
      };
    }
  });

  app.get<{ Params: { thread_id: string } }>(
    "/api/session/:thread_id/state",
    async (req, reply) => {
      const state = await guard(reply, () => session.getState(req.params.thread_id));
      return state ?? reply;
    },
  );

  app.post<{ Params: { thread_id: string }; Body: TopicBody }>(
    "/api/session/:thread_id/select-topic",
    async (req, reply) => {
      const state = await guard(reply, () =>
        session.selectTopic(
          req.params.thread_id,
          (req.body?.topic ?? "").trim(),
          req.body?.extra ?? "",
        ),
      );
      return state ?? reply;
    },
  );

  app.post<{ Params: { thread_id: string }; Body: FeedbackBody }>(
    "/api/session/:thread_id/regenerate-topics",
    async (req, reply) => {
      const state = await guard(reply, () =>
        session.regenerateTopics(
          req.params.thread_id,
          req.body?.feedback ?? "",
        ),
      );
      return state ?? reply;
    },
  );

  app.post<{ Params: { thread_id: string }; Body: ArticleBody }>(
    "/api/session/:thread_id/confirm-article",
    async (req, reply) => {
      const state = await guard(reply, () =>
        session.confirmArticle(
          req.params.thread_id,
          req.body?.title ?? "",
          req.body?.content ?? "",
        ),
      );
      return state ?? reply;
    },
  );

  app.get("/api/posts", async () => ({ posts: listPosts() }));

  app.get<{ Params: { filename: string } }>(
    "/api/posts/:filename",
    async (req, reply) => {
      try {
        return readPost(req.params.filename);
      } catch (exc) {
        if (exc instanceof PostNotFoundError || exc instanceof InvalidFilenameError) {
          return reply.code(404).send({ detail: errMessage(exc) });
        }
        throw exc;
      }
    },
  );

  app.put<{ Params: { filename: string }; Body: PostBody }>(
    "/api/posts/:filename",
    async (req, reply) => {
      try {
        return updatePost(
          req.params.filename,
          (req.body?.title ?? "").trim(),
          req.body?.content ?? "",
        );
      } catch (exc) {
        if (exc instanceof PostNotFoundError || exc instanceof InvalidFilenameError) {
          return reply.code(404).send({ detail: errMessage(exc) });
        }
        throw exc;
      }
    },
  );

  app.delete<{ Params: { filename: string } }>(
    "/api/posts/:filename",
    async (req, reply) => {
      try {
        deletePost(req.params.filename);
        return reply.code(204).send();
      } catch (exc) {
        if (exc instanceof PostNotFoundError || exc instanceof InvalidFilenameError) {
          return reply.code(404).send({ detail: errMessage(exc) });
        }
        throw exc;
      }
    },
  );

  app.get("/api/publish/platforms", async () => {
    /** 列出 Wechatsync 支持的平台及登录状态；CLI 未安装时返回 error。 */
    try {
      return await listPlatforms();
    } catch (exc) {
      return { status: "error", message: errMessage(exc) };
    }
  });

  app.post<{ Params: { thread_id: string }; Body: PublishBody }>(
    "/api/session/:thread_id/publish",
    async (req, reply) => {
      /** 把该会话已保存的文章同步到 Wechatsync 平台（草稿）。 */
      const state = await guard(reply, () => session.getState(req.params.thread_id));
      if (state === null) return reply;
      if (state.status !== "completed") {
        return {
          status: "error",
          message: "会话尚未完成保存，无法发布。",
        };
      }
      const filePath = String(state.data?.file_path ?? "");
      try {
        const result = await syncFile(
          filePath,
          req.body?.platforms?.length ? req.body.platforms : null,
        );
        return { status: "ok", result };
      } catch (exc) {
        return { status: "error", message: errMessage(exc) };
      }
    },
  );

  app.get("/api/health", async () => ({ status: "ok" }));
}
