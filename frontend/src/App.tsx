import { useState } from "react";

import {
  confirmArticle,
  createSession,
  getSessionState,
  regenerateTopics,
  selectTopic,
} from "./api/client";
import ArticleStep from "./components/ArticleStep";
import DoneStep from "./components/DoneStep";
import HintStep from "./components/HintStep";
import PostsPage from "./components/PostsPage";
import SessionsPage from "./components/SessionsPage";
import TopicStep from "./components/TopicStep";
import type { Page, SessionState } from "./types";

const STEP_LABEL = ["提示词", "选题", "初稿", "完成"];

function currentStep(page: Page): number {
  switch (page.name) {
    case "hint":
      return 0;
    case "topics":
      return 1;
    case "article":
      return 2;
    case "done":
      return 3;
    default:
      return -1;
  }
}

function readable(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function App() {
  const [page, setPage] = useState<Page>({ name: "hint" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const applyState = (threadId: string, state: SessionState) => {
    if (state.status === "interrupted") {
      if (state.step === "topics") {
        setPage({ name: "topics", threadId, topics: state.data.topics });
      } else {
        setPage({
          name: "article",
          threadId,
          title: state.data.title,
          content: state.data.content,
        });
      }
      return;
    }
    if (state.status === "completed") {
      setPage({ name: "done", threadId, filePath: state.data.file_path });
      return;
    }
    setError(state.message);
  };

  const handleStart = async (hint: string, template: string) => {
    setBusy(true);
    setError("");
    try {
      const { thread_id, state } = await createSession(hint, template);
      if (state.status === "error" || !thread_id) {
        setError(state.status === "error" ? state.message : "后端未返回会话 ID。");
        return;
      }
      applyState(thread_id, state);
    } catch (err) {
      setError(readable(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSelectTopic = async (topic: string, extra: string) => {
    if (page.name !== "topics") return;
    setBusy(true);
    setError("");
    try {
      applyState(page.threadId, await selectTopic(page.threadId, topic, extra));
    } catch (err) {
      setError(readable(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateTopics = async (feedback: string) => {
    if (page.name !== "topics") return;
    setBusy(true);
    setError("");
    try {
      applyState(
        page.threadId,
        await regenerateTopics(page.threadId, feedback),
      );
    } catch (err) {
      setError(readable(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmArticle = async (title: string, content: string) => {
    if (page.name !== "article") return;
    setBusy(true);
    setError("");
    try {
      applyState(page.threadId, await confirmArticle(page.threadId, title, content));
    } catch (err) {
      setError(readable(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResume = async (threadId: string) => {
    setBusy(true);
    setError("");
    try {
      applyState(threadId, await getSessionState(threadId));
    } catch (err) {
      setError(readable(err));
    } finally {
      setBusy(false);
    }
  };

  const restart = () => {
    setError("");
    setPage({ name: "hint" });
  };

  const active = currentStep(page);

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">文章半自动流水线</span>
        <ol className="steps">
          {STEP_LABEL.map((label, index) => (
            <li
              key={label}
              className={index === active ? "active" : index < active ? "done" : ""}
            >
              {index + 1}. {label}
            </li>
          ))}
        </ol>
        <span className="topbar-links">
          {page.name !== "sessions" && (
            <button
              className="nav-link"
              onClick={() => setPage({ name: "sessions" })}
            >
              会话记录
            </button>
          )}
          {page.name !== "posts" && (
            <button className="nav-link" onClick={() => setPage({ name: "posts" })}>
              历史文章
            </button>
          )}
        </span>
      </header>

      <main className="stage">
        {error && (
          <div className="error" role="alert">
            <span>{error}</span>
            <button className="link" onClick={() => setError("")}>
              关闭
            </button>
          </div>
        )}

        {page.name === "hint" && (
          <HintStep busy={busy} onStart={handleStart} />
        )}
        {page.name === "topics" && (
          <TopicStep
            key={`${page.threadId}:${page.topics.join("|")}`}
            topics={page.topics}
            busy={busy}
            onSelect={handleSelectTopic}
            onRegenerate={handleRegenerateTopics}
          />
        )}
        {page.name === "article" && (
          <ArticleStep
            key={page.threadId}
            initialTitle={page.title}
            initialContent={page.content}
            busy={busy}
            onConfirm={handleConfirmArticle}
          />
        )}
        {page.name === "done" && (
          <DoneStep
            filePath={page.filePath}
            threadId={page.threadId}
            onRestart={restart}
          />
        )}
        {page.name === "posts" && (
          <PostsPage onBack={() => setPage({ name: "hint" })} />
        )}
        {page.name === "sessions" && (
          <SessionsPage
            busy={busy}
            onResume={(threadId) => void handleResume(threadId)}
            onBack={() => setPage({ name: "hint" })}
          />
        )}
      </main>
    </div>
  );
}
