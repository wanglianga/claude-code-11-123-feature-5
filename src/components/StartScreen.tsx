import { useRef } from 'react';
import type { StoryProject, StorySnapshot } from '../core/types';
import { exportProjectFile } from '../core/transfer';

interface Props {
  drafts: StoryProject[];
  snapshots: StorySnapshot[];
  onNew: () => void;
  onSample: () => void;
  onOpen: (p: StoryProject) => void;
  onDeleteDraft: (id: string) => void;
  onImport: (file: File) => void;
  onPlaySnapshot: (snapshotId: string) => void;
}

export default function StartScreen({
  drafts,
  snapshots,
  onNew,
  onSample,
  onOpen,
  onDeleteDraft,
  onImport,
  onPlaySnapshot,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', padding: '40px 24px' }} className="stack">
      <h1 style={{ marginBottom: 4 }}>分支工坊</h1>
      <p className="muted" style={{ fontSize: 14, marginTop: 0 }}>
        纯浏览器端的互动故事创作与试玩工具：声明式条件与效果、无脚本注入、IndexedDB
        本地存储、发布快照与玩家存档、可达性搜索验证。不依赖任何生成模型或远端服务。
      </p>

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="primary" onClick={onNew}>新建空白故事</button>
        <button onClick={onSample}>载入示例《雾灯塔》</button>
        <button onClick={() => fileRef.current?.click()}>导入工程 JSON</button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImport(f);
            e.target.value = '';
          }}
        />
      </div>

      <div className="card">
        <h3>本地草稿（{drafts.length}）</h3>
        {drafts.length === 0 && <p className="muted">还没有草稿。</p>}
        {drafts.map((d) => (
          <div key={d.id} className="flex-between" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
            <div>
              <strong>{d.title || '未命名故事'}</strong>
              <span className="muted"> · {d.scenes.length} 个场景 · 更新于 {new Date(d.updatedAt).toLocaleString()}</span>
            </div>
            <div className="row" style={{ flex: '0 0 auto' }}>
              <button className="small-btn" onClick={() => onOpen(d)}>编辑</button>
              <button className="small-btn" onClick={() => exportProjectFile(d)}>导出 JSON</button>
              <button className="small-btn danger" onClick={() => onDeleteDraft(d.id)}>删除</button>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <h3>已发布作品快照（{snapshots.length}）</h3>
        {snapshots.length === 0 && <p className="muted">还没有发布过作品。</p>}
        {snapshots.map((s) => (
          <div key={s.snapshotId} className="flex-between" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
            <div>
              <strong>{s.title}</strong>
              <span className="muted">
                {' '}· v{s.version} · {s.project.scenes.length} 场景 · {new Date(s.publishedAt).toLocaleString()}
              </span>
              <div className="mono muted">快照 {s.snapshotId} · 内容哈希 {s.contentHash}</div>
            </div>
            <button className="small-btn primary" style={{ flex: '0 0 auto' }} onClick={() => onPlaySnapshot(s.snapshotId)}>
              玩家进入
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
