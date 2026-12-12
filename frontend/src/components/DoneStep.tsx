interface Props {
  filePath: string;
  onRestart: () => void;
}

export default function DoneStep({ filePath, onRestart }: Props) {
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

      <button className="primary" onClick={onRestart}>
        重新开始
      </button>
    </div>
  );
}
