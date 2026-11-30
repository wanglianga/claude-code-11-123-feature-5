import { useMemo } from 'react';
import type { StoryProject, ValidationIssue } from '../core/types';
import { hasBlockingErrors, validateProject } from '../core/validation';

interface Props {
  project: StoryProject;
  onPublish: () => void;
  onLocate: (sceneId?: string, choiceId?: string) => void;
}

export default function ValidationPanel({ project, onPublish, onLocate }: Props) {
  const issues = useMemo(() => validateProject(project), [project]);
  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warning');
  const blocked = hasBlockingErrors(issues);

  const group = (list: ValidationIssue[]) => (
    <div>
      {list.map((issue, idx) => (
        <div
          key={`${issue.code}-${idx}`}
          className={`issue ${issue.level}`}
          onClick={() => issue.sceneId && onLocate(issue.sceneId, issue.choiceId)}
          style={{ cursor: issue.sceneId ? 'pointer' : 'default' }}
        >
          <strong>[{issue.code}]</strong> {issue.message}
          {issue.sceneId && <span className="muted">（点击定位到场景）</span>}
        </div>
      ))}
    </div>
  );

  return (
    <div className="card">
      <div className="flex-between">
        <h3 style={{ margin: 0 }}>发布前校验</h3>
        <span className={`pill ${blocked ? 'err' : 'ok'}`}>
          {blocked ? `${errors.length} 个错误阻止发布` : '校验通过，可发布'}
        </span>
      </div>
      <p className="muted">
        覆盖悬空场景 / 悬空连线、未知物品与标记、非法表达式、数量上限与初值、同次选择标记冲突等。未解决的错误不会被伪装通过。
      </p>
      {errors.length > 0 && (
        <>
          <strong className="pill err">错误 {errors.length}</strong>
          <div style={{ marginTop: 6 }}>{group(errors)}</div>
        </>
      )}
      {warnings.length > 0 && (
        <>
          <strong className="pill warn" style={{ marginTop: 10 }}>警告 {warnings.length}</strong>
          <div style={{ marginTop: 6 }}>{group(warnings)}</div>
        </>
      )}
      {issues.length === 0 && <div className="issue" style={{ background: '#f0fdf4', border: '1px solid #bbf7d0' }}>没有发现任何问题。</div>}
      <hr />
      <button className="primary" disabled={blocked} onClick={onPublish}>
        {blocked ? '存在错误，无法发布' : '发布不可变快照'}
      </button>
    </div>
  );
}
