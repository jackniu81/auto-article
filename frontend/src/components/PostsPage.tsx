import { useEffect, useState } from "react";

import { deletePost, getPost, listPosts, updatePost } from "../api/client";
import MarkdownPreview from "./MarkdownPreview";
import type { PostDetail, PostSummary } from "../types";

interface Props {
  onBack: () => void;
}

export default function PostsPage({ onBack }: Props) {
  const [posts, setPosts] = useState<PostSummary[] | null>(null);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<PostDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [saving, setSaving] = useState(false);

  const refreshList = () =>
    listPosts()
      .then((res) => setPosts(res.posts))
      .catch((err) =>
        setError(err instanceof Error ? err.message : String(err)),
      );

  useEffect(() => {
    void refreshList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = async (file: string) => {
    setLoadingDetail(true);
    setDetail(null);
    setEditing(false);
    try {
      setDetail(await getPost(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDetail(false);
    }
  };

  const startEdit = () => {
    if (!detail) return;
    setEditTitle(detail.title);
    setEditContent(detail.content);
    setEditing(true);
  };

  const save = async () => {
    if (!detail || saving) return;
    setSaving(true);
    try {
      const updated = await updatePost(
        detail.file,
        editTitle.trim(),
        editContent,
      );
      setDetail(updated);
      setEditing(false);
      void refreshList();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!detail) return;
    if (!window.confirm(`确定删除《${detail.title}》吗？此操作不可恢复。`)) {
      return;
    }
    try {
      await deletePost(detail.file);
      setDetail(null);
      setEditing(false);
      void refreshList();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="card">
      <h1>历史文章</h1>
      <p className="hint">backend/posts 下已保存的 Hexo 文章，按修改时间倒序。</p>

      {error && (
        <div className="error" role="alert">
          <span>{error}</span>
          <button className="link" onClick={() => setError("")}>
            关闭
          </button>
        </div>
      )}

      {posts === null && !error && <p className="hint">加载中…</p>}
      {posts?.length === 0 && <p className="notice">还没有保存过文章。</p>}

      {posts && posts.length > 0 && (
        <ul className="topic-list">
          {posts.map((p) => (
            <li key={p.file}>
              <button
                className={`topic post-item${detail?.file === p.file ? " selected" : ""}`}
                onClick={() => void open(p.file)}
                disabled={loadingDetail}
              >
                <span className="topic-text">
                  {p.title}
                  <span className="topic-index">
                    {" "}
                    {p.date} · {p.file}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {loadingDetail && <p className="hint">正在读取正文…</p>}

      {detail && !editing && (
        <div className="post-detail">
          <h2>{detail.title}</h2>
          <p className="hint">
            {detail.date} · {detail.file}
            {detail.tags.length > 0 && ` · 标签：${detail.tags.join("、")}`}
          </p>
          <div className="post-content markdown-body">
            <MarkdownPreview content={detail.content} />
          </div>
          <div className="post-actions">
            <button className="primary" onClick={startEdit}>
              编辑
            </button>
            <button className="link" onClick={() => void remove()}>
              删除
            </button>
          </div>
        </div>
      )}

      {detail && editing && (
        <div className="post-detail">
          <label className="field">
            <span>标题</span>
            <input
              className="input"
              value={editTitle}
              onChange={(event) => setEditTitle(event.target.value)}
              disabled={saving}
            />
          </label>
          <label className="field">
            <span>正文（Markdown，{editContent.length} 字符）</span>
            <textarea
              className="textarea article-body"
              value={editContent}
              rows={20}
              onChange={(event) => setEditContent(event.target.value)}
              disabled={saving}
            />
          </label>
          <div className="post-actions">
            <button
              className="primary"
              onClick={() => void save()}
              disabled={saving || !editContent.trim()}
            >
              {saving ? "正在保存…" : "保存修改"}
            </button>
            <button
              className="nav-link"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              取消
            </button>
          </div>
        </div>
      )}

      <button className="primary" onClick={onBack} style={{ marginTop: 16 }}>
        返回
      </button>
    </div>
  );
}
