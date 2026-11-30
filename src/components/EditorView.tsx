import { useRef, useState } from 'react';
import type { StoryProject } from '../core/types';
import { emptyScene, emptyChoice } from '../state/projectFactory';
import { exportProjectFile, importProjectFromText } from '../core/transfer';
import GraphCanvas from './GraphCanvas';
import SceneInspector from './SceneInspector';
import DeclarationsInspector from './DeclarationsInspector';
import ValidationPanel from './ValidationPanel';
import { useToast } from '../state/toast';

type InspectorTab = 'scene' | 'decl' | 'check';

interface Props {
  project: StoryProject;
  onChange: (next: StoryProject) => void;
  onPublish: () => void;
}

export default function EditorView({ project, onChange, onPublish }: Props) {
  const toast = useToast();
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    project.startSceneId ?? project.scenes[0]?.id ?? null,
  );
  const [selectedChoiceId, setSelectedChoiceId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('scene');
  const importRef = useRef<HTMLInputElement>(null);

  const selectedScene = project.scenes.find((s) => s.id === selectedSceneId) ?? null;
  const selectedChoiceKey =
    selectedSceneId && selectedChoiceId ? `${selectedSceneId}/${selectedChoiceId}` : null;

  const addScene = () => {
    const scene = emptyScene(120 + Math.random() * 480, 120 + Math.random() * 300);
    onChange({ ...project, scenes: [...project.scenes, scene], updatedAt: new Date().toISOString() });
    setSelectedSceneId(scene.id);
    setSelectedChoiceId(null);
    setInspectorTab('scene');
  };

  const moveScene = (sceneId: string, x: number, y: number) => {
    onChange({
      ...project,
      scenes: project.scenes.map((s) => (s.id === sceneId ? { ...s, x, y } : s)),
    });
  };

  const linkScenes = (fromSceneId: string, toSceneId: string) => {
    const choice = emptyChoice(toSceneId);
    const target = project.scenes.find((s) => s.id === toSceneId);
    choice.text = `前往「${target?.title ?? toSceneId}」`;
    onChange({
      ...project,
      scenes: project.scenes.map((s) =>
        s.id === fromSceneId ? { ...s, choices: [...s.choices, choice] } : s,
      ),
      updatedAt: new Date().toISOString(),
    });
    setSelectedSceneId(fromSceneId);
    setSelectedChoiceId(choice.id);
    setInspectorTab('scene');
    toast('已建立连线，可在右侧编辑条件与效果', 'ok');
  };

  const handleImport = async (file: File) => {
    const text = await file.text();
    const outcome = importProjectFromText(text);
    if (!outcome.ok || !outcome.project) {
      toast(`导入被拒绝：${outcome.shapeErrors.join('；')}`, 'err');
      return;
    }
    onChange(outcome.project);
    setSelectedSceneId(outcome.project.startSceneId ?? outcome.project.scenes[0]?.id ?? null);
    setSelectedChoiceId(null);
    toast(
      outcome.referenceIssues.length > 0
        ? `已载入，发现 ${outcome.referenceIssues.length} 个待修问题`
        : '工程已导入',
      outcome.referenceIssues.length > 0 ? 'err' : 'ok',
    );
  };

  const locate = (sceneId?: string, choiceId?: string) => {
    if (sceneId) {
      setSelectedSceneId(sceneId);
      setSelectedChoiceId(choiceId ?? null);
      setInspectorTab('scene');
    }
  };

  return (
    <div className="workspace">
      <div className="canvas-wrap">
        <div style={{ position: 'sticky', top: 0, zIndex: 5, padding: 10, display: 'flex', gap: 8 }}>
          <button className="small-btn primary" onClick={addScene}>+ 新场景</button>
          <button className="small-btn" onClick={() => exportProjectFile(project)}>导出工程 JSON</button>
          <button className="small-btn" onClick={() => importRef.current?.click()}>导入工程 JSON</button>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImport(f);
              e.target.value = '';
            }}
          />
          <span className="muted" style={{ alignSelf: 'center' }}>
            拖圆点连线 · 拖节点移动 · 点节点或连线在右侧编辑
          </span>
        </div>
        <GraphCanvas
          project={project}
          selectedSceneId={selectedSceneId}
          selectedChoiceKey={selectedChoiceKey}
          onSelectScene={(id) => {
            setSelectedSceneId(id);
            setSelectedChoiceId(null);
          }}
          onSelectChoice={(sceneId, choiceId) => {
            setSelectedSceneId(sceneId);
            setSelectedChoiceId(choiceId);
            setInspectorTab('scene');
          }}
          onMoveScene={moveScene}
          onLink={linkScenes}
        />
      </div>

      <div className="inspector">
        <div className="tabs" style={{ padding: 0, borderBottom: '1px solid var(--border)' }}>
          <button className={inspectorTab === 'scene' ? 'active' : ''} onClick={() => setInspectorTab('scene')}>
            场景与选择
          </button>
          <button className={inspectorTab === 'decl' ? 'active' : ''} onClick={() => setInspectorTab('decl')}>
            物品与标记
          </button>
          <button className={inspectorTab === 'check' ? 'active' : ''} onClick={() => setInspectorTab('check')}>
            校验发布
          </button>
        </div>

        {inspectorTab === 'scene' &&
          (selectedScene ? (
            <SceneInspector
              project={project}
              scene={selectedScene}
              selectedChoiceId={selectedChoiceId}
              onSelectChoice={setSelectedChoiceId}
              onChange={onChange}
            />
          ) : (
            <p className="muted">请在画布上选择一个场景。</p>
          ))}
        {inspectorTab === 'decl' && <DeclarationsInspector project={project} onChange={onChange} />}
        {inspectorTab === 'check' && <ValidationPanel project={project} onPublish={onPublish} onLocate={locate} />}
      </div>
    </div>
  );
}
