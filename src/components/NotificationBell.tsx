import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  BellOff,
  CheckCheck,
  CheckCircle2,
  Info,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type {
  NotificationActionTarget,
  NotificationChannel,
  NotificationLevel,
  NotificationRecord,
} from '../types';
import { formatCompactUpdatedAt } from '../utils/formatTimestamp';
import styles from './NotificationBell.module.css';

export interface NotificationBellProps {
  notifications: NotificationRecord[];
  unreadCount: number;
  doNotDisturb: boolean;
  onMarkRead: (notificationId: string) => void | Promise<void>;
  onMarkAllRead: () => void | Promise<void>;
  onDelete: (notificationId: string) => void | Promise<void>;
  onClearAll: (onlyRead?: boolean) => void | Promise<void>;
  onToggleDnd: () => void | Promise<void>;
  onNavigateTarget?: (target: NotificationActionTarget) => void | Promise<void>;
  onOpenSettings?: () => void;
}

const CHANNEL_SHORT_LABEL: Record<NotificationChannel, string> = {
  'in-app': 'App',
  os: 'OS',
  telegram: 'TG',
  webhook: 'WH',
};

function renderLevelIcon(level: NotificationLevel): React.ReactNode {
  switch (level) {
    case 'success':
      return <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />;
    case 'error':
      return <AlertCircle size={14} strokeWidth={2} aria-hidden="true" />;
    case 'info':
    default:
      return <Info size={14} strokeWidth={2} aria-hidden="true" />;
  }
}

function getLevelBadgeClass(level: NotificationLevel): string {
  switch (level) {
    case 'success':
      return styles.levelSuccess;
    case 'warning':
      return styles.levelWarning;
    case 'error':
      return styles.levelError;
    case 'info':
    default:
      return styles.levelInfo;
  }
}

