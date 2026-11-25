import React, { createContext, useContext } from 'react';
import type {
  CapCutDraftSummary,
  ProjectTextFileSummary,
  ScenarioTemplate,
} from '../../types';

export interface UpstreamSampleInfo {
  value: unknown;
  sourceLabel: string;
  origin: 'runtime' | 'schema';
}

export interface FlowNodeActionsContextValue {
  scenarios: ScenarioTemplate[];
  profileNames: string[];
  projectTextFiles: ProjectTextFileSummary[];
  capcutDrafts: CapCutDraftSummary[];
  capcutDirectoryExists: boolean;
  availableFlowVariables: string[];
  connectedHandlesByNodeId: Record<string, string[]>;
  connectedOutputHandlesByNodeId: Record<string, string[]>;
  upstreamSamplesByNodeHandle: Record<string, Record<string, UpstreamSampleInfo>>;
  isRunningWorkflow?: boolean;
  retryingNodeId?: string | null;
  onUpdateNodeData: (nodeId: string, patch: Record<string, unknown>) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onRetryNode: (nodeId: string) => void;
  onOpenInspector: (nodeId: string) => void;
  onOpenHumanReview?: (nodeId: string) => void;
  onRefreshProjectTextFiles?: () => void;
  onRefreshCapCutDrafts?: () => void;
}

const NOOP = () => {};

const FlowNodeActionsContext = createContext<FlowNodeActionsContextValue>({
  scenarios: [],
  profileNames: [],
  projectTextFiles: [],
  capcutDrafts: [],
  capcutDirectoryExists: false,
  availableFlowVariables: [],
  connectedHandlesByNodeId: {},
  connectedOutputHandlesByNodeId: {},
  upstreamSamplesByNodeHandle: {},
  isRunningWorkflow: false,
  retryingNodeId: null,
  onUpdateNodeData: NOOP,
  onDuplicateNode: NOOP,
  onDeleteNode: NOOP,
  onDeleteEdge: NOOP,
  onRetryNode: NOOP,
  onOpenInspector: NOOP,
  onOpenHumanReview: NOOP,
  onRefreshProjectTextFiles: NOOP,
  onRefreshCapCutDrafts: NOOP,
});

export const FlowNodeActionsProvider: React.FC<{
  value: FlowNodeActionsContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <FlowNodeActionsContext.Provider value={value}>
    {children}
  </FlowNodeActionsContext.Provider>
);

export function useFlowNodeActions(): FlowNodeActionsContextValue {
  return useContext(FlowNodeActionsContext);
}
