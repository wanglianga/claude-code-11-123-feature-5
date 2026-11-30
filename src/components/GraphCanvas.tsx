import { useRef, useState } from 'react';
import type { Choice, Scene, StoryProject } from '../core/types';

const NODE_W = 184;
const NODE_H = 96;

interface Props {
  project: StoryProject;
  selectedSceneId: string | null;
  selectedChoiceKey: string | null;
  onSelectScene: (sceneId: string) => void;
  onSelectChoice: (sceneId: string, choiceId: string) => void;
  onMoveScene: (sceneId: string, x: number, y: number) => void;
  onLink: (fromSceneId: string, toSceneId: string) => void;
}

interface LinkDrag {
  fromSceneId: string;
  x: number;
  y: number;
}

function anchors(source: Scene, target: Scene): { x1: number; y1: number; x2: number; y2: number } {
  const sy = source.y + NODE_H / 2;
  const ty = target.y + NODE_H / 2;
  if (target.x >= source.x) {
    return { x1: source.x + NODE_W, y1: sy, x2: target.x, y2: ty };
  }
  return { x1: source.x, y1: sy, x2: target.x + NODE_W, y2: ty };
}

function edgePath(source: Scene, target: Scene): string {
  if (source.id === target.id) {
    // 自环：节点上方的回环弧线
    const x = source.x + NODE_W / 2;
    const y = source.y;
    return `M ${x - 46} ${y} C ${x - 70} ${y - 70}, ${x + 70} ${y - 70}, ${x + 46} ${y}`;
  }
  const { x1, y1, x2, y2 } = anchors(source, target);
  const dx = Math.max(60, Math.abs(x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function edgeLabelPos(source: Scene, target: Scene): { x: number; y: number } {
  if (source.id === target.id) {
    return { x: source.x + NODE_W / 2, y: source.y - 46 };
  }
  const { x1, y1, x2, y2 } = anchors(source, target);
  return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 6 };
}

export default function GraphCanvas({
  project,
  selectedSceneId,
  selectedChoiceKey,
  onSelectScene,
  onSelectChoice,
  onMoveScene,
  onLink,
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ sceneId: string; dx: number; dy: number } | null>(null);
  const [linkDrag, setLinkDrag] = useState<LinkDrag | null>(null);

  const toSvgPoint = (e: React.PointerEvent): { x: number; y: number } => {
    const rect = svgRef.current!.getBoundingClientRect();
    return {
      x: e.clientX - rect.left + (svgRef.current!.parentElement?.scrollLeft ?? 0),
      y: e.clientY - rect.top + (svgRef.current!.parentElement?.scrollTop ?? 0),
    };
  };

  const sceneById = new Map(project.scenes.map((s) => [s.id, s]));
  const maxX = Math.max(1200, ...project.scenes.map((s) => s.x + NODE_W + 120));
  const maxY = Math.max(700, ...project.scenes.map((s) => s.y + NODE_H + 160));

  const onNodePointerDown = (e: React.PointerEvent, scene: Scene) => {
    e.stopPropagation();
    onSelectScene(scene.id);
    const p = toSvgPoint(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ sceneId: scene.id, dx: p.x - scene.x, dy: p.y - scene.y });
  };

  const onPortPointerDown = (e: React.PointerEvent, scene: Scene) => {
    e.stopPropagation();
    const p = toSvgPoint(e);
    setLinkDrag({ fromSceneId: scene.id, x: p.x, y: p.y });
  };

  const onSvgPointerMove = (e: React.PointerEvent) => {
    const p = toSvgPoint(e);
    if (drag) {
      onMoveScene(drag.sceneId, Math.max(0, p.x - drag.dx), Math.max(0, p.y - drag.dy));
    }
    if (linkDrag) setLinkDrag({ ...linkDrag, x: p.x, y: p.y });
  };

  const onSvgPointerUp = () => {
    setDrag(null);
    setLinkDrag(null);
  };

  const onNodePointerUp = (scene: Scene) => {
    if (linkDrag && linkDrag.fromSceneId !== scene.id) {
      onLink(linkDrag.fromSceneId, scene.id);
    }
    setLinkDrag(null);
    setDrag(null);
  };

  const edges: { source: Scene; target?: Scene; choice: Choice }[] = [];
  project.scenes.forEach((s) => {
    s.choices.forEach((c) => {
      edges.push({ source: s, target: sceneById.get(c.target), choice: c });
    });
  });

  return (
    <svg
      ref={svgRef}
      width={maxX}
      height={maxY}
      onPointerMove={onSvgPointerMove}
      onPointerUp={onSvgPointerUp}
      onPointerLeave={onSvgPointerUp}
      role="img"
      aria-label="故事场景连线图"
    >
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b" />
        </marker>
        <marker id="arrow-selected" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#2563eb" />
        </marker>
      </defs>

      {edges.map(({ source, target, choice }) => {
        const key = `${source.id}/${choice.id}`;
        const selected = selectedChoiceKey === key;
        if (!target) {
          // 悬空连线：画到原目标坐标无意义，画一条红色虚线提示
          return (
            <g key={key}>
              <line
                x1={source.x + NODE_W}
                y1={source.y + NODE_H / 2}
                x2={source.x + NODE_W + 70}
                y2={source.y + NODE_H / 2 - 40}
                stroke="#dc2626"
                strokeDasharray="6 5"
                strokeWidth={2}
              />
              <text x={source.x + NODE_W + 6} y={source.y + NODE_H / 2 - 8} fill="#dc2626" fontSize={11}>
                悬空 → {choice.target}
              </text>
            </g>
          );
        }
        const pos = edgeLabelPos(source, target);
        return (
          <g key={key} onClick={(e) => { e.stopPropagation(); onSelectChoice(source.id, choice.id); }}>
            <path
              d={edgePath(source, target)}
              className={`edge-path ${selected ? 'selected' : ''}`}
              markerEnd={selected ? 'url(#arrow-selected)' : 'url(#arrow)'}
            />
            <text x={pos.x} y={pos.y} textAnchor="middle" className={`edge-label ${selected ? 'selected' : ''}`}>
              {choice.text.length > 12 ? `${choice.text.slice(0, 12)}…` : choice.text}
            </text>
          </g>
        );
      })}

      {linkDrag && (
        <line
          x1={(sceneById.get(linkDrag.fromSceneId)?.x ?? 0) + NODE_W}
          y1={(sceneById.get(linkDrag.fromSceneId)?.y ?? 0) + NODE_H / 2}
          x2={linkDrag.x}
          y2={linkDrag.y}
          stroke="#2563eb"
          strokeDasharray="5 4"
          strokeWidth={2}
        />
      )}

      {project.scenes.map((scene) => {
        const selected = scene.id === selectedSceneId;
        const isStart = project.startSceneId === scene.id;
        const fill = scene.ending ? 'var(--ending)' : isStart ? 'var(--start)' : 'var(--node)';
        const stroke = scene.ending ? 'var(--ending-stroke)' : isStart ? 'var(--start-stroke)' : 'var(--node-stroke)';
        return (
          <g
            key={scene.id}
            className={`graph-node ${selected ? 'selected' : ''}`}
            transform={`translate(${scene.x}, ${scene.y})`}
            onPointerDown={(e) => onNodePointerDown(e, scene)}
            onPointerUp={() => onNodePointerUp(scene)}
          >
            <rect className="body" width={NODE_W} height={NODE_H} rx={12} fill={fill} stroke={stroke} />
            <text x={12} y={26} fontWeight={700} fontSize={14} fill="#1f2937">
              {scene.title || scene.id}
            </text>
            <text x={12} y={48} fontSize={11} fill="#6b7280">
              {scene.ending ? '结局场景' : `${scene.choices.length} 个选择`}
            </text>
            <text x={12} y={70} fontSize={11} fill="#6b7280">
              {isStart ? '★ 起点' : ''}
            </text>
            {/* 拉线端口：按下后拖到目标节点即可新增选择 */}
            <circle
              className="port"
              cx={NODE_W}
              cy={NODE_H / 2}
              r={7}
              onPointerDown={(e) => onPortPointerDown(e, scene)}
            />
          </g>
        );
      })}
    </svg>
  );
}

export { NODE_W, NODE_H };
