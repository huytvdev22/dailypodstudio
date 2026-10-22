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

    const updateBounds = () => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      window.podcastStudioApi.setBrowserBounds({
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
    };

    // Theo dõi thay đổi kích thước DOM và cửa sổ
    const observer = new ResizeObserver(() => {
      updateBounds();
    });
    observer.observe(el);
    window.addEventListener('resize', updateBounds);

    // Kích hoạt hiển thị browser view
    window.podcastStudioApi.showBrowser();
    // Đợi 1 tick sau khi mount để tính toán layout chuẩn xác
    setTimeout(updateBounds, 60);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateBounds);
      window.podcastStudioApi.hideBrowser();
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
