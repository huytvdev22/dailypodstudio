import React, { createContext, useContext } from 'react';
import type { ScenarioTemplate } from '../../types';

export interface FlowNodeActionsContextValue {
  scenarios: ScenarioTemplate[];
  profileNames: string[];
  onUpdateNodeData: (nodeId: string, patch: Record<string, unknown>) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
}

const NOOP = () => {};

const FlowNodeActionsContext = createContext<FlowNodeActionsContextValue>({
  scenarios: [],
  profileNames: [],
  onUpdateNodeData: NOOP,
  onDuplicateNode: NOOP,
  onDeleteNode: NOOP,
  onDeleteEdge: NOOP,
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
