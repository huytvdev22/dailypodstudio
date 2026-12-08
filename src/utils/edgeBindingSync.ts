import type {
  UnifiedFieldBinding,
  WorkflowGraphNode,
  WorkflowGraphNodeData,
} from '../types';

export interface EdgeBindingMeta {
  primaryInput: string | null;
  primaryOutput: string | null;
}

export interface ReconcileEdgeInput {
  id?: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeSourceHandle(handle: string | null | undefined): string {
  const trimmed = String(handle || '').trim();
  return trimmed || 'out';
}

/**
 * Thu thập tất cả các node vẫn nằm trong thân vòng lặp ForEach dựa trên danh sách edge còn lại.
 */
function collectLoopBodyNodeIds(
  remainingEdges: ReconcileEdgeInput[],
  knownNodeById: Map<string, { id: string; type?: string; data: object }>,
): Set<string> {
  const outgoing = new Map<string, ReconcileEdgeInput[]>();
  for (const edge of remainingEdges) {
    if (!edge.source || !edge.target) continue;
    const list = outgoing.get(edge.source);
    if (list) {
      list.push(edge);
    } else {
      outgoing.set(edge.source, [edge]);
    }
  }

  const bodyIds = new Set<string>();
  const queue: string[] = [];

  for (const edge of remainingEdges) {
    const srcNode = knownNodeById.get(edge.source);
    if (
      srcNode?.type === 'flow.for-each' &&
      normalizeSourceHandle(edge.sourceHandle) === 'item'
    ) {
      const targetNode = knownNodeById.get(edge.target);
      if (
        targetNode &&
        targetNode.type !== 'flow.collect' &&
        !bodyIds.has(edge.target)
      ) {
        bodyIds.add(edge.target);
        queue.push(edge.target);
      }
    }
  }

  while (queue.length > 0) {
    const currId = queue.shift() as string;
    for (const edge of outgoing.get(currId) || []) {
      const nextNode = knownNodeById.get(edge.target);
      if (
        nextNode &&
        nextNode.type !== 'flow.collect' &&
        !bodyIds.has(edge.target)
      ) {
        bodyIds.add(edge.target);
        queue.push(edge.target);
      }
    }
  }

  return bodyIds;
}

function doesBindingMatchRemovedEdge(
  binding: unknown,
  removedEdge: ReconcileEdgeInput,
  sourceType: string | undefined,
  loopBodyIds: Set<string>,
  branchingPortsByType: Record<string, Set<string>>,
): boolean {
  if (!isPlainRecord(binding)) return false;
  if (String(binding.mode || '').trim() !== 'ref') return false;

  const refNodeId = String(binding.nodeId || '').trim();
  if (!refNodeId) return false;

  const srcHandle = normalizeSourceHandle(removedEdge.sourceHandle);

  if (refNodeId === '__loop__') {
    return (
      sourceType === 'flow.for-each' &&
      srcHandle === 'item' &&
      !loopBodyIds.has(removedEdge.target)
    );
  }

  if (refNodeId !== removedEdge.source) {
    return false;
  }

  const branchSet = sourceType ? branchingPortsByType[sourceType] : undefined;
  if (branchSet && branchSet.has(srcHandle)) {
    const bindingPath = String(binding.path || '').trim();
    return (
      !bindingPath ||
      bindingPath === srcHandle ||
      bindingPath.startsWith(`${srcHandle}.`)
    );
  }

  return true;
}

/**
 * Khi người dùng kéo dây từ block nguồn -> block đích trên Graph V2,
 * tự động điền pill `inputBindings[primaryInput]` tường minh (trừ Scenario và field đã có cấu hình).
 */
export function resolveAutoBindingOnConnectWithMeta(
  sourceNode: Pick<WorkflowGraphNode, 'id' | 'type'> | undefined,
  sourceHandle: string | null | undefined,
  targetNode: Pick<WorkflowGraphNode, 'id' | 'type' | 'data'> | undefined,
  metaByType: Record<string, EdgeBindingMeta | undefined>,
  branchingPortsByType: Record<string, Set<string>>,
): { fieldKey: string; binding: UnifiedFieldBinding } | null {
  if (!sourceNode || !targetNode) return null;
  if (targetNode.type === 'podcast.scenario') return null;

  const tgtMeta = metaByType[targetNode.type];
  const primaryField = tgtMeta?.primaryInput;
  if (!primaryField) return null;

  const targetData = isPlainRecord(targetNode.data) ? targetNode.data : {};
  const existingBindings = isPlainRecord(targetData.inputBindings)
    ? targetData.inputBindings
    : {};
  const existingField = existingBindings[primaryField];
  if (
    isPlainRecord(existingField) &&
    (existingField.mode || existingField.nodeId || existingField.variableName)
  ) {
    return null;
  }

  if (targetNode.type === 'flow.variable') {
    if (targetData.mode === 'get') return null;
    const vb = targetData.valueBinding;
    if (
      (isPlainRecord(vb) &&
        (vb.nodeId || vb.variableName || String(vb.value ?? '').trim())) ||
      String(targetData.initialValue ?? '').trim()
    ) {
      return null;
    }
  }

  const srcHandle = String(sourceHandle || 'out').trim();
  const srcMeta = metaByType[sourceNode.type];
  const branchSet = branchingPortsByType[sourceNode.type];

  let sourcePath = '';
  if (branchSet && branchSet.has(srcHandle)) {
    sourcePath = srcHandle;
  } else if (
    srcHandle &&
    srcHandle !== 'out' &&
    srcHandle !== 'output' &&
    srcHandle !== 'trigger'
  ) {
    sourcePath = srcHandle;
  } else {
    sourcePath = String(srcMeta?.primaryOutput || '').trim();
  }

  if (!sourcePath) return null;

  return {
    fieldKey: primaryField,
    binding: {
      mode: 'ref',
      nodeId: sourceNode.id,
      path: sourcePath,
    },
  };
}

/**
 * Đồng bộ lại `inputBindings[primaryInput]` (và `valueBinding` với `flow.variable`)
 * khi ngắt dây hoặc xóa node:
 * - Xóa binding cũ nếu binding đang trỏ đúng tới dây vừa bị gỡ.
 * - Nếu sau khi gỡ còn đúng 1 dây đi vào hợp lệ, tự động rebind ngay sang nguồn đó.
 */
export function reconcileNodesAfterEdgesRemovedWithMeta<
  TNode extends { id: string; type?: string; data: object },
>(
  nodes: TNode[],
  removedEdges: ReconcileEdgeInput[],
  remainingEdges: ReconcileEdgeInput[],
  metaByType: Record<string, EdgeBindingMeta | undefined>,
  branchingPortsByType: Record<string, Set<string>>,
  nodesBeforeRemoval?: TNode[],
): TNode[] {
  if (!Array.isArray(removedEdges) || removedEdges.length === 0) {
    return nodes;
  }

  const currentNodeById = new Map<string, TNode>();
  for (const node of nodes) {
    currentNodeById.set(node.id, node);
  }

  const knownNodeById = new Map<string, TNode>();
  if (Array.isArray(nodesBeforeRemoval)) {
    for (const node of nodesBeforeRemoval) {
      knownNodeById.set(node.id, node);
    }
  }
  for (const node of nodes) {
    knownNodeById.set(node.id, node);
  }

  const removedByTarget = new Map<string, ReconcileEdgeInput[]>();
  for (const edge of removedEdges) {
    if (!edge?.target || !currentNodeById.has(edge.target)) continue;
    const list = removedByTarget.get(edge.target);
    if (list) {
      list.push(edge);
    } else {
      removedByTarget.set(edge.target, [edge]);
    }
  }

  if (removedByTarget.size === 0) {
    return nodes;
  }

  const remainingByTarget = new Map<string, ReconcileEdgeInput[]>();
  for (const edge of remainingEdges) {
    if (!edge?.target) continue;
    const list = remainingByTarget.get(edge.target);
    if (list) {
      list.push(edge);
    } else {
      remainingByTarget.set(edge.target, [edge]);
    }
  }

  const loopBodyIds = collectLoopBodyNodeIds(remainingEdges, knownNodeById);
  let changed = false;

  const nextNodes = nodes.map((node) => {
    const targetRemovedEdges = removedByTarget.get(node.id);
    if (!targetRemovedEdges || targetRemovedEdges.length === 0) {
      return node;
    }
    if (!node.type || node.type === 'podcast.scenario') {
      return node;
    }

    const meta = metaByType[node.type];
    const primaryField = meta?.primaryInput;
    if (!primaryField) {
      return node;
    }

    const targetRemainingEdges = remainingByTarget.get(node.id) || [];
    const effectiveRemovedEdges = targetRemovedEdges.filter((removedEdge) => {
      const removedHandle = normalizeSourceHandle(removedEdge.sourceHandle);
      return !targetRemainingEdges.some(
        (rem) =>
          rem.source === removedEdge.source &&
          normalizeSourceHandle(rem.sourceHandle) === removedHandle,
      );
    });

    if (effectiveRemovedEdges.length === 0) {
      return node;
    }

    const prevData = isPlainRecord(node.data) ? { ...node.data } : {};
    const prevInputBindings = isPlainRecord(prevData.inputBindings)
      ? { ...prevData.inputBindings }
      : {};

    const primaryMatchesRemoved = effectiveRemovedEdges.some((edge) => {
      const srcType = knownNodeById.get(edge.source)?.type;
      return doesBindingMatchRemovedEdge(
        prevInputBindings[primaryField],
        edge,
        srcType,
        loopBodyIds,
        branchingPortsByType,
      );
    });

    const isVariableValueField =
      node.type === 'flow.variable' && primaryField === 'value';
    const valueBindingMatchesRemoved =
      isVariableValueField &&
      effectiveRemovedEdges.some((edge) => {
        const srcType = knownNodeById.get(edge.source)?.type;
        return doesBindingMatchRemovedEdge(
          prevData.valueBinding,
          edge,
          srcType,
          loopBodyIds,
          branchingPortsByType,
        );
      });

    if (!primaryMatchesRemoved && !valueBindingMatchesRemoved) {
      return node;
    }

    const nextInputBindings = { ...prevInputBindings };
    const nextData: Record<string, unknown> = { ...prevData };

    if (primaryMatchesRemoved) {
      delete nextInputBindings[primaryField];
    }
    if (valueBindingMatchesRemoved) {
      delete nextData.valueBinding;
    }
    nextData.inputBindings = nextInputBindings;

    const validRemainingIncoming = targetRemainingEdges.filter((edge) =>
      currentNodeById.has(edge.source),
    );
    if (validRemainingIncoming.length === 1) {
      const onlyEdge = validRemainingIncoming[0];
      const remainingSource = currentNodeById.get(onlyEdge.source);
      if (remainingSource?.type) {
        const auto = resolveAutoBindingOnConnectWithMeta(
          {
            id: remainingSource.id,
            type: remainingSource.type as WorkflowGraphNode['type'],
          },
          onlyEdge.sourceHandle,
          {
            id: node.id,
            type: node.type as WorkflowGraphNode['type'],
            data: nextData as WorkflowGraphNodeData,
          },
          metaByType,
          branchingPortsByType,
        );
        if (auto) {
          nextInputBindings[auto.fieldKey] = auto.binding;
          if (node.type === 'flow.variable' && auto.fieldKey === 'value') {
            nextData.valueBinding = auto.binding;
          }
        }
      }
    }

    changed = true;
    return {
      ...node,
      data: nextData as TNode['data'],
    };
  });

  return changed ? nextNodes : nodes;
}
