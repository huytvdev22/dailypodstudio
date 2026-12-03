import React, { createContext, useContext } from 'react';
import type {
  CapCutDraftSummary,
  ProjectImageFileSummary,
  ProjectTextFileSummary,
  ScenarioTemplate,
  WebGatewayModel,
} from '../../types';
import type { CompileBindingIssue, UpstreamNodeOption } from '../../utils/blockIoRegistry';

export interface UpstreamSampleInfo {
  value: unknown;
  sourceLabel: string;
  origin: 'runtime' | 'schema';
}

export interface FlowNodeActionsContextValue {
  scenarios: ScenarioTemplate[];
  profileNames: string[];
  projectTextFiles: ProjectTextFileSummary[];
  projectImageFiles: ProjectImageFileSummary[];
  gatewayModels: WebGatewayModel[];
  defaultImageModel: string;
  capcutDrafts: CapCutDraftSummary[];
  capcutDirectoryExists: boolean;
  availableFlowVariables: string[];
  connectedHandlesByNodeId: Record<string, string[]>;
  connectedOutputHandlesByNodeId: Record<string, string[]>;
  upstreamSamplesByNodeHandle: Record<string, Record<string, UpstreamSampleInfo>>;
  upstreamNodesByNodeId: Record<string, UpstreamNodeOption[]>;
  compileIssuesByNodeId: Record<string, CompileBindingIssue[]>;
  isRunningWorkflow?: boolean;
  hasRuntimeInstance?: boolean;
  retryingNodeId?: string | null;
  forEachBodyNodeIds?: Record<string, boolean>;
  onUpdateNodeData: (nodeId: string, patch: Record<string, unknown>) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onRetryNode: (nodeId: string) => void;
  onOpenInspector: (nodeId: string) => void;
  onOpenHumanReview?: (nodeId: string) => void;
  onRefreshProjectTextFiles?: () => void;
  onRefreshProjectImageFiles?: () => void;
  onRefreshCapCutDrafts?: () => void;
  onOpenProjectPath?: (relativePath: string) => void;
}

const NOOP = () => {};

const FlowNodeActionsContext = createContext<FlowNodeActionsContextValue>({
  scenarios: [],
  profileNames: [],
  projectTextFiles: [],
  projectImageFiles: [],
  gatewayModels: [],
  defaultImageModel: '',
  capcutDrafts: [],
  capcutDirectoryExists: false,
  availableFlowVariables: [],
  connectedHandlesByNodeId: {},
  connectedOutputHandlesByNodeId: {},
  upstreamSamplesByNodeHandle: {},
  upstreamNodesByNodeId: {},
  compileIssuesByNodeId: {},
  isRunningWorkflow: false,
  hasRuntimeInstance: false,
  retryingNodeId: null,
  forEachBodyNodeIds: {},
  onUpdateNodeData: NOOP,
  onDuplicateNode: NOOP,
  onDeleteNode: NOOP,
  onDeleteEdge: NOOP,
  onRetryNode: NOOP,
  onOpenInspector: NOOP,
  onOpenHumanReview: NOOP,
  onRefreshProjectTextFiles: NOOP,
  onRefreshProjectImageFiles: NOOP,
  onRefreshCapCutDrafts: NOOP,
  onOpenProjectPath: NOOP,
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
