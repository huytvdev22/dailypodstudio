export interface RunningPathEdgeRef {
  id: string;
  source: string;
  target: string;
}

export interface RunningPathNodeStateRef {
  activityId: string;
  status: string;
}

const ACTIVE_UPSTREAM_STATUSES = new Set([
  'completed',
  'running',
  'waiting',
]);

/**
 * Tìm tập ID các đường nối nằm trên đường dẫn từ các block đã/đang chạy
 * dẫn tới những block đang ở trạng thái `running`.
 */
export function computeRunningPathEdgeIds(
  edges: ReadonlyArray<RunningPathEdgeRef>,
  nodeStates: ReadonlyArray<RunningPathNodeStateRef> | undefined,
  instanceStatus?: string,
): Set<string> {
  if (instanceStatus !== 'running' || !nodeStates || nodeStates.length === 0) {
    return new Set();
  }

  const statusByNodeId = new Map<string, string>();
  for (const act of nodeStates) {
    statusByNodeId.set(act.activityId, act.status);
  }

  const runningNodeIds: string[] = [];
  for (const [nodeId, status] of statusByNodeId.entries()) {
    if (status === 'running') {
      runningNodeIds.push(nodeId);
    }
  }
  if (runningNodeIds.length === 0) {
    return new Set();
  }

  const incomingByTarget = new Map<string, RunningPathEdgeRef[]>();
  for (const edge of edges) {
    const list = incomingByTarget.get(edge.target);
    if (list) {
      list.push(edge);
    } else {
      incomingByTarget.set(edge.target, [edge]);
    }
  }

  const visitedNodes = new Set<string>(runningNodeIds);
  const activeEdgeIds = new Set<string>();
  const queue = [...runningNodeIds];

  while (queue.length > 0) {
    const currentTarget = queue.shift()!;
    const incoming = incomingByTarget.get(currentTarget);
    if (!incoming) continue;

    for (const edge of incoming) {
      const sourceStatus = statusByNodeId.get(edge.source);
      if (!sourceStatus || !ACTIVE_UPSTREAM_STATUSES.has(sourceStatus)) {
        continue;
      }
      activeEdgeIds.add(edge.id);
      if (!visitedNodes.has(edge.source)) {
        visitedNodes.add(edge.source);
        queue.push(edge.source);
      }
    }
  }

  return activeEdgeIds;
}
