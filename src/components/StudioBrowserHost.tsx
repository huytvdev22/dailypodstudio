// src/components/StudioBrowserHost.tsx
// Tuân thủ Mục 6.2 của design.md: Đồng bộ khung hiển thị WebContentsView với DOM React
import React, { useEffect, useRef } from 'react';

export interface StudioBrowserHostProps {
  onReload?: () => void;
}

export const StudioBrowserHost: React.FC<StudioBrowserHostProps> = () => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !window.podcastStudioApi) return;

    let isVisible = true;
    let rafId: number | null = null;
    const TITLEBAR_HEIGHT = 46; // Chiều cao Titlebar macOS frameless (Mục 3 design.md)

    const calculateAndApplyBounds = () => {
      if (!containerRef.current || !window.podcastStudioApi) return;
      const rect = containerRef.current.getBoundingClientRect();

      const rawTop = Math.round(rect.top);
      const rawBottom = Math.round(rect.bottom);
      const rawLeft = Math.round(rect.left);
      const rawWidth = Math.round(rect.width);
      const winHeight = window.innerHeight;

      // Tính toán vùng hiển thị thực tế nằm giữa Titlebar (46px) và đáy cửa sổ
      const visibleTop = Math.max(rawTop, TITLEBAR_HEIGHT);
      const visibleBottom = Math.min(rawBottom, winHeight);
      const visibleHeight = visibleBottom - visibleTop;

      // Nếu container bị cuộn hoàn toàn ra khỏi màn hình (vượt quá Titlebar lên trên hoặc dưới đáy)
      if (
        visibleHeight <= 20 ||
        rawWidth <= 20 ||
        rawBottom <= TITLEBAR_HEIGHT ||
        rawTop >= winHeight
      ) {
        if (isVisible) {
          window.podcastStudioApi.hideBrowser();
          isVisible = false;
        }
        return;
      }

      // Khi container hiển thị trong tầm mắt: bật hiển thị và set bounds bám sát
      if (!isVisible) {
        window.podcastStudioApi.showBrowser();
        isVisible = true;
      }

      window.podcastStudioApi.setBrowserBounds({
        x: rawLeft,
        y: visibleTop,
        width: rawWidth,
        height: visibleHeight,
      });
    };

    const updateBoundsThrottled = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        calculateAndApplyBounds();
      });
    };

    // 1. Theo dõi thay đổi kích thước DOM của chính container
    const resizeObserver = new ResizeObserver(() => {
      updateBoundsThrottled();
    });
    resizeObserver.observe(el);

    // 2. Theo dõi thay đổi kích thước toàn bộ cửa sổ Electron
    window.addEventListener('resize', updateBoundsThrottled, { passive: true });

    // 3. Lắng nghe sự kiện scroll trên toàn bộ cây DOM (dùng capture: true để bắt được scroll từ .workspace)
    window.addEventListener('scroll', updateBoundsThrottled, { capture: true, passive: true });

    // 4. Lắng nghe trực tiếp trên container cuộn chính (.workspace)
    const workspaceEl = document.querySelector('.workspace');
    if (workspaceEl) {
      workspaceEl.addEventListener('scroll', updateBoundsThrottled, { passive: true });
    }

    // 5. Khởi tạo hiển thị ban đầu và tính toán lại sau khi DOM ổn định
    window.podcastStudioApi.showBrowser();
    setTimeout(calculateAndApplyBounds, 50);
    setTimeout(calculateAndApplyBounds, 200);

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      resizeObserver.disconnect();
      window.removeEventListener('resize', updateBoundsThrottled);
      window.removeEventListener('scroll', updateBoundsThrottled, true);
      if (workspaceEl) {
        workspaceEl.removeEventListener('scroll', updateBoundsThrottled);
      }
      window.podcastStudioApi?.hideBrowser();
    };
  }, []);


  const handleReload = () => {
    window.podcastStudioApi?.reloadBrowser();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: '520px' }}>
      {/* Thanh header nhỏ của browser view */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 12px',
          background: 'var(--color-background-control)',
          borderTopLeftRadius: 'var(--radius-md)',
          borderTopRightRadius: 'var(--radius-md)',
          border: '1px solid var(--color-border)',
          borderBottom: 'none',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '13px' }}>🌐</span>
          <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
            Google AI Studio Nhúng (WebContentsView)
          </span>
          <span className="badge badge-info" style={{ fontSize: '10px' }}>
            CDP Port 9225
          </span>
        </div>
        <button
          className="button button-secondary"
          onClick={handleReload}
          style={{ height: '24px', fontSize: '11px', padding: '0 8px' }}
          title="Tải lại trang nếu gặp lỗi mạng"
        >
          🔄 Tải lại AI Studio
        </button>
      </div>

      {/* Vùng gắn WebContentsView */}
      <div
        ref={containerRef}
        style={{
          flex: 1,
          width: '100%',
          minHeight: '480px',
          background: '#131314', // Màu nền chuẩn của Google AI Studio Dark
          borderBottomLeftRadius: 'var(--radius-md)',
          borderBottomRightRadius: 'var(--radius-md)',
          border: '1px solid var(--color-border)',
          position: 'relative',
        }}
      />
    </div>
  );
};
