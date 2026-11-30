import { useEffect, useMemo, useState } from 'react';
import type {
  PlayStep,
  RouteStep,
  SaveSlot,
  StorySnapshot,
  StoryState,
} from '../core/types';
import {
  applyChoice,
  availableChoices,
  getScene,
  initialState,
} from '../core/engine';
import { conditionToText } from '../core/condition';
import { createSave, verifySaveBinding } from '../core/transfer';
import { deleteSave, listSavesOfSnapshot, putSave } from '../db/storage';
import { useToast } from '../state/toast';

interface ReplayPayload {
  snapshotId: string;
  route: RouteStep[];
}

interface Props {
  snapshots: StorySnapshot[];
  projectId: string;
  activeSnapshot: StorySnapshot | null;
  replay: ReplayPayload | null;
  onSelectSnapshot: (snapshotId: string) => void;
  onClearReplay: () => void;
  onOpenMigration: () => void;
}

export default function PlayerView({
  snapshots,
  projectId,
  activeSnapshot,
  replay,
  onSelectSnapshot,
  onClearReplay,
  onOpenMigration,
}: Props) {
  const toast = useToast();
  const mine = snapshots.filter((s) => s.projectId === projectId);
  const [state, setState] = useState<StoryState | null>(null);
  const [history, setHistory] = useState<PlayStep[]>([]);
  const [saves, setSaves] = useState<SaveSlot[]>([]);
  const [replayIndex, setReplayIndex] = useState<number | null>(null);

  // 切换快照或进入回放时重置玩家状态；玩家全程跑在快照上，与草稿隔离
  useEffect(() => {
    if (activeSnapshot) {
      setState(initialState(activeSnapshot.project));
      setHistory([]);
      setReplayIndex(replay ? 0 : null);
    } else {
      setState(null);
      setReplayIndex(null);
    }
  }, [activeSnapshot?.snapshotId, replay]);

  useEffect(() => {
    if (activeSnapshot) {
      listSavesOfSnapshot(activeSnapshot.snapshotId).then(setSaves).catch(() => undefined);
    } else {
      setSaves([]);
    }
  }, [activeSnapshot?.snapshotId]);

  const scene = useMemo(
    () => (activeSnapshot && state ? getScene(activeSnapshot.project, state.sceneId) : null),
    [activeSnapshot, state],
  );

  if (mine.length === 0) {
    return (
      <div className="player-center">
        <div className="card">
          <h3>还没有可玩的发布作品</h3>
          <p className="muted">请先在「发布与作品」页通过校验并发布一个不可变快照。玩家只能进入快照，不能直接玩草稿。</p>
        </div>
      </div>
    );
  }

  if (!activeSnapshot || !state || !scene) {
    return (
      <div className="player-center">
        <div className="card">
          <h3>选择要进入的作品快照</h3>
          {mine.map((s) => (
            <div key={s.snapshotId} className="flex-between" style={{ padding: '8px 0' }}>
              <span>{s.title} · v{s.version}</span>
              <button className="small-btn primary" onClick={() => onSelectSnapshot(s.snapshotId)}>进入</button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const project = activeSnapshot.project;
  const choices = availableChoices(project, state);
  const inReplay = replay !== null && replayIndex !== null;

  const choose = (choiceId: string) => {
    try {
      const { state: next, step } = applyChoice(project, state, choiceId);
      setState(next);
      setHistory((h) => [...h, step]);
      if (inReplay) setReplayIndex((i) => (i === null ? null : i + 1));
    } catch (err) {
      toast(`该选择无法执行：${(err as Error).message}`, 'err');
    }
  };

  const restart = () => {
    setState(initialState(project));
    setHistory([]);
    setReplayIndex(replay ? 0 : null);
  };

  const doSave = () => {
    const save = createSave(activeSnapshot, state, history, `存档 ${new Date().toLocaleString()}`, new Date().toISOString());
    putSave(save)
      .then(() => listSavesOfSnapshot(activeSnapshot.snapshotId).then(setSaves))
      .then(() => toast('进度已保存，存档绑定当前快照与完整玩家状态', 'ok'))
      .catch((e) => toast(`存档失败：${String(e)}`, 'err'));
  };

  const loadSave = (save: SaveSlot) => {
    if (!verifySaveBinding(save, activeSnapshot)) {
      toast('存档与当前快照不匹配（快照 id 或内容哈希不一致），拒绝读取', 'err');
      return;
    }
    setState(structuredClone(save.state));
    setHistory(structuredClone(save.history));
    setReplayIndex(null);
    toast('存档已读取', 'ok');
  };

  const removeSave = (saveId: string) => {
    deleteSave(saveId).then(() => listSavesOfSnapshot(activeSnapshot.snapshotId).then(setSaves));
  };

  const replayStep: RouteStep | null =
    inReplay && replayIndex! < replay.route.length ? replay.route[replayIndex!] : null;

  return (
    <div className="workspace">
      <div className="player-center" style={{ flex: 1 }}>
        <div className="flex-between">
          <div>
            <strong>{activeSnapshot.title}</strong>
            <span className="muted"> · v{activeSnapshot.version} · 快照 {activeSnapshot.snapshotId.slice(-8)}</span>
          </div>
          <div className="row" style={{ flex: '0 0 auto' }}>
            <select
              className="fixed"
              style={{ width: 200 }}
              value={activeSnapshot.snapshotId}
              onChange={(e) => onSelectSnapshot(e.target.value)}
              aria-label="切换快照"
            >
              {mine.map((s) => (
                <option key={s.snapshotId} value={s.snapshotId}>{s.title} v{s.version}</option>
              ))}
            </select>
            <button className="small-btn" onClick={restart}>重新开始</button>
            <button className="small-btn" onClick={doSave}>保存进度</button>
            <button className="small-btn primary" onClick={onOpenMigration}>版本迁移</button>
            {replay && (
              <button className="small-btn danger" onClick={onClearReplay}>退出回放</button>
            )}
          </div>
        </div>

        {inReplay && (
          <div className="card" style={{ background: '#eff6ff' }}>
            <strong>验证路线回放模式</strong>
            <span className="muted"> · 第 {Math.min(replayIndex! + 1, replay.route.length)} / {replay.route.length} 步，按验证出的最少路线逐步播放，每步展示条件与效果。</span>
          </div>
        )}

        <div className="card">
          <div className="flex-between">
            <h3 style={{ margin: 0 }} data-testid="player-scene-title">
              {scene.title}{scene.ending && <span className="pill warn" style={{ marginLeft: 8 }}>结局</span>}
            </h3>
            <span className="muted">已走 {history.length} 步</span>
          </div>
          <p className="scene-text">{scene.text}</p>

          <label>背包</label>
          <div className="bag">
            {project.items.map((item) => (
              <span key={item.id} className="item">
                {item.name}：{state.inventory[item.id] ?? 0} / {item.max}
              </span>
            ))}
            {project.items.length === 0 && <span className="muted">本作品没有物品</span>}
          </div>
          <label style={{ marginTop: 10 }}>标记</label>
          <div className="flags">
            {project.flags.length === 0 && <span className="muted">本作品没有标记</span>}
            {project.flags.map((f) =>
              state.flags.includes(f.id) ? (
                <span key={f.id} className="flag-on" style={{ marginRight: 6 }}>{f.name}：真</span>
              ) : (
                <span key={f.id} className="item" style={{ marginRight: 6 }}>{f.name}：假</span>
              ),
            )}
          </div>
        </div>

        <div className="card">
          <h3>{scene.ending ? '故事到此结束' : '你的选择'}</h3>
          {scene.ending ? (
            <p className="muted">结局场景不再提供可执行选择。可重新开始或读取存档。</p>
          ) : inReplay && replayStep ? (
            <div className="stack">
              <button className="primary choice-btn" onClick={() => choose(replayStep.choiceId)}>
                <span>▶ 回放第 {replayIndex! + 1} 步：{replayStep.choiceText}</span>
                <span className="cond">条件：{replayStep.conditionText ?? '无条件（恒成立）'}</span>
                <span className="cond">效果：{replayStep.effectTexts.length > 0 ? replayStep.effectTexts.join('；') : '无'}</span>
              </button>
              {choices.length > 1 && (
                <p className="muted">回放中也可改点其他可选项；继续按上方按钮则保持验证路线。</p>
              )}
            </div>
          ) : (
            <div className="stack">
              {choices.length === 0 && <p className="muted">当前状态没有任何条件成立的选项（非结局场景下这通常意味着被卡死）。</p>}
              {choices.map((c) => (
                <button key={c.id} className="choice-btn" onClick={() => choose(c.id)}>
                  <span>{c.text}</span>
                  {c.condition && <span className="cond">显示条件：{conditionToText(c.condition)}</span>}
                </button>
              ))}
            </div>
          )}
          {inReplay && replayIndex! >= replay.route.length && (
            <div className="pill ok" style={{ marginTop: 8 }}>路线回放完毕，已到达验证的目标结局。</div>
          )}
        </div>

        {history.length > 0 && (
          <div className="card">
            <h3>本段历程</h3>
            {history.map((step, idx) => (
              <div className="route-step" key={idx}>
                <strong>第 {idx + 1} 步</strong>：{step.choiceText}
                <div className="muted">条件（按旧状态判断）：{step.conditionText ?? '无条件'} · 效果：{step.effectTexts.join('；') || '无'}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="side-stack">
        <div className="card">
          <h3>存档（{saves.length}）</h3>
          <p className="muted">存档绑定快照 id、作品 id 与内容哈希；换快照或快照内容变化都会被拒绝读取。</p>
          {saves.length === 0 && <p className="muted">还没有存档。</p>}
          {saves.map((save) => {
            const valid = verifySaveBinding(save, activeSnapshot);
            const prov = save.migratedFrom;
            return (
              <div key={save.saveId} className="choice-item" style={{ marginBottom: 8 }}>
                <div className="flex-between">
                  <strong>{save.label}</strong>
                  <span className={`pill ${valid ? 'ok' : 'err'}`}>{valid ? '绑定匹配' : '快照不匹配'}</span>
                </div>
                <div className="muted">
                  场景：{getScene(project, save.state.sceneId)?.title ?? save.state.sceneId} · 步数 {save.history.length}
                </div>
                <div className="muted">{new Date(save.savedAt).toLocaleString()}</div>
                {prov && (
                  <div className="card" style={{ marginTop: 6, background: '#eff6ff' }}>
                    <div className="muted">
                      <strong>迁移来源</strong>：v{prov.sourceVersion} → v{prov.targetVersion} ·
                      合同 {prov.contractId.slice(-8)} ·
                      方式：{prov.method === 'direct' ? '直接转换' : '选择重放'}
                      {prov.method === 'replay' ? `（成功重放 ${prov.replayedSteps} 步）` : ''}
                    </div>
                    <div className="muted" style={{ marginTop: 4 }}>
                      核对哈希：旧档 {prov.sourceSaveContentHash} / 新发布 {prov.targetContentHash} ·
                      幂等键 {prov.idempotencyKey}
                    </div>
                    {prov.changes.slice(0, 6).map((c, i) => (
                      <div key={i} className="muted" style={{ fontSize: 12 }}>
                        · {c.label}：{c.oldValue} → {c.newValue}（{c.basis}）
                      </div>
                    ))}
                    {prov.changes.length > 6 && <div className="muted">…另有 {prov.changes.length - 6} 项差异</div>}
                    {prov.conflictMessages.length > 0 && (
                      <div className="muted" style={{ color: 'var(--danger)' }}>
                        未迁移原因：{prov.conflictMessages.join('；')}
                      </div>
                    )}
                  </div>
                )}
                <div className="row" style={{ marginTop: 6 }}>
                  <button className="small-btn primary" disabled={!valid} onClick={() => loadSave(save)}>读取</button>
                  <button className="small-btn danger" onClick={() => removeSave(save.saveId)}>删除</button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
