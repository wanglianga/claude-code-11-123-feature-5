import type { MigrationContract, StoryProject, StorySnapshot } from '../core/types';
import { contentHash } from '../core/hash';
import { exportProjectFile } from '../core/transfer';
import MigrationContractEditor from './MigrationContractEditor';

interface Props {
  project: StoryProject;
  snapshots: StorySnapshot[];
  contracts: MigrationContract[];
  onPublish: () => void;
  onPlay: (snapshotId: string) => void;
  onSaveContract: (contract: MigrationContract) => void;
  onDeleteContract: (contractId: string) => void;
}

export default function PublishView({
  project,
  snapshots,
  contracts,
  onPublish,
  onPlay,
  onSaveContract,
  onDeleteContract,
}: Props) {
  const mine = snapshots.filter((s) => s.projectId === project.id);
  const myContracts = contracts.filter((c) => c.projectId === project.id);
  const draftHash = contentHash(project);

  return (
    <div className="full-height" style={{ maxWidth: 880, margin: '0 auto', width: '100%' }}>
      <div className="card">
        <h3>发布机制</h3>
        <p className="muted">
          发布时会把当前草稿深拷贝冻结为<strong>不可变快照</strong>，单独存入 IndexedDB。
          之后继续修改草稿不会影响任何已发布作品，也不会影响玩家存档；存档同时绑定快照 id 与内容哈希。
        </p>
        <div className="row">
          <button className="primary" onClick={onPublish}>发布新快照（版本号自动 +1）</button>
          <button onClick={() => exportProjectFile(project)}>导出工程 JSON（可在新浏览器存储重新打开）</button>
        </div>
        <div className="mono muted" style={{ marginTop: 8 }}>当前草稿内容哈希：{draftHash}</div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h3>本作品的已发布快照（{mine.length}）</h3>
        {mine.length === 0 && <p className="muted">尚未发布。</p>}
        {mine.map((s) => {
          const dirty = s.contentHash !== draftHash;
          return (
            <div key={s.snapshotId} className="card" style={{ marginBottom: 10, background: '#fff' }}>
              <div className="flex-between">
                <div>
                  <strong>{s.title} · v{s.version}</strong>
                  <span className={`pill ${dirty ? 'warn' : 'ok'}`} style={{ marginLeft: 8 }}>
                    {dirty ? '草稿已改动，快照保持旧内容' : '与当前草稿内容一致'}
                  </span>
                </div>
                <button className="small-btn primary" style={{ flex: '0 0 auto' }} onClick={() => onPlay(s.snapshotId)}>
                  玩家进入
                </button>
              </div>
              <div className="kv" style={{ marginTop: 8 }}>
                <span className="k">发布时间</span><span>{new Date(s.publishedAt).toLocaleString()}</span>
                <span className="k">快照 ID</span><span className="mono">{s.snapshotId}</span>
                <span className="k">内容哈希</span><span className="mono">{s.contentHash}</span>
                <span className="k">规模</span><span>{s.project.scenes.length} 场景 · {s.project.items.length} 物品 · {s.project.flags.length} 标记</span>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ marginTop: 14 }}>
        <MigrationContractEditor
          projectId={project.id}
          snapshots={snapshots}
          contracts={myContracts}
          onSave={onSaveContract}
          onDelete={onDeleteContract}
        />
      </div>
    </div>
  );
}
