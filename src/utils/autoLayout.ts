import type { Edge } from '@xyflow/react';
import type { FlowBlockNodeType } from '../components/flow/FlowBlockNode';

const DEFAULT_START_X = 60;
const DEFAULT_START_Y = 80;
const HORIZONTAL_COLUMN_GAP = 132;
const VERTICAL_ROW_GAP = 56;
const NOTE_SECTION_GAP = 72;

export interface AutoLayoutOptions {
  horizontalGap?: number;
  verticalGap?: number;
  noteSectionGap?: number;
  minColumnWidth?: number;
  getNodeSize?: (node: FlowBlockNodeType) => { width: number; height: number };
}

function getEstimatedNodeSize(node: FlowBlockNodeType): {
  width: number;
  height: number;
} {
  const measuredWidth = node.measured?.width ?? node.width;
  const measuredHeight = node.measured?.height ?? node.height;

  const fallbackWidth =
    node.type === 'podcast.scenario' || node.type === 'flow.display' ? 304 : 264;
  let fallbackHeight = 180;
  if (node.type === 'podcast.scenario') {
    const varsCount = Object.keys(node.data?.values || {}).length;
    fallbackHeight = 220 + Math.max(1, varsCount) * 34;
  } else if (node.type === 'flow.display') {
    fallbackHeight = 210;
  } else if (node.type === 'flow.collect') {
    fallbackHeight = 128;
  } else if (node.type === 'flow.start') {
    const varsCount = Object.keys(node.data?.variables || {}).length;
    fallbackHeight = 150 + Math.max(0, varsCount) * 28;
  } else if (node.type === 'flow.for-each') {
    fallbackHeight = 176;
  }

  return {
    width:
      typeof measuredWidth === 'number' && measuredWidth > 0
        ? measuredWidth
        : fallbackWidth,
    height:
      typeof measuredHeight === 'number' && measuredHeight > 0
        ? measuredHeight
        : fallbackHeight,
  };
}

function getSourceHandleRatio(
  node: FlowBlockNodeType,
  sourceHandle?: string | null,
): number {
  const handle = String(sourceHandle || '').trim();
  if (node.type === 'flow.for-each') {
    if (handle === 'item') return 0.62;
    if (handle === 'done') return 0.84;
  }
  if (node.type === 'flow.condition') {
    if (handle === 'true') return 0.56;
    if (handle === 'false') return 0.8;
  }
  if (node.type === 'flow.human-review') {
    if (handle === 'approved') return 0.56;
    if (handle === 'rejected') return 0.8;
  }
  if (node.type === 'flow.file-read') {
    if (handle === 'content') return 0.44;
  }
  if (node.type === 'podcast.scenario') {
    if (handle === 'script') return 0.58;
  }
  if (node.type === 'podcast.srt-validate') {
    if (handle === 'valid') return 0.44;
    if (handle === 'invalid') return 0.56;
  }
  return 0.55;
}

function buildTopologicalLayers(
  flowNodes: FlowBlockNodeType[],
  edges: Edge[],
): {
  levelMap: Map<string, number>;
  forwardEdgesByTarget: Map<string, Edge[]>;
  forwardEdgesBySource: Map<string, Edge[]>;
} {
  const nodeById = new Map(flowNodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();

  for (const n of flowNodes) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
  }

  for (const e of edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue;
    if (e.source === e.target) continue;
    inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
    outgoing.get(e.source)!.push(e.target);
  }

  // Kahn's topological sort có phá vòng lặp an toàn (cho Human Review reject loop)
  const remainingInDegree = new Map(inDegree);
  const remainingIds = new Set(flowNodes.map((n) => n.id));
  const topoOrder: string[] = [];

  const pickNextSeed = (): string | null => {
    let bestId: string | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const id of remainingIds) {
      const node = nodeById.get(id)!;
      const deg = remainingInDegree.get(id) ?? 0;
      const startBias = node.type === 'flow.start' ? -1000 : 0;
      const score = deg * 10000 + startBias + (node.position?.y || 0) * 0.01;
      if (score < bestScore) {
        bestScore = score;
        bestId = id;
      }
    }
    return bestId;
  };

  while (remainingIds.size > 0) {
    const zeroNodes = Array.from(remainingIds)
      .filter((id) => (remainingInDegree.get(id) || 0) === 0)
      .sort((a, b) => {
        const nodeA = nodeById.get(a)!;
        const nodeB = nodeById.get(b)!;
        if (nodeA.type === 'flow.start' && nodeB.type !== 'flow.start') return -1;
        if (nodeB.type === 'flow.start' && nodeA.type !== 'flow.start') return 1;
        return (nodeA.position?.y || 0) - (nodeB.position?.y || 0);
      });

    const chosenId = zeroNodes[0] ?? pickNextSeed();
    if (!chosenId) break;
    remainingIds.delete(chosenId);
    topoOrder.push(chosenId);
    for (const nextId of outgoing.get(chosenId) || []) {
      if (remainingIds.has(nextId)) {
        remainingInDegree.set(
          nextId,
          Math.max(0, (remainingInDegree.get(nextId) || 0) - 1),
        );
      }
    }
  }

  const orderIndex = new Map<string, number>();
  topoOrder.forEach((id, idx) => orderIndex.set(id, idx));

  const levelMap = new Map<string, number>();
  for (const id of topoOrder) {
    levelMap.set(id, 0);
  }

  const forwardEdgesByTarget = new Map<string, Edge[]>();
  const forwardEdgesBySource = new Map<string, Edge[]>();
  for (const n of flowNodes) {
    forwardEdgesByTarget.set(n.id, []);
    forwardEdgesBySource.set(n.id, []);
  }

  for (const e of edges) {
    const srcIdx = orderIndex.get(e.source);
    const tgtIdx = orderIndex.get(e.target);
    if (srcIdx === undefined || tgtIdx === undefined || srcIdx >= tgtIdx) {
      continue;
    }
    forwardEdgesByTarget.get(e.target)!.push(e);
    forwardEdgesBySource.get(e.source)!.push(e);
  }

  for (const id of topoOrder) {
    const baseDepth = levelMap.get(id) || 0;
    for (const edge of forwardEdgesBySource.get(id) || []) {
      const nextDepth = baseDepth + 1;
      if ((levelMap.get(edge.target) ?? 0) < nextDepth) {
        levelMap.set(edge.target, nextDepth);
      }
    }
  }

  return { levelMap, forwardEdgesByTarget, forwardEdgesBySource };
}

