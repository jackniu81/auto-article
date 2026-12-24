import {
  errorMessage,
  type ArticleTemplate,
  type PlatformInfo,
  type SessionSummary,
  type PostDetail,
  type PostSummary,
  type PublishResponse,
  type SessionCreated,
  type SessionState,
} from "../types";

const BASE = "/api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new Error(errorMessage(body));
  }
  return body as T;
}

export function getLastHint(): Promise<{ hint: string }> {
  return request<{ hint: string }>("/hint/last");
}

export function listTemplates(): Promise<{ templates: ArticleTemplate[] }> {
  return request<{ templates: ArticleTemplate[] }>("/templates");
}

export function createSession(
  hint: string,
  template: string,
): Promise<SessionCreated> {
  return request<SessionCreated>("/session", {
    method: "POST",
    body: JSON.stringify({ hint, template }),
  });
}

export function listSessions(): Promise<{ sessions: SessionSummary[] }> {
  return request<{ sessions: SessionSummary[] }>("/sessions");
}

export function getSessionState(threadId: string): Promise<SessionState> {
  return request<SessionState>(`/session/${threadId}/state`);
}

export function selectTopic(
  threadId: string,
  topic: string,
  extra: string,
): Promise<SessionState> {
  return request<SessionState>(`/session/${threadId}/select-topic`, {
    method: "POST",
    body: JSON.stringify({ topic, extra }),
  });
}

export function regenerateTopics(
  threadId: string,
  feedback: string,
): Promise<SessionState> {
  return request<SessionState>(`/session/${threadId}/regenerate-topics`, {
    method: "POST",
    body: JSON.stringify({ feedback }),
  });
}

export function confirmArticle(
  threadId: string,
  title: string,
  content: string,
): Promise<SessionState> {
  return request<SessionState>(`/session/${threadId}/confirm-article`, {
    method: "POST",
    body: JSON.stringify({ title, content }),
  });
}

export function getPublishPlatforms(): Promise<{
  status?: string;
  message?: string;
  platforms?: PlatformInfo[];
}> {
  return request("/publish/platforms");
}

export function publishSession(
  threadId: string,
  platforms: string[],
): Promise<PublishResponse> {
  return request<PublishResponse>(`/session/${threadId}/publish`, {
    method: "POST",
    body: JSON.stringify({ platforms }),
  });
}

export function listPosts(): Promise<{ posts: PostSummary[] }> {
  return request<{ posts: PostSummary[] }>("/posts");
}

export function getPost(filename: string): Promise<PostDetail> {
  return request<PostDetail>(`/posts/${encodeURIComponent(filename)}`);
}

export function updatePost(
  filename: string,
  title: string,
  content: string,
): Promise<PostDetail> {
  return request<PostDetail>(`/posts/${encodeURIComponent(filename)}`, {
    method: "PUT",
    body: JSON.stringify({ title, content }),
  });
}

export function deletePost(filename: string): Promise<void> {
  return request<void>(`/posts/${encodeURIComponent(filename)}`, {
    method: "DELETE",
  });
}
