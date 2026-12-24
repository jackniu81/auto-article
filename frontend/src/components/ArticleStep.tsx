import { useState } from "react";

import MarkdownPreview from "./MarkdownPreview";

interface Props {
  initialTitle: string;
  initialContent: string;
  busy: boolean;
  onConfirm: (title: string, content: string) => Promise<void>;
}

export default function ArticleStep({
  initialTitle,
  initialContent,
  busy,
  onConfirm,
}: Props) {
  const [title, setTitle] = useState(initialTitle);
  const [content, setContent] = useState(initialContent);
  const [preview, setPreview] = useState(false);

  const submit = () => {
    if (busy) return;
    void onConfirm(title.trim(), content);
  };

  return (
    <div className="card wide">
      <h1>第三步：检查并编辑初稿</h1>
      <p className="hint">
        标题和正文都可以直接改，确认后保存为 Hexo 格式 Markdown。标题留空会自动使用第一个选题。
      </p>

      <label className="field">
        <span>标题</span>
        <input
          className="input"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="留空则使用第一个选题作为标题"
          disabled={busy}
        />
      </label>

      <div className="field">
        <div className="md-tabs">
          <span>正文（Markdown，{content.length} 字符）</span>
          <span className="md-tabs-buttons">
            <button
              type="button"
              className={`md-tab${preview ? "" : " active"}`}
              onClick={() => setPreview(false)}
            >
              编辑
            </button>
            <button
              type="button"
              className={`md-tab${preview ? " active" : ""}`}
              onClick={() => setPreview(true)}
            >
              预览
            </button>
          </span>
        </div>
        {preview ? (
          <div className="markdown-body markdown-preview">
            <MarkdownPreview content={content} />
          </div>
        ) : (
          <textarea
            className="textarea article-body"
            value={content}
            rows={22}
            onChange={(event) => setContent(event.target.value)}
            disabled={busy}
          />
        )}
      </div>

      <button className="primary" onClick={submit} disabled={busy || !content.trim()}>
        {busy ? "正在保存…" : "确认并保存"}
      </button>
    </div>
  );
}