export const NotificationBell: React.FC<NotificationBellProps> = ({
  notifications,
  unreadCount,
  doNotDisturb,
  onMarkRead,
  onMarkAllRead,
  onDelete,
  onClearAll,
  onToggleDnd,
  onNavigateTarget,
  onOpenSettings,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<'all' | 'unread'>('all');
  const rootRef = useRef<HTMLDivElement | null>(null);

  const visibleItems = useMemo(() => {
    if (filterTab === 'unread') {
      return notifications.filter((item) => !item.readAt);
    }
    return notifications;
  }, [filterTab, notifications]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleDocPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleDocKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleDocPointerDown);
    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleDocPointerDown);
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [isOpen]);

  const handleToggleOpen = useCallback(() => {
    setIsOpen((prev) => !prev);
  }, []);

  const handleFilterClick = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    const tab = event.currentTarget.dataset.tab;
    setFilterTab(tab === 'unread' ? 'unread' : 'all');
  }, []);

  const handleToggleDndClick = useCallback(() => {
    void onToggleDnd();
  }, [onToggleDnd]);

  const handleMarkAllClick = useCallback(() => {
    void onMarkAllRead();
  }, [onMarkAllRead]);

  const handleClearAllClick = useCallback(() => {
    void onClearAll(false);
  }, [onClearAll]);

  const handleOpenSettingsClick = useCallback(() => {
    setIsOpen(false);
    onOpenSettings?.();
  }, [onOpenSettings]);

  const handleItemClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const notificationId = event.currentTarget.dataset.notificationId;
      if (!notificationId) return;
      const item = notifications.find((entry) => entry.id === notificationId);
      if (item && !item.readAt) {
        void onMarkRead(item.id);
      }
      if (item?.actionTarget && onNavigateTarget) {
        setIsOpen(false);
        const target =
          item.actionTarget.surface === 'settings' &&
          item.eventType?.startsWith('updater.')
            ? { ...item.actionTarget, section: 'updater' as const }
            : item.actionTarget;
        void onNavigateTarget(target);
      }
    },
    [notifications, onMarkRead, onNavigateTarget],
  );

  const handleDeleteClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const notificationId = event.currentTarget.dataset.notificationId;
      if (notificationId) {
        void onDelete(notificationId);
      }
    },
    [onDelete],
  );

  const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <div ref={rootRef} className={`${styles.bellRoot} dps-no-drag`}>
      <button
        type="button"
        className={`${styles.bellButton} ${isOpen ? styles.bellButtonActive : ''} ${
          doNotDisturb ? styles.bellButtonDnd : ''
        }`}
        onClick={handleToggleOpen}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `Trung tâm thông báo (${unreadCount} chưa đọc)`
            : 'Trung tâm thông báo'
        }
        title={
          doNotDisturb
            ? 'Thông báo (Đang bật Không làm phiền)'
            : 'Trung tâm thông báo'
        }
        data-testid="notification-bell-button"
      >
        {doNotDisturb ? (
          <BellOff size={14} strokeWidth={1.9} aria-hidden="true" />
        ) : (
          <Bell size={14} strokeWidth={1.9} aria-hidden="true" />
        )}
        {unreadCount > 0 && (
          <span className={styles.unreadBadge} data-testid="notification-unread-badge">
            {badgeLabel}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          className={styles.popover}
          role="dialog"
          aria-label="Trung tâm thông báo"
          data-testid="notification-popover"
        >
          <div className={styles.popoverHeader}>
            <div className={styles.popoverTitleGroup}>
              <strong className={styles.popoverTitle}>Thông báo</strong>
              {unreadCount > 0 && (
                <span className={styles.popoverCountPill}>{unreadCount} mới</span>
              )}
            </div>
            <div className={styles.popoverHeaderActions}>
              <button
                type="button"
                className={`${styles.iconActionBtn} ${
                  doNotDisturb ? styles.dndActiveBtn : ''
                }`}
                onClick={handleToggleDndClick}
                title={
                  doNotDisturb
                    ? 'Tắt Không làm phiền'
                    : 'Bật Không làm phiền (ẩn OS & kênh ngoài)'
                }
                aria-pressed={doNotDisturb}
                data-testid="notification-dnd-toggle"
              >
                <BellOff size={12} strokeWidth={2} />
                <span>DND</span>
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  className={styles.iconActionBtn}
                  onClick={handleMarkAllClick}
                  title="Đánh dấu tất cả đã đọc"
                >
                  <CheckCheck size={12} strokeWidth={2} />
                  <span>Đọc hết</span>
                </button>
              )}
              {onOpenSettings && (
                <button
                  type="button"
                  className={styles.iconActionBtn}
                  onClick={handleOpenSettingsClick}
                  title="Cài đặt thông báo"
                  aria-label="Cài đặt thông báo"
                >
                  <Settings size={12} strokeWidth={2} />
                </button>
              )}
            </div>
          </div>

          <div className={styles.filterBar}>
            <div className={styles.filterTabs}>
              <button
                type="button"
                data-tab="all"
                className={`${styles.filterTab} ${
                  filterTab === 'all' ? styles.filterTabActive : ''
                }`}
                onClick={handleFilterClick}
              >
                Tất cả ({notifications.length})
              </button>
              <button
                type="button"
                data-tab="unread"
                className={`${styles.filterTab} ${
                  filterTab === 'unread' ? styles.filterTabActive : ''
                }`}
                onClick={handleFilterClick}
              >
                Chưa đọc ({unreadCount})
              </button>
            </div>
            {notifications.length > 0 && (
              <button
                type="button"
                className={styles.clearAllBtn}
                onClick={handleClearAllClick}
                title="Xóa toàn bộ lịch sử thông báo"
              >
                <Trash2 size={11} strokeWidth={2} />
                <span>Xóa hết</span>
              </button>
            )}
          </div>

          <div className={styles.listViewport}>
            {visibleItems.length === 0 ? (
              <div className={styles.emptyState}>
                <Bell size={22} strokeWidth={1.5} />
                <strong>
                  {filterTab === 'unread'
                    ? 'Không có thông báo chưa đọc'
                    : 'Chưa có thông báo nào'}
                </strong>
                <span>
                  Thông báo từ Workflow, Hội thoại AI và MCP Agent sẽ hiển thị tại đây.
                </span>
              </div>
            ) : (
              <ul className={styles.itemList}>
                {visibleItems.map((item) => {
                  const deliveryEntries = Object.entries(item.deliveryResults || {}).filter(
                    ([ch]) => ch !== 'in-app',
                  ) as Array<
                    [
                      NotificationChannel,
                      { status: string; error?: string; reason?: string },
                    ]
                  >;

                  return (
                    <li
                      key={item.id}
                      className={`${styles.itemRow} ${
                        !item.readAt ? styles.itemRowUnread : ''
                      }`}
                      data-testid="notification-item"
                    >
                      <button
                        type="button"
                        data-notification-id={item.id}
                        className={styles.itemMainBtn}
                        onClick={handleItemClick}
                      >
                        <span
                          className={`${styles.itemLevelIcon} ${getLevelBadgeClass(
                            item.level,
                          )}`}
                        >
                          {renderLevelIcon(item.level)}
                        </span>
                        <span className={styles.itemContent}>
                          <span className={styles.itemTopLine}>
                            <strong className={styles.itemTitle}>{item.title}</strong>
                            {!item.readAt && (
                              <span
                                className={styles.unreadDot}
                                aria-label="Chưa đọc"
                              />
                            )}
                          </span>
                          {item.message && (
                            <span className={styles.itemMessage}>{item.message}</span>
                          )}
                          <span className={styles.itemMetaRow}>
                            <span
                              className={styles.itemTime}
                              title={formatCompactUpdatedAt(item.createdAt).fullTitle}
                            >
                              {formatCompactUpdatedAt(item.createdAt).label}
                            </span>
                            {deliveryEntries.length > 0 && (
                              <span className={styles.channelChips}>
                                {deliveryEntries.map(([ch, res]) => (
                                  <span
                                    key={ch}
                                    className={`${styles.channelChip} ${
                                      res.status === 'sent'
                                        ? styles.chipSent
                                        : res.status === 'failed'
                                          ? styles.chipFailed
                                          : styles.chipSkipped
                                    }`}
                                    title={res.error || res.reason || res.status}
                                  >
                                    {CHANNEL_SHORT_LABEL[ch] || ch}
                                  </span>
                                ))}
                              </span>
                            )}
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        data-notification-id={item.id}
                        className={styles.itemDeleteBtn}
                        onClick={handleDeleteClick}
                        aria-label="Xóa thông báo"
                        title="Xóa thông báo"
                      >
                        <X size={12} strokeWidth={2} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
