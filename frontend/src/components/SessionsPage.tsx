import { useEffect, useState } from "react";

import { listSessions } from "../api/client";
import type { SessionSummary } from "../types";

interface Props {
  busy: boolean;
  onResume: (threadId: string) => void;
  onBack: () => void;
}

function statusLabel(state: SessionSummary["state"]): string {
  if (state.status === "interrupted") {
    return state.step === "topics" ? "待选题" : "待确认初稿";
  }
  if (state.status === "completed") return "已完成";
  return "异常";
}

function statusClass(state: SessionSummary["state"]): string {
  if (state.status === "interrupted") return "session-badge pending";
  if (state.status === "completed") return "session-badge done";
  return "session-badge error";
}

function formatTime(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

export default function SessionsPage({ busy, onResume, onBack }: Props) {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    listSessions()
      .then((res) => setSessions(res.sessions))
      .catch((err) =>
        setError(err instanceof Error ? err.message : String(err)),
      );
  }, []);

  return (
    <div className="card">
      <h1>会话记录</h1>
      <p className="hint">
        所有历史会话按最近活动倒序排列，点击可回到当时的卡点继续。</p>

      {error && (
        <div className="error" role="alert">
          <span>{error}</span>
          <button className="link" onClick={() => setError("")}>
            关闭
          </button>
        </div>
      )}

      {sessions === null && !error && <p className="hint">加载中…</p>}
      {sessions?.length === 0 && <p className="notice">还没有会话记录。</p>}

      {sessions && sessions.length > 0 && (
        <ul className="topic-list">
          {sessions.map((s) => (
            <li key={s.thread_id}>
              <button
                className="topic post-item"
                onClick={() => onResume(s.thread_id)}
                disabled={busy}
              >
                <span className="topic-text">
                  {s.hint || "（无提示词）"}
                  <span className="topic-index">
                    {" "}
                    {formatTime(s.updated)} · {s.thread_id.slice(0, 8)}
                  </span>
                </span>
                <span className={statusClass(s.state)}>
                  {statusLabel(s.state)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <button className="primary" onClick={onBack} style={{ marginTop: 16 }}>
        返回
      </button>
    </div>
  );
}
