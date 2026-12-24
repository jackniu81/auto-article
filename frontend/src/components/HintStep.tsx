import { useEffect, useState } from "react";

import { getLastHint, listTemplates } from "../api/client";
import type { ArticleTemplate } from "../types";

interface Props {
  busy: boolean;
  onStart: (hint: string, template: string) => Promise<void>;
}

export default function HintStep({ busy, onStart }: Props) {
  const [hint, setHint] = useState("");
  const [template, setTemplate] = useState("default");
  const [templates, setTemplates] = useState<ArticleTemplate[]>([]);
  const [loading, setLoading] = useState(true);

  // 回填上次提示词与模板列表；失败不阻塞流程
  useEffect(() => {
    let alive = true;
    getLastHint()
      .then((res) => {
        if (alive) setHint(res.hint);
      })
      .catch(() => undefined);
    listTemplates()
      .then((res) => {
        if (alive) setTemplates(res.templates);
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = hint.trim();
    if (!value || busy) return;
    void onStart(value, template);
  };

  return (
    <form className="card" onSubmit={submit}>
      <h1>第一步：告诉我你想写什么</h1>
      <p className="hint">
        输入创作方向，例如「LangGraph 的人工中断怎么用」。系统会联网搜索并给出 10 个选题。
      </p>
      <textarea
        className="textarea hint-input"
        value={hint}
        placeholder={loading ? "正在读取上次的提示词…" : "输入提示词…"}
        onChange={(event) => setHint(event.target.value)}
        rows={5}
        disabled={busy}
      />
      {templates.length > 0 && (
        <label className="field">
          <span>写作模板</span>
          <select
            className="input"
            value={template}
            onChange={(event) => setTemplate(event.target.value)}
            disabled={busy}
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <button className="primary" type="submit" disabled={busy || !hint.trim()}>
        {busy ? "正在搜索并生成选题…" : "生成选题"}
      </button>
    </form>
  );
}
