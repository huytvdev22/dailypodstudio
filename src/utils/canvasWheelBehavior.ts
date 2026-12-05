export interface WheelScrollTargetInfo {
  tagName?: string;
  overflowY?: string;
  overflowX?: string;
  scrollHeight: number;
  clientHeight: number;
  scrollWidth: number;
  clientWidth: number;
  hasPopoverLock?: boolean;
}

const SCROLL_OVERFLOW_TOLERANCE_PX = 2;

function isScrollableOverflow(value?: string): boolean {
  return value === 'auto' || value === 'scroll' || value === 'overlay';
}

/**
 * Xác định một phần tử bên trong block có nên tự tiêu thụ sự kiện wheel hay không.
 * Chỉ chặn nổi bọt lên React Flow khi phần tử đó thực sự tràn theo trục vuốt
 * hoặc thuộc một popover/menu nổi đang mở.
 */
export function canElementConsumeWheel(
  info: WheelScrollTargetInfo,
  deltaX: number,
  deltaY: number,
): boolean {
  if (info.hasPopoverLock) {
    return true;
  }

  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);
  if (absX === 0 && absY === 0) {
    return false;
  }

  const tag = (info.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'SELECT') {
    return false;
  }

  const isTextarea = tag === 'TEXTAREA';
  const allowsY = isTextarea || isScrollableOverflow(info.overflowY);
  const allowsX = isScrollableOverflow(info.overflowX);

  const canScrollY =
    allowsY && info.scrollHeight > info.clientHeight + SCROLL_OVERFLOW_TOLERANCE_PX;
  const canScrollX =
    allowsX && info.scrollWidth > info.clientWidth + SCROLL_OVERFLOW_TOLERANCE_PX;

  if (absY >= absX) {
    return canScrollY;
  }
  return canScrollX;
}

function resolveWheelTargetElement(target: EventTarget | null): Element | null {
  if (!target) return null;
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

/**
 * Kiểm tra tại gốc của một Flow block xem sự kiện wheel có nên dừng tại block
 * (để cuộn danh sách/textarea/popover bên trong) hay nổi lên cho React Flow pan/zoom.
 */
export function shouldStopWheelPropagationToCanvas(
  event: Pick<WheelEvent, 'ctrlKey' | 'metaKey' | 'deltaX' | 'deltaY' | 'target'>,
  boundaryElement: HTMLElement | null,
): boolean {
  // Pinch-to-zoom trên macOS trackpad (ctrlKey) hoặc Ctrl/Cmd+wheel luôn dành cho canvas zoom.
  if (event.ctrlKey || event.metaKey) {
    return false;
  }

  if (event.deltaX === 0 && event.deltaY === 0) {
    return false;
  }

  let current: Element | null = resolveWheelTargetElement(event.target);
  while (current && current !== boundaryElement) {
    const computed = window.getComputedStyle(current);
    const info: WheelScrollTargetInfo = {
      tagName: current.tagName,
      overflowY: computed.overflowY,
      overflowX: computed.overflowX,
      scrollHeight: current.scrollHeight,
      clientHeight: current.clientHeight,
      scrollWidth: current.scrollWidth,
      clientWidth: current.clientWidth,
      hasPopoverLock:
        current instanceof HTMLElement &&
        current.dataset?.flowWheelLock === 'true',
    };

    if (canElementConsumeWheel(info, event.deltaX, event.deltaY)) {
      return true;
    }

    current = current.parentElement;
  }

  return false;
}

/**
 * Gắn native bubble listener lên phần tử gốc của block để chỉ chặn wheel
 * trước khi sự kiện nổi tới React Flow khi thực sự có vùng cuộn nội bộ tiêu thụ.
 */
export function attachCanvasNodeWheelGuard(
  nodeElement: HTMLElement | null,
): () => void {
  if (!nodeElement) {
    return () => {};
  }

  const handleWheel = (event: WheelEvent) => {
    if (shouldStopWheelPropagationToCanvas(event, nodeElement)) {
      event.stopPropagation();
    }
  };

  nodeElement.addEventListener('wheel', handleWheel, { passive: true });
  return () => {
    nodeElement.removeEventListener('wheel', handleWheel);
  };
}
