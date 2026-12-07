import { useEffect, useId, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, Play } from 'lucide-react';
import {
  fetchNotificationUnreadCount,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../api';
import {
  formatNotificationTime,
  isSafeNotificationActionUrl,
  NOTIFICATIONS_CHANGED_EVENT,
  notifyNotificationsChanged,
  notificationResults,
} from '../../utils/notifications';
import NotificationTypeIcon from './NotificationTypeIcon';
import ProfileMenu from './ProfileMenu';
import TopNavigation from './TopNavigation';
import HeaderSearch from './HeaderSearch';
import useHeaderDisclosure from './useHeaderDisclosure';
import { useI18n } from '../../i18n/I18nProvider';

const NOTIFICATION_DROPDOWN_LIMIT = 5;

export default function Header({
  searchQuery,
  onSearchQueryChange,
  user,
  authLoading,
  onLoginRequest,
  onLogout,
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useI18n();
  const isAuthenticated = Boolean(user) && !authLoading;
  const {
    open: notificationsOpen, setOpen: setNotificationsOpen, scopeRef: notificationRef,
    triggerRef, onKeyDown, onBlur,
  } = useHeaderDisclosure();
  const notificationsId = useId();
  const [notifications, setNotifications] = useState([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState('');
  const [notificationFilter, setNotificationFilter] = useState('all');
  const [unreadCount, setUnreadCount] = useState(0);
  const [markAllLoading, setMarkAllLoading] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) {
      setUnreadCount(0);
      setNotifications([]);
      setNotificationsOpen(false);
      return undefined;
    }

    let cancelled = false;
    const loadCount = async () => {
      try {
        const data = await fetchNotificationUnreadCount();
        if (!cancelled) {
          setUnreadCount(Number(data?.unread_count || 0));
        }
      } catch (error) {
        if (!cancelled) {
          setUnreadCount(0);
        }
      }
    };

    loadCount();
    const handleNotificationsChanged = () => {
      loadCount();
    };
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, handleNotificationsChanged);
    const intervalId = window.setInterval(loadCount, 60000);
    return () => {
      cancelled = true;
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, handleNotificationsChanged);
      window.clearInterval(intervalId);
    };
  }, [isAuthenticated, user?.id]);

  useEffect(() => {
    if (!notificationsOpen || !isAuthenticated) return undefined;

    let cancelled = false;
    setNotificationsLoading(true);
    setNotificationsError('');
    fetchNotifications({
      limit: NOTIFICATION_DROPDOWN_LIMIT,
      unreadOnly: notificationFilter === 'unread',
    })
      .then((data) => {
        if (!cancelled) setNotifications(notificationResults(data));
      })
      .catch((error) => {
        if (!cancelled) setNotificationsError(error?.message || t('notifications.loadError'));
      })
      .finally(() => {
        if (!cancelled) setNotificationsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [notificationsOpen, isAuthenticated, notificationFilter, user?.id]);

  useEffect(() => {
    setNotificationsOpen(false);
  }, [location.pathname, location.search]);

  const handleNotificationClick = async (notification) => {
    const wasUnread = !notification.is_read;
    try {
      await markNotificationRead(notification.id);
      setNotifications((items) => (
        notificationFilter === 'unread'
          ? items.filter((item) => item.id !== notification.id)
          : items.map((item) => (item.id === notification.id ? { ...item, is_read: true } : item))
      ));
      if (wasUnread) {
        setUnreadCount((count) => Math.max(0, count - 1));
        notifyNotificationsChanged();
      }
    } catch (error) {
      setNotificationsError(error?.message || t('notifications.updateOneError'));
      return;
    }

    const actionUrl = String(notification.action_url || '').trim();
    if (isSafeNotificationActionUrl(actionUrl)) {
      setNotificationsOpen(false);
      navigate(actionUrl);
    }
  };

  const handleMarkAllRead = async () => {
    setMarkAllLoading(true);
    setNotificationsError('');
    try {
      await markAllNotificationsRead();
      setUnreadCount(0);
      setNotifications((items) => (
        notificationFilter === 'unread'
          ? []
          : items.map((item) => ({ ...item, is_read: true }))
      ));
      notifyNotificationsChanged();
    } catch (error) {
      setNotificationsError(error?.message || t('notifications.updateError'));
    } finally {
      setMarkAllLoading(false);
    }
  };

  return (
    <header className="sticky top-0 z-50 border-b border-[var(--border-subtle)] bg-[var(--surface)] shadow-token-xs">
      <div className="mx-auto flex min-h-[4.25rem] max-w-[1720px] items-center px-2 py-1.5 min-[360px]:gap-2 sm:px-5 lg:px-7">
        <Link
          to="/"
          className="focus-ring me-auto inline-flex min-w-0 items-center gap-1.5 rounded-control sm:gap-2 min-[1184px]:me-0"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-[0.7rem] bg-[image:var(--accent-gradient)] text-[var(--accent-inverse)] shadow-token-xs sm:size-9" aria-hidden="true">
            <Play size={16} fill="currentColor" />
          </span>
          <span dir="ltr" className="min-w-0 text-left leading-none [overflow-wrap:anywhere]">
            <span className="block font-[var(--font-display)] text-[0.86rem] font-extrabold tracking-tight text-[var(--text-primary)] sm:text-lg">TalkingSlides</span>
            <span className="mt-0.5 hidden text-[0.68rem] text-[var(--text-secondary)] min-[360px]:block">VISUS VidLab</span>
          </span>
        </Link>
        <div className="min-w-0 min-[1184px]:flex-1">
          <TopNavigation user={isAuthenticated ? user : null} />
        </div>

        <div className="flex min-w-0 shrink-0 items-center sm:gap-1">
          <HeaderSearch searchQuery={searchQuery} onSearchQueryChange={onSearchQueryChange} />
          {isAuthenticated && (
            <div ref={notificationRef} onKeyDown={onKeyDown} onBlur={onBlur} className="block sm:relative">
              <button
                type="button"
                ref={triggerRef}
                className="header-icon relative"
                aria-label={unreadCount > 0
                  ? t('notifications.unreadButton', { count: unreadCount > 99 ? '99+' : unreadCount })
                  : t('notifications.title')}
                aria-expanded={notificationsOpen}
                aria-controls={notificationsOpen ? notificationsId : undefined}
                onClick={() => setNotificationsOpen((open) => !open)}
              >
                <Bell size={18} aria-hidden="true" />
                {unreadCount > 0 && (
                  <span aria-hidden="true" className="pointer-events-none absolute -right-0.5 top-0 text-[0.68rem] font-extrabold leading-none text-[var(--accent-primary)] drop-shadow-[0_1px_1px_var(--surface-container-low)]">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div id={notificationsId} className="motion-popover-in absolute inset-x-2 top-full z-[60] mt-3 overflow-hidden rounded-card border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-token-lg sm:inset-x-auto sm:end-0 sm:w-[22rem]">
                  <div className="flex items-center justify-between border-b border-[color:var(--border-subtle)] px-4 py-3">
                    <div>
                      <p className="text-sm font-semibold">{t('notifications.title')}</p>
                      <p className="text-xs text-[var(--outline)]">{t('notifications.unread', { count: unreadCount })}</p>
                    </div>
                    <button
                      type="button"
                      className="focus-ring motion-interactive inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[color:var(--hover-accent-soft)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                      onClick={handleMarkAllRead}
                      disabled={markAllLoading || unreadCount === 0}
                    >
                      <CheckCheck size={14} />
                      {t('notifications.markAllRead')}
                    </button>
                  </div>

                  <div className="flex items-center gap-1 border-b border-[color:var(--border-subtle)] px-3 py-2">
                    {['all', 'unread'].map((filter) => {
                      const selected = notificationFilter === filter;
                      return (
                        <button
                          key={filter}
                          type="button"
                          onClick={() => setNotificationFilter(filter)}
                          className={`focus-ring motion-interactive h-8 rounded-full px-3 text-xs font-semibold capitalize ${
                            selected
                              ? 'bg-[color:var(--hover-accent-soft)] text-[var(--accent-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[color:var(--hover-accent-soft)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {filter === 'unread' ? t('notifications.unreadFilter') : t('notifications.all')}
                        </button>
                      );
                    })}
                  </div>

                  <div className="max-h-[calc(100vh-15rem)] overflow-y-auto md:max-h-[26rem]">
                    {notificationsLoading && (
                      <div className="px-4 py-6 text-sm text-[var(--text-secondary)]">
                        <p className="font-semibold text-[var(--text-primary)]">{t('notifications.loadingTitle')}</p>
                        <p className="mt-1 text-xs">{t('notifications.loadingBody')}</p>
                      </div>
                    )}

                    {!notificationsLoading && notificationsError && (
                      <div className="px-4 py-6 text-sm text-[color:var(--feedback-danger-fg)]">
                        <p className="font-semibold">{t('notifications.loadErrorTitle')}</p>
                        <p className="mt-1 text-xs">{notificationsError}</p>
                      </div>
                    )}

                    {!notificationsLoading && !notificationsError && notifications.length === 0 && (
                      <div className="px-4 py-7 text-sm text-[var(--text-secondary)]">
                        <p className="font-semibold text-[var(--text-primary)]">
                          {notificationFilter === 'unread' ? t('notifications.noneUnread') : t('notifications.none')}
                        </p>
                        <p className="mt-1 text-xs">
                          {notificationFilter === 'unread'
                            ? t('notifications.noneUnreadBody')
                            : t('notifications.noneBody')}
                        </p>
                      </div>
                    )}

                    {!notificationsLoading && !notificationsError && notifications.map((notification) => {
                      const unread = !notification.is_read;
                      return (
                        <button
                          key={notification.id}
                          type="button"
                          className={`focus-ring motion-interactive block w-full border-b border-[color:var(--border-subtle)] px-4 py-3 text-start last:border-b-0 hover:bg-[color:var(--hover-accent-soft)] ${unread ? 'bg-[color:var(--surface-container-low)]' : ''}`}
                          onClick={() => handleNotificationClick(notification)}
                        >
                          <div className="flex items-start gap-3">
                            <NotificationTypeIcon eventType={notification.event_type} size="sm" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                                {notification.title}
                              </p>
                              {notification.body && (
                                <p className="mt-1 line-clamp-2 text-xs leading-5 text-[var(--text-secondary)]">
                                  {notification.body}
                                </p>
                              )}
                              <div className="mt-2 flex items-center gap-2 text-[0.7rem] font-medium text-[var(--outline)]">
                                <span>{formatNotificationTime(notification.created_at)}</span>
                                {notification.action_url && <span>{t('notifications.open')}</span>}
                              </div>
                            </div>
                            {unread && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[var(--accent-primary)]" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="border-t border-[color:var(--border-subtle)] p-2">
                    <Link
                      to="/notifications"
                      onClick={() => setNotificationsOpen(false)}
                      className="focus-ring motion-interactive flex h-9 items-center justify-center rounded-full text-sm font-semibold text-[var(--text-primary)] hover:bg-[color:var(--hover-accent-soft)]"
                    >
                      {t('notifications.viewAll')}
                    </Link>
                  </div>
                </div>
              )}
            </div>
          )}

          <ProfileMenu
            user={user}
            authLoading={authLoading}
            onLoginRequest={onLoginRequest}
            onLogout={onLogout}
          />
        </div>
      </div>
    </header>
  );
}
