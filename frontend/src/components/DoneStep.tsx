import { useEffect, useState } from "react";

import { getPublishPlatforms, publishSession } from "../api/client";
import type { PlatformInfo, PublishPlatformResult } from "../types";

interface Props {
  filePath: string;
  threadId: string;
  onRestart: () => void;
}

export default function DoneStep({ filePath, threadId, onRestart }: Props) {
  const [platforms, setPlatforms] = useState<PlatformInfo[]>([]);
  const [platformError, setPlatformError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [publishing, setPublishing] = useState(false);
  const [results, setResults] = useState<PublishPlatformResult[] | null>(null);
  const [publishError, setPublishError] = useState("");

  useEffect(() => {
    let cancelled = false;
    getPublishPlatforms()
      .then((res) => {
        if (cancelled) return;
        if (res.status === "error" || !res.platforms) {
          setPlatformError(res.message || "无法获取平台列表。");
          return;
        }
        const list = res.platforms;
        setPlatforms(list);
        setSelected(
          new Set(
            list
              .filter((p) => p.isAuthenticated !== false)
              .map((p) => p.id),
          ),
        );
      })
      .catch((err) => {
        if (!cancelled) {
          setPlatformError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const publish = async () => {
    if (publishing || selected.size === 0) return;
    setPublishing(true);
    setPublishError("");
    setResults(null);
    try {
      const res = await publishSession(threadId, [...selected]);
      if (res.status !== "ok" || !res.result) {
        setPublishError(res.message || "发布失败。");
        return;
      }
      setResults(res.result.results || []);
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : String(err));
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="card">
      <h1>完成</h1>
      <p className="hint">
        文章已按 Hexo 格式保存，包含 YAML front matter（title / date / tags / categories）。
      </p>

      <div className="path-box">
        <span className="path-label">已保存到：</span>
        <code className="path-value">{filePath}</code>
      </div>

      <h2 className="publish-title">同步到平台（Wechatsync，保存为草稿）</h2>
      {platformError ? (
        <p className="notice">
          {platformError}（需要先安装并运行 @wechatsync/cli 和 Chrome 扩展）
        </p>
      ) : platforms.length === 0 ? (
        <p className="hint">正在获取平台列表…</p>
      ) : (
        <>
          <ul className="topic-list">
            {platforms.map((p) => (
              <li key={p.id}>
                <label className={`topic${selected.has(p.id) ? " selected" : ""}`}>
                  <input
                    type="checkbox"
                    checked={selected.has(p.id)}
                    onChange={() => toggle(p.id)}
                    disabled={publishing}
                  />
                  <span className="topic-text">
                    {p.name}
                    {p.isAuthenticated === false && (
                      <span className="topic-index">（未登录）</span>
                    )}
                    {p.username && (
                      <span className="topic-index"> @{p.username}</span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <button
            className="primary"
            onClick={() => void publish()}
            disabled={publishing || selected.size === 0}
          >
            {publishing ? "正在同步…" : `同步到 ${selected.size} 个平台`}
          </button>
        </>
      )}

      {publishError && (
        <div className="error" role="alert" style={{ marginTop: 12 }}>
          <span>{publishError}</span>
        </div>
      )}

      {results && (
        <ul className="topic-list" style={{ marginTop: 12 }}>
          {results.map((r, i) => (
            <li key={`${r.platform ?? i}-${i}`}>
              <div className="topic">
                <span className="topic-index">{r.success ? "✓" : "✗"}</span>
                <span className="topic-text">
                  {r.platform}
                  {r.draftOnly ? "（草稿）" : ""}
                  {r.success && r.postUrl ? (
                    <>
                      {" — "}
                      <a href={r.postUrl} target="_blank" rel="noreferrer">
                        查看
                      </a>
                    </>
                  ) : null}
                  {!r.success && r.error ? ` — ${r.error}` : null}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      <button className="primary" onClick={onRestart} style={{ marginTop: 16 }}>
        重新开始
      </button>
    </div>
  );
}