export function computeAutoLayout(
  nodes: FlowBlockNodeType[],
  edges: Edge[],
  options?: AutoLayoutOptions,
): FlowBlockNodeType[] {
  if (nodes.length === 0) return nodes;

  const horizontalGap = options?.horizontalGap ?? HORIZONTAL_COLUMN_GAP;
  const verticalGap = options?.verticalGap ?? VERTICAL_ROW_GAP;
  const noteSectionGap = options?.noteSectionGap ?? NOTE_SECTION_GAP;
  const minColumnWidth = options?.minColumnWidth ?? 264;
  const resolveSize = options?.getNodeSize ?? getEstimatedNodeSize;

  const flowNodes = nodes.filter((n) => n.type !== 'flow.note');
  const noteNodes = nodes.filter((n) => n.type === 'flow.note');

  const sizeMap = new Map<string, { width: number; height: number }>();
  for (const n of nodes) {
    sizeMap.set(n.id, resolveSize(n));
  }

  const positionedById = new Map<string, { x: number; y: number }>();

  if (flowNodes.length > 0) {
    const { levelMap, forwardEdgesByTarget, forwardEdgesBySource } =
      buildTopologicalLayers(flowNodes, edges);

    const byDepth = new Map<number, FlowBlockNodeType[]>();
    let maxDepth = 0;
    for (const n of flowNodes) {
      const d = levelMap.get(n.id) ?? 0;
      maxDepth = Math.max(maxDepth, d);
      if (!byDepth.has(d)) byDepth.set(d, []);
      byDepth.get(d)!.push(n);
    }

    // Tính tọa độ X từng cột dựa trên bề rộng lớn nhất thực tế của cột trước
    const colX = new Map<number, number>();
    let runningX = DEFAULT_START_X;
    for (let d = 0; d <= maxDepth; d += 1) {
      colX.set(d, runningX);
      const colNodes = byDepth.get(d) || [];
      const colWidth = colNodes.reduce(
        (maxW, n) => Math.max(maxW, sizeMap.get(n.id)!.width),
        minColumnWidth,
      );
      runningX += colWidth + horizontalGap;
    }

    // Pass 1 (trái -> phải): sắp xếp thứ tự trong cột theo barycenter của node nguồn
    // và đặt Y dựa trên chiều cao thực tế + khoảng cách ROW_GAP
    for (let d = 0; d <= maxDepth; d += 1) {
      const colNodes = byDepth.get(d) || [];
      if (colNodes.length === 0) continue;

      const desiredTopById = new Map<string, number>();
      const anchorSortById = new Map<string, number>();
      const hasParentById = new Map<string, boolean>();

      for (const n of colNodes) {
        const incomingEdges = forwardEdgesByTarget.get(n.id) || [];
        const nodeSize = sizeMap.get(n.id)!;
        const anchorYs: number[] = [];

        for (const edge of incomingEdges) {
          const srcPos = positionedById.get(edge.source);
          const srcNode = flowNodes.find((item) => item.id === edge.source);
          if (!srcPos || !srcNode) continue;
          const srcSize = sizeMap.get(srcNode.id)!;
          const ratio = getSourceHandleRatio(srcNode, edge.sourceHandle);
          anchorYs.push(srcPos.y + srcSize.height * ratio);
        }

        if (anchorYs.length > 0) {
          const avgAnchor =
            anchorYs.reduce((sum, y) => sum + y, 0) / anchorYs.length;
          anchorSortById.set(n.id, avgAnchor);
          desiredTopById.set(n.id, avgAnchor - nodeSize.height / 2);
          hasParentById.set(n.id, true);
        } else {
          const fallbackY = n.position?.y ?? DEFAULT_START_Y;
          anchorSortById.set(n.id, fallbackY);
          desiredTopById.set(n.id, fallbackY);
          hasParentById.set(n.id, false);
        }
      }

      colNodes.sort((a, b) => {
        const aHasParent = hasParentById.get(a.id) ? 0 : 1;
        const bHasParent = hasParentById.get(b.id) ? 0 : 1;
        if (aHasParent !== bHasParent) return aHasParent - bHasParent;

        const diff =
          (anchorSortById.get(a.id) ?? 0) - (anchorSortById.get(b.id) ?? 0);
        if (Math.abs(diff) > 25) return diff;

        const aIsDisplay = a.type === 'flow.display' ? 1 : 0;
        const bIsDisplay = b.type === 'flow.display' ? 1 : 0;
        if (aIsDisplay !== bIsDisplay) return aIsDisplay - bIsDisplay;

        return (a.position?.y ?? 0) - (b.position?.y ?? 0);
      });

      const x = colX.get(d) ?? DEFAULT_START_X;
      let nextAllowedY = DEFAULT_START_Y;
      for (const n of colNodes) {
        const desired = hasParentById.get(n.id)
          ? Math.max(DEFAULT_START_Y, Math.round(desiredTopById.get(n.id)!))
          : nextAllowedY;
        const y = Math.max(nextAllowedY, desired);
        positionedById.set(n.id, { x, y });
        nextAllowedY = y + sizeMap.get(n.id)!.height + verticalGap;
      }
    }

    // Pass 2 (phải -> trái): căn giữa các node đầu dòng (ví dụ Start) theo các nhánh con
    for (let d = maxDepth - 1; d >= 0; d -= 1) {
      const colNodes = byDepth.get(d) || [];
      if (colNodes.length !== 1) continue;
      const onlyNode = colNodes[0];
      const outEdges = forwardEdgesBySource.get(onlyNode.id) || [];
      if (outEdges.length === 0) continue;

      let minChildTop = Number.POSITIVE_INFINITY;
      let maxChildBottom = Number.NEGATIVE_INFINITY;
      for (const edge of outEdges) {
        const childPos = positionedById.get(edge.target);
        const childSize = sizeMap.get(edge.target);
        if (!childPos || !childSize) continue;
        minChildTop = Math.min(minChildTop, childPos.y);
        maxChildBottom = Math.max(maxChildBottom, childPos.y + childSize.height);
      }

      if (
        Number.isFinite(minChildTop) &&
        Number.isFinite(maxChildBottom) &&
        maxChildBottom > minChildTop
      ) {
        const ownSize = sizeMap.get(onlyNode.id)!;
        const centeredY = Math.round(
          (minChildTop + maxChildBottom) / 2 - ownSize.height / 2,
        );
        const current = positionedById.get(onlyNode.id)!;
        positionedById.set(onlyNode.id, {
          x: current.x,
          y: Math.max(DEFAULT_START_Y, centeredY),
        });
      }
    }

    // Chuẩn hóa top padding để toàn bộ đồ thị bắt đầu gọn từ DEFAULT_START_Y
    let minGraphY = Number.POSITIVE_INFINITY;
    for (const pos of positionedById.values()) {
      minGraphY = Math.min(minGraphY, pos.y);
    }
    if (Number.isFinite(minGraphY) && minGraphY !== DEFAULT_START_Y) {
      const shiftY = DEFAULT_START_Y - minGraphY;
      for (const [id, pos] of positionedById.entries()) {
        positionedById.set(id, { x: pos.x, y: pos.y + shiftY });
      }
    }
  }

  // Đặt các Note bên dưới khung bao thực tế của graph, không bao giờ đè block
  if (noteNodes.length > 0) {
    let maxBottom = DEFAULT_START_Y;
    for (const n of flowNodes) {
      const pos = positionedById.get(n.id);
      const size = sizeMap.get(n.id);
      if (pos && size) {
        maxBottom = Math.max(maxBottom, pos.y + size.height);
      }
    }
    let noteX = DEFAULT_START_X;
    const noteY = maxBottom + noteSectionGap;
    for (const note of noteNodes) {
      positionedById.set(note.id, { x: noteX, y: noteY });
      noteX += sizeMap.get(note.id)!.width + Math.min(40, horizontalGap);
    }
  }

  return nodes.map((n) => ({
    ...n,
    position: positionedById.get(n.id) || n.position,
  }));
}
