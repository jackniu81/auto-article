import { useEffect, useState } from "react";

interface Props {
  topics: string[];
  busy: boolean;
  onSelect: (topic: string, extra: string) => Promise<void>;
  onRegenerate: (feedback: string) => Promise<void>;
}

export default function TopicStep({
  topics,
  busy,
  onSelect,
  onRegenerate,
}: Props) {
  const [selected, setSelected] = useState("");
  const [extra, setExtra] = useState("");

  // 换一批后选题列表会变，旧的选中项失效需要清空
  useEffect(() => {
    setSelected("");
  }, [topics]);

  const submit = () => {
    if (!selected || busy) return;
    void onSelect(selected, extra.trim());
  };

  const regenerate = () => {
    if (busy) return;
    void onRegenerate(extra.trim());
  };

  return (
    <div className="card">
      <h1>第二步：选一个选题</h1>
      {topics.length === 10 ? (
        <p className="hint">共 10 个选题，单选后点击「确定选题」。</p>
      ) : (
        <p className="notice">实际返回 {topics.length} 个选题（期望 10 个），仍可继续。</p>
      )}

      {topics.length === 0 ? (
        <p className="notice">这次没有拿到任何选题，请返回重新生成。</p>
      ) : (
        <ul className="topic-list">
          {topics.map((topic, index) => (
            <li key={`${index}-${topic}`}>
              <label className={`topic${selected === topic ? " selected" : ""}`}>
                <input
                  type="radio"
                  name="topic"
                  value={topic}
                  checked={selected === topic}
                  onChange={() => setSelected(topic)}
                  disabled={busy}
                />
                <span className="topic-index">{index + 1}</span>
                <span className="topic-text">{topic}</span>
              </label>
            </li>
          ))}
        </ul>
      )}

      <label className="field">
        <span>补充要求（可选）</span>
        <textarea
          className="textarea"
          rows={3}
          value={extra}
          placeholder="选题时作为写作要求；点「换一批」时作为重新生成的方向，例如：偏实战案例"
          onChange={(event) => setExtra(event.target.value)}
          disabled={busy}
        />
      </label>

      <div className="post-actions">
        <button
          className="primary"
          onClick={submit}
          disabled={busy || !selected}
        >
          {busy ? "正在写初稿…" : "确定选题"}
        </button>
        <button
          className="secondary"
          onClick={regenerate}
          disabled={busy}
        >
          {busy ? "处理中…" : "换一批选题"}
        </button>
      </div>
    </div>
  );
}
