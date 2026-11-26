import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Bell } from 'lucide-react';
import { useMarkNotificationsRead, useNotifications } from '../../api/notifications.ts';
import { Button } from '../ui/Button.tsx';
import { cn } from '../../lib/cn.ts';
import { formatRelativeTime } from '../../lib/format.ts';

/** The bell: unread count and the latest in-app notifications. */
export function NotificationsMenu({ compact }: { compact: boolean }) {
  const notifications = useNotifications();
  const markRead = useMarkNotificationsRead();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = notifications.data?.unread ?? 0;

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={unread ? `${unread} unread notifications` : 'Notifications'}
        aria-expanded={open}
        title="Notifications"
        className={cn(
          'relative flex size-8 shrink-0 items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-ghost-hover hover:text-ink',
        )}
      >
        <Bell className="size-4" aria-hidden />
        {unread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 type-caption font-semibold text-ink-on-brand">
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        // Fixed to the window's bottom-left corner so the sidebar's overflow clipping and its
        // folded width never cut the list off.
        <div
          className={cn(
            'fixed bottom-16 z-40 w-80 rounded-lg border border-line bg-surface shadow-overlay',
            compact ? 'left-16' : 'left-3',
          )}
        >
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <p className="type-body-sm font-semibold text-ink">Notifications</p>
            {unread > 0 ? (
              <Button variant="ghost" size="sm" onClick={() => void markRead.mutateAsync('all')}>
                Mark all read
              </Button>
            ) : null}
          </div>
          <ul className="max-h-80 overflow-y-auto">
            {(notifications.data?.items ?? []).length === 0 ? (
              <li className="px-3 py-6 text-center type-body-sm text-ink-tertiary">Nothing yet.</li>
            ) : (
              notifications.data!.items.map((n) => {
                const body = (
                  <>
                    <span className="flex items-start justify-between gap-2">
                      <span
                        className={cn(
                          'type-body-sm',
                          n.readAt ? 'text-ink-secondary' : 'font-semibold text-ink',
                        )}
                      >
                        {n.title}
                      </span>
                      {!n.readAt ? (
                        <span
                          className="mt-1.5 size-1.5 shrink-0 rounded-full bg-brand"
                          aria-hidden
                        />
                      ) : null}
                    </span>
                    <span className="block type-body-sm text-ink-secondary">{n.body}</span>
                    <span className="block type-caption text-ink-tertiary">
                      {formatRelativeTime(n.createdAt)}
                    </span>
                  </>
                );
                const className =
                  'block border-b border-line-subtle px-3 py-2 last:border-0 hover:bg-page';
                return (
                  <li key={n.id}>
                    {n.href ? (
                      <Link
                        to={n.href}
                        className={className}
                        onClick={() => {
                          if (!n.readAt) void markRead.mutateAsync(n.id);
                          setOpen(false);
                        }}
                      >
                        {body}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className={cn(className, 'w-full text-left')}
                        onClick={() => !n.readAt && void markRead.mutateAsync(n.id)}
                      >
                        {body}
                      </button>
                    )}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
