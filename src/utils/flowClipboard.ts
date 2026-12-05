import type { Edge } from '@xyflow/react';
import type { FlowBlockNodeType } from '../components/flow/FlowBlockNode';

export const FLOW_CLIPBOARD_STORAGE_KEY = 'dps.workflow.nodeClipboard';
export const FLOW_CLIPBOARD_FORMAT = 'dps-flow-nodes';

const TRANSIENT_CLIPBOARD_DATA_KEYS = new Set([
  'spec',
  'runtimeStatus',
  'runtimeMessage',
  'runtimeInputPreview',
  'runtimeOutput',
  'displayOutputData',
  'runtimeError',
  'runtimeSrtSummary',
  'activeWaitingTask',
  'waitingExecutionId',
  'waitingIterations',
  'runtimeLogs',
]);

export interface FlowClipboardNodeItem {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: Record<string, unknown>;
}

export interface FlowClipboardEdgeItem {
  id: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
  type?: string;
}

export interface FlowClipboardPayload {
  format: typeof FLOW_CLIPBOARD_FORMAT;
  version: 1;
  copiedAt: string;
  nodes: FlowClipboardNodeItem[];
  edges: FlowClipboardEdgeItem[];
}

function deepCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sanitizeNodeDataForClipboard(
  rawData: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const cloned = deepCloneJson(rawData || {});
  for (const key of TRANSIENT_CLIPBOARD_DATA_KEYS) {
    delete cloned[key];
  }
  return cloned;
}

function remapBindingMapRefs(
  rawMap: unknown,
  idMap: Map<string, string>,
): Record<string, unknown> | undefined {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
    return undefined;
  }
  const nextMap: Record<string, unknown> = {};
  for (const [key, binding] of Object.entries(
    rawMap as Record<string, unknown>,
  )) {
    if (binding && typeof binding === 'object' && !Array.isArray(binding)) {
      const typed = { ...(binding as Record<string, unknown>) };
      if (
        typed.mode === 'ref' &&
        typeof typed.nodeId === 'string' &&
        idMap.has(typed.nodeId)
      ) {
        typed.nodeId = idMap.get(typed.nodeId);
      }
      nextMap[key] = typed;
    } else {
      nextMap[key] = binding;
    }
  }
  return nextMap;
}

export function serializeSelectedNodesForClipboard(
  nodes: FlowBlockNodeType[],
  edges: Edge[],
  fallbackSelectedNodeId?: string | null,
): { payload: FlowClipboardPayload | null; skippedStartOnly: boolean } {
  let selected = nodes.filter((node) => Boolean(node.selected));
  if (selected.length === 0 && fallbackSelectedNodeId) {
    selected = nodes.filter((node) => node.id === fallbackSelectedNodeId);
  }
  if (selected.length === 0) {
    return { payload: null, skippedStartOnly: false };
  }

  const copyableNodes = selected.filter((node) => node.type !== 'flow.start');
  if (copyableNodes.length === 0) {
    return { payload: null, skippedStartOnly: true };
  }

  const copiedIdSet = new Set(copyableNodes.map((node) => node.id));
  const serializedNodes: FlowClipboardNodeItem[] = copyableNodes.map((node) => ({
    id: node.id,
    type: String(node.type || 'podcast.scenario'),
    position: {
      x: Number(node.position?.x) || 0,
      y: Number(node.position?.y) || 0,
    },
    data: sanitizeNodeDataForClipboard(
      node.data as unknown as Record<string, unknown>,
    ),
  }));

  const serializedEdges: FlowClipboardEdgeItem[] = edges
    .filter(
      (edge) => copiedIdSet.has(edge.source) && copiedIdSet.has(edge.target),
    )
    .map((edge) => ({
      id: edge.id,
      source: edge.source,
      sourceHandle: edge.sourceHandle ?? null,
      target: edge.target,
      targetHandle: edge.targetHandle ?? null,
      type: edge.type,
    }));

  return {
    skippedStartOnly: false,
    payload: {
      format: FLOW_CLIPBOARD_FORMAT,
      version: 1,
      copiedAt: new Date().toISOString(),
      nodes: serializedNodes,
      edges: serializedEdges,
    },
  };
}

export function parseFlowClipboardPayload(
  rawText: string | null | undefined,
): FlowClipboardPayload | null {
  if (!rawText) return null;
  try {
    const parsed = JSON.parse(rawText) as Partial<FlowClipboardPayload>;
    if (
      !parsed ||
      parsed.format !== FLOW_CLIPBOARD_FORMAT ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.nodes) ||
      parsed.nodes.length === 0
    ) {
      return null;
    }
    return {
      format: FLOW_CLIPBOARD_FORMAT,
      version: 1,
      copiedAt: String(parsed.copiedAt || ''),
      nodes: parsed.nodes,
      edges: Array.isArray(parsed.edges) ? parsed.edges : [],
    };
  } catch {
    return null;
  }
}

