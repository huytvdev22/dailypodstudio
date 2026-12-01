import { useCallback, useEffect, useState } from 'react';
import type {
  NotificationActionTarget,
  NotificationRecord,
} from '../types';
import type { ShowToastFn } from '../components/ToastProvider';

export interface UseNotificationsOptions {
  showToast: ShowToastFn;
  onNavigateTarget?: (target: NotificationActionTarget) => void | Promise<void>;
}

export interface UseNotificationsResult {
  notifications: NotificationRecord[];
  unreadCount: number;
  doNotDisturb: boolean;
  isLoading: boolean;
  refresh: () => Promise<void>;
  markRead: (notificationId: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  deleteNotification: (notificationId: string) => Promise<void>;
  clearNotifications: (onlyRead?: boolean) => Promise<void>;
  toggleDoNotDisturb: () => Promise<void>;
}

export function useNotifications({
  showToast,
  onNavigateTarget,
}: UseNotificationsOptions): UseNotificationsResult {
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [doNotDisturb, setDoNotDisturb] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const refresh = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.listNotifications) {
      setIsLoading(false);
      return;
    }

    try {
      const [listRes, settingsRes] = await Promise.all([
        api.listNotifications({ limit: 80 }),
        api.getNotificationSettings?.(),
      ]);
      if (listRes) {
        setNotifications(Array.isArray(listRes.items) ? listRes.items : []);
        setUnreadCount(Number(listRes.unreadCount || 0));
      }
      if (settingsRes) {
        setDoNotDisturb(Boolean(settingsRes.doNotDisturb));
      }
    } catch (error) {
      console.error('[useNotifications] Không thể tải danh sách thông báo:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();

    const api = window.podcastStudioApi;
    if (!api) return undefined;

    const unsubscribeDomain = api.onDomainEvent
      ? api.onDomainEvent((event) => {
          if (event.type === 'notification.created') {
            const payload = event.payload as
              | {
                  notification?: NotificationRecord;
                  unreadCount?: number;
                  showToast?: boolean;
                }
              | undefined;
            const created = payload?.notification;
            if (created) {
              setNotifications((prev) => {
                const withoutDup = prev.filter((item) => item.id !== created.id);
                return [created, ...withoutDup].slice(0, 100);
              });
              if (payload?.showToast) {
                const text = created.message
                  ? `${created.title}: ${created.message}`
                  : created.title;
                const isUpdater = Boolean(
                  created.eventType?.startsWith('updater.') ||
                    created.actionTarget?.section === 'updater',
                );
                const target: NotificationActionTarget | null =
                  created.actionTarget && onNavigateTarget
                    ? isUpdater && created.actionTarget.surface === 'settings'
                      ? { ...created.actionTarget, section: 'updater' }
                      : created.actionTarget
                    : null;

                showToast(text, {
                  variant: created.level,
                  id: `notif-${created.id}`,
                  durationMs: isUpdater ? 8000 : undefined,
                  action: target
                    ? {
                        label:
                          target.surface === 'settings'
                            ? 'Mở Cài đặt'
                            : 'Xem ngay',
                        onClick: () => {
                          void onNavigateTarget?.(target);
                        },
                      }
                    : undefined,
                });
              }
            }
            if (typeof payload?.unreadCount === 'number') {
              setUnreadCount(payload.unreadCount);
            }
          } else if (event.type === 'notification.updated') {
            const payload = event.payload as
              | { notification?: NotificationRecord; unreadCount?: number }
              | undefined;
            const updated = payload?.notification;
            if (updated) {
              setNotifications((prev) =>
                prev.map((item) => (item.id === updated.id ? updated : item)),
              );
            }
            if (typeof payload?.unreadCount === 'number') {
              setUnreadCount(payload.unreadCount);
            }
          } else if (event.type === 'notification.read') {
            const payload = event.payload as
              | { notificationId?: string; markAll?: boolean; unreadCount?: number }
              | undefined;
            const nowIso = new Date().toISOString();
            if (payload?.markAll) {
              setNotifications((prev) =>
                prev.map((item) =>
                  item.readAt ? item : { ...item, readAt: nowIso },
                ),
              );
            } else if (payload?.notificationId) {
              setNotifications((prev) =>
                prev.map((item) =>
                  item.id === payload.notificationId
                    ? { ...item, readAt: item.readAt || nowIso }
                    : item,
                ),
              );
            }
            if (typeof payload?.unreadCount === 'number') {
              setUnreadCount(payload.unreadCount);
            }
          } else if (event.type === 'notification.cleared') {
            const payload = event.payload as
              | { notificationId?: string; onlyRead?: boolean; unreadCount?: number }
              | undefined;
            if (payload?.notificationId) {
              setNotifications((prev) =>
                prev.filter((item) => item.id !== payload.notificationId),
              );
            } else if (payload?.onlyRead) {
              setNotifications((prev) => prev.filter((item) => !item.readAt));
            } else {
              setNotifications([]);
            }
            if (typeof payload?.unreadCount === 'number') {
              setUnreadCount(payload.unreadCount);
            }
          } else if (event.type === 'notification.settings.changed') {
            const payload = event.payload as
              | { settings?: { doNotDisturb?: boolean } }
              | undefined;
            if (typeof payload?.settings?.doNotDisturb === 'boolean') {
              setDoNotDisturb(payload.settings.doNotDisturb);
            }
          }
        })
      : null;

    const unsubscribeNavigate = api.onNotificationNavigate
      ? api.onNotificationNavigate((target) => {
          if (target && onNavigateTarget) {
            void onNavigateTarget(target);
          }
        })
      : null;

    return () => {
      unsubscribeDomain?.();
      unsubscribeNavigate?.();
    };
  }, [onNavigateTarget, refresh, showToast]);

  const markRead = useCallback(async (notificationId: string) => {
    const api = window.podcastStudioApi;
    if (!api?.markNotificationRead || !notificationId) return;
    await api.markNotificationRead(notificationId);
  }, []);

  const markAllRead = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.markAllNotificationsRead) return;
    await api.markAllNotificationsRead();
  }, []);

  const deleteNotification = useCallback(async (notificationId: string) => {
    const api = window.podcastStudioApi;
    if (!api?.deleteNotification || !notificationId) return;
    await api.deleteNotification(notificationId);
  }, []);

  const clearNotifications = useCallback(async (onlyRead = false) => {
    const api = window.podcastStudioApi;
    if (!api?.clearNotifications) return;
    await api.clearNotifications({ onlyRead });
  }, []);

  const toggleDoNotDisturb = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.setNotificationDnd) return;
    const next = !doNotDisturb;
    setDoNotDisturb(next);
    try {
      const updated = await api.setNotificationDnd(next);
      setDoNotDisturb(Boolean(updated?.doNotDisturb));
      showToast(
        next
          ? 'Đã bật Không làm phiền (tạm ẩn OS & kênh ngoài).'
          : 'Đã tắt chế độ Không làm phiền.',
        { variant: 'info' },
      );
    } catch (error) {
      setDoNotDisturb(!next);
      showToast(
        error instanceof Error ? error.message : 'Không thể đổi trạng thái DND.',
        { variant: 'error' },
      );
    }
  }, [doNotDisturb, showToast]);

  return {
    notifications,
    unreadCount,
    doNotDisturb,
    isLoading,
    refresh,
    markRead,
    markAllRead,
    deleteNotification,
    clearNotifications,
    toggleDoNotDisturb,
  };
}
