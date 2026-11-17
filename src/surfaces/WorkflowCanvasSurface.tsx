import React from 'react';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Workflow } from 'lucide-react';
import { ProjectData, ScenarioLibraryData, SpeechProfilesData } from '../types';
import styles from './WorkflowCanvasSurface.module.css';

export interface WorkflowCanvasSurfaceProps {
  project: ProjectData;
  scenarioLibrary: ScenarioLibraryData;
  profiles: SpeechProfilesData | null;
}

const initialNodes: Node[] = [
  {
    id: 'start',
    position: { x: 160, y: 140 },
    data: { label: 'Workflow Canvas (React Flow Ready)' },
    type: 'input',
  },
];

const initialEdges: Edge[] = [];

export const WorkflowCanvasSurface: React.FC<WorkflowCanvasSurfaceProps> = ({
  project,
  scenarioLibrary,
  profiles,
}) => {
  const scenarioCount = scenarioLibrary.scenarios.filter((s) => !s.archived).length;
  const profileCount = Object.keys(profiles?.profiles || {}).length;

  return (
    <div className={styles.canvasSurface}>
      <div className={styles.headerBar}>
        <div>
          <h1 className="surface-title flex-row gap-2">
            <Workflow size={20} strokeWidth={2} className="text-accent" />
            <span>Workflow Studio — {project.name}</span>
          </h1>
        </div>
        <div className={styles.metaRow}>
          <span className="badge badge-neutral font-mono">
            {scenarioCount} scenarios
          </span>
          <span className="badge badge-neutral font-mono">
            {profileCount} voice profiles
          </span>
        </div>
      </div>

      <div className={styles.flowFrame}>
        <ReactFlow
          nodes={initialNodes}
          edges={initialEdges}
          colorMode="dark"
          fitView
        >
          <Background />
          <Controls />
          <MiniMap />
        </ReactFlow>
      </div>
    </div>
  );
};

