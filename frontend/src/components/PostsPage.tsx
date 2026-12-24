import { useEffect, useState } from "react";

import { getPost, listPosts } from "../api/client";
import type { PostDetail, PostSummary } from "../types";

interface Props {
  onBack: () => void;
}

export default function PostsPage({ onBack }: Props) {
  const [posts, setPosts] = useState<PostSummary[] | null>(null);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<PostDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  useEffect(() => {
    listPosts()
      .then((res) => setPosts(res.posts))
      .catch((err) =>
        setError(err instanceof Error ? err.message : String(err)),
      );
  }, []);

  const open = async (file: string) => {
    setLoadingDetail(true);
    setDetail(null);
    try {
      setDetail(await getPost(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDetail(false);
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

      {detail && (
        <div className="post-detail">
          <h2>{detail.title}</h2>
          <p className="hint">
            {detail.date} · {detail.file}
            {detail.tags.length > 0 && ` · 标签：${detail.tags.join("、")}`}
          </p>
          <pre className="post-content">{detail.content}</pre>
        </div>
      )}

      <button className="primary" onClick={onBack} style={{ marginTop: 16 }}>
        返回
      </button>
    </div>
  );
}
