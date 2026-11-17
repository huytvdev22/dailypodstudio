import React from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  Braces,
  CheckCircle2,
  Code2,
  Eye,
  FileText,
  GitBranch,
  Play,
  Repeat,
  Scissors,
  UserCheck,
  Volume2,
} from 'lucide-react';
import { FlowNodeSpec, FlowNodeType, WorkflowGraphNodeData } from '../../types';
import styles from './FlowBlockNode.module.css';

export interface FlowBlockNodePayload extends WorkflowGraphNodeData {
  spec?: FlowNodeSpec;
  runtimeStatus?: string;
  runtimeMessage?: string;
  scenarioTitle?: string;
}

export type FlowBlockNodeType = Node<FlowBlockNodePayload, FlowNodeType>;

function renderBlockIcon(type: string) {
  switch (type) {
    case 'flow.start':
      return <Play size={12} strokeWidth={2} />;
    case 'flow.variable':
      return <Braces size={12} strokeWidth={2} />;
    case 'flow.template':
      return <FileText size={12} strokeWidth={2} />;
    case 'flow.evaluate':
      return <Code2 size={12} strokeWidth={2} />;
    case 'flow.condition':
      return <GitBranch size={12} strokeWidth={2} />;
    case 'flow.for-each':
      return <Repeat size={12} strokeWidth={2} />;
    case 'flow.human-review':
      return <UserCheck size={12} strokeWidth={2} />;
    case 'flow.display':
      return <Eye size={12} strokeWidth={2} />;
    case 'podcast.scenario':
      return <FileText size={12} strokeWidth={2} />;
    case 'podcast.script-split':
      return <Scissors size={12} strokeWidth={2} />;
    case 'podcast.tts-chunk':
      return <Volume2 size={12} strokeWidth={2} />;
    default:
      return <CheckCircle2 size={12} strokeWidth={2} />;
  }
}

function getStripClass(type: string): string {
  switch (type) {
    case 'podcast.scenario':
      return styles.stripScenario;
    case 'podcast.script-split':
      return styles.stripSplit;
    case 'podcast.tts-chunk':
      return styles.stripTts;
    case 'flow.display':
      return styles.stripOutput;
    default:
      return styles.stripLogic;
  }
}

function getStatusClass(status?: string): string {
  switch (status) {
    case 'running':
      return styles.statusRunning;
    case 'completed':
      return styles.statusCompleted;
    case 'waiting':
      return styles.statusWaiting;
    case 'failed':
      return styles.statusFailed;
    default:
      return styles.statusIdle;
  }
}

function getStatusLabel(status?: string): string {
  switch (status) {
    case 'running':
      return 'Running';
    case 'completed':
      return 'Done';
    case 'waiting':
      return 'Review';
    case 'failed':
      return 'Error';
    default:
      return 'Idle';
  }
}

function buildSummary(type: string, data: FlowBlockNodePayload): string {
  if (data.runtimeMessage) return data.runtimeMessage;

  switch (type) {
    case 'podcast.scenario':
      return data.scenarioTitle || data.scenarioId || 'Chưa chọn kịch bản';
    case 'podcast.script-split':
      return `${data.chunkCount || 5} chunks · ${data.charLimit || 450} chars`;
    case 'podcast.tts-chunk':
      return data.profileName ? `Profile: ${data.profileName}` : 'Profile mặc định';
    case 'flow.for-each':
      return `Concurrency: ${data.concurrency || 1}`;
    case 'flow.condition':
      return data.expression ? String(data.expression) : 'Boolean(data)';
    case 'flow.evaluate':
      return data.expression ? String(data.expression) : 'JS Expression';
    case 'flow.template':
      return data.template ? String(data.template) : 'Template {{...}}';
    case 'flow.variable':
      return data.variableName ? `var ${data.variableName}` : 'Biến flow';
    case 'flow.start':
      return 'Input & Variables';
    case 'flow.display':
      return `Format: ${data.format || 'auto'}`;
    default:
      return data.spec?.description || '';
  }
}

export const FlowBlockNode: React.FC<NodeProps<FlowBlockNodeType>> = ({
  type,
  data,
  selected,
}) => {
  const inputs = data.spec?.inputs || [];
  const outputs = data.spec?.outputs || [];
  const status = data.runtimeStatus;
  const label = String(data.label || data.spec?.label || type);

  const stateClass =
    status === 'running'
      ? styles.blockRunning
      : status === 'completed'
        ? styles.blockCompleted
        : status === 'failed'
          ? styles.blockFailed
          : status === 'waiting'
            ? styles.blockWaiting
            : '';

  return (
    <div
      className={`${styles.block} ${selected ? styles.blockSelected : ''} ${stateClass}`}
    >
      <div className={`${styles.accentStrip} ${getStripClass(type)}`} />

      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <span className={styles.iconBox}>{renderBlockIcon(type)}</span>
          <span className={styles.title} title={label}>
            {label}
          </span>
        </div>
        <span className={`${styles.statusPill} ${getStatusClass(status)}`}>
          {getStatusLabel(status)}
        </span>
      </div>

      <div className={styles.summary} title={buildSummary(type, data)}>
        {buildSummary(type, data)}
      </div>

      <div className={styles.portsGrid}>
        <div className={styles.portsColumn}>
          {inputs.map((port) => (
            <div key={port} className={styles.portRow}>
              <Handle
                type="target"
                position={Position.Left}
                id={port}
                className={styles.portHandle}
              />
              <span>{port}</span>
            </div>
          ))}
        </div>

        <div className={`${styles.portsColumn} ${styles.portsColumnRight}`}>
          {outputs.map((port) => (
            <div key={port} className={styles.portRow}>
              <span>{port}</span>
              <Handle
                type="source"
                position={Position.Right}
                id={port}
                className={`${styles.portHandle} ${styles.portHandleOutput}`}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
