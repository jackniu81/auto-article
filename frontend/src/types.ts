/** 与后端 api/routes.py 的返回结构一一对应 */

export type SessionState =
  | { status: "interrupted"; step: "topics"; data: { topics: string[] } }
  | { status: "interrupted"; step: "article"; data: { title: string; content: string } }
  | { status: "completed"; data: { file_path: string } }
  | { status: "error"; message: string };

export interface SessionSummary {
  thread_id: string;
  hint: string;
  updated: string;
  state: SessionState;
}

export interface ArticleTemplate {
  id: string;
  name: string;
}

export interface SessionCreated {
  thread_id: string;
  state: SessionState;
}

export type Page =
  | { name: "hint" }
  | { name: "topics"; threadId: string; topics: string[] }
  | { name: "article"; threadId: string; title: string; content: string }
  | { name: "done"; threadId: string; filePath: string }
  | { name: "posts" }
  | { name: "sessions" };

export interface PlatformInfo {
  id: string;
  name: string;
  isAuthenticated?: boolean;
  username?: string;
}

export interface PublishPlatformResult {
  platform?: string;
  success?: boolean;
  postUrl?: string;
  error?: string;
  draftOnly?: boolean;
}

export interface PostSummary {
  file: string;
  title: string;
  date: string;
  tags: string[];
  categories: string[];
  modified: number;
}

export interface PostDetail extends Omit<PostSummary, "modified"> {
  content: string;
}

export interface PublishResponse {
  status: "ok" | "error";
  message?: string;
  result?: {
    success?: boolean;
    syncId?: string;
    successCount?: number;
    failedCount?: number;
    results?: PublishPlatformResult[];
  };
}

/** 后端 404/409 时返回 {detail: string}，其余异常统一收敛成 error state */
export function errorMessage(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.detail === "string") return obj.detail;
    if (typeof obj.message === "string") return obj.message;
  }
  return "请求失败，请稍后重试。";
}