export function instantiateClipboardNodesForPaste(
  payload: FlowClipboardPayload,
  {
    existingNodes,
    existingEdges,
    anchorCenter,
    pasteOffsetIndex = 0,
  }: {
    existingNodes: FlowBlockNodeType[];
    existingEdges: Edge[];
    anchorCenter?: { x: number; y: number } | null;
    pasteOffsetIndex?: number;
  },
): {
  nodes: FlowBlockNodeType[];
  edges: Edge[];
  firstNodeId: string | null;
} {
  const usedNodeIds = new Set(existingNodes.map((n) => n.id));
  const usedEdgeIds = new Set(existingEdges.map((e) => e.id));
  const idMap = new Map<string, string>();
  const seed = Date.now().toString(36).slice(-4);

  payload.nodes.forEach((item, index) => {
    const base = String(item.type || 'block').replace(/\./g, '-');
    let candidate = `${base}-${seed}-${index + 1}`;
    let bump = 1;
    while (usedNodeIds.has(candidate)) {
      bump += 1;
      candidate = `${base}-${seed}-${index + 1}-${bump}`;
    }
    usedNodeIds.add(candidate);
    idMap.set(item.id, candidate);
  });

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const item of payload.nodes) {
    const x = Number(item.position?.x) || 0;
    const y = Number(item.position?.y) || 0;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const groupCenterX = Number.isFinite(minX) ? (minX + maxX) / 2 : 0;
  const groupCenterY = Number.isFinite(minY) ? (minY + maxY) / 2 : 0;
  const stepShift = (Math.max(0, pasteOffsetIndex) % 8) * 28;
  const deltaX = anchorCenter
    ? anchorCenter.x - groupCenterX - 110 + stepShift
    : 36 + stepShift;
  const deltaY = anchorCenter
    ? anchorCenter.y - groupCenterY - 70 + stepShift
    : 36 + stepShift;

  const pastedNodes: FlowBlockNodeType[] = payload.nodes.map((item) => {
    const newId = idMap.get(item.id) || item.id;
    const nextData = sanitizeNodeDataForClipboard(item.data);

    const remappedInputs = remapBindingMapRefs(nextData.inputBindings, idMap);
    if (remappedInputs) {
      nextData.inputBindings = remappedInputs;
    }
    const remappedVars = remapBindingMapRefs(nextData.variableBindings, idMap);
    if (remappedVars) {
      nextData.variableBindings = remappedVars;
    }
    if (
      nextData.valueBinding &&
      typeof nextData.valueBinding === 'object' &&
      !Array.isArray(nextData.valueBinding)
    ) {
      const vb = { ...(nextData.valueBinding as Record<string, unknown>) };
      if (
        vb.mode === 'ref' &&
        typeof vb.nodeId === 'string' &&
        idMap.has(vb.nodeId)
      ) {
        vb.nodeId = idMap.get(vb.nodeId);
      }
      nextData.valueBinding = vb;
    }

    return {
      id: newId,
      type: item.type as FlowBlockNodeType['type'],
      selected: true,
      position: {
        x: Math.round((Number(item.position?.x) || 0) + deltaX),
        y: Math.round((Number(item.position?.y) || 0) + deltaY),
      },
      data: nextData as FlowBlockNodeType['data'],
    };
  });

  const pastedEdges: Edge[] = payload.edges
    .filter((edge) => idMap.has(edge.source) && idMap.has(edge.target))
    .map((edge, idx) => {
      const source = idMap.get(edge.source) || edge.source;
      const target = idMap.get(edge.target) || edge.target;
      let edgeId = `e-${source}-${target}-${idx + 1}`;
      let bump = 1;
      while (usedEdgeIds.has(edgeId)) {
        bump += 1;
        edgeId = `e-${source}-${target}-${idx + 1}-${bump}`;
      }
      usedEdgeIds.add(edgeId);
      return {
        id: edgeId,
        source,
        sourceHandle: edge.sourceHandle ?? undefined,
        target,
        targetHandle: edge.targetHandle ?? undefined,
        type: edge.type || 'deletable',
      };
    });

  return {
    nodes: pastedNodes,
    edges: pastedEdges,
    firstNodeId: pastedNodes[0]?.id || null,
  };
}
