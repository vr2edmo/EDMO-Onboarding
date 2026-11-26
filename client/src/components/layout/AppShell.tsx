import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router';
import { Eye, LogOut, PanelLeftClose, PanelLeftOpen, type LucideIcon } from 'lucide-react';
import { ROLE_LABELS, isEdmoStaff } from '@tce/shared';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { Logo } from '../ui/Logo.tsx';
import { NotificationsMenu } from './NotificationsMenu.tsx';
import { Badge } from '../ui/Badge.tsx';
import { Button } from '../ui/Button.tsx';
import { cn } from '../../lib/cn.ts';
import { isTyping } from '../../lib/keyboard.ts';
import { readStored, writeStored } from '../../lib/storage.ts';
import {
  LayoutContext,
  NAV_COLLAPSED_KEY,
  NAV_TOGGLE_KEY,
  type LayoutState,
} from './layoutState.ts';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Match only the exact path (for index routes). */
  end?: boolean;
}

export interface AppShellProps {
  /** Items for the primary navigation. */
  nav: NavItem[];
  /** Optional block above the nav, e.g. the current workspace. */
  context?: ReactNode;
  /** What stands in for `context` while the navigation is folded to the rail; nothing by default. */
  contextCompact?: ReactNode;
  /** Let the page use the whole window instead of the 1440 px content column (Review). */
  wide?: boolean;
  children: ReactNode;
}

/**
 * Side navigation plus a scrolling content column (Desktop · 1440 layout). The navigation
 * folds to a 64 px icon rail: by its toggle or "[", remembered in this browser, or for the
 * time being when a page asks (Review while a record is open).
 */
export function AppShell({ nav, context, contextCompact, wide = false, children }: AppShellProps) {
  const { user, viewAs, logout } = useAuth();
  const [initial] = useState(() => readStored(NAV_COLLAPSED_KEY) === '1');
  const [collapsed, setCollapsed] = useState(initial);
  // The user's own choice outlives a page's temporary fold. Both live in refs so the callbacks
  // handed to pages keep their identity and a page effect can depend on them safely.
  const pref = useRef(initial);
  const current = useRef(initial);
  useEffect(() => {
    current.current = collapsed;
  }, [collapsed]);

  const toggleNav = useCallback(() => {
    const next = !current.current;
    pref.current = next;
    writeStored(NAV_COLLAPSED_KEY, next ? '1' : '0');
    setCollapsed(next);
  }, []);
  const setNavAutoCollapsed = useCallback((on: boolean) => {
    setCollapsed(on || pref.current);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== NAV_TOGGLE_KEY || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      toggleNav();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleNav]);

  const layout = useMemo<LayoutState>(
    () => ({ navCollapsed: collapsed, toggleNav, setNavAutoCollapsed }),
    [collapsed, toggleNav, setNavAutoCollapsed],
  );

  return (
    <LayoutContext.Provider value={layout}>
      <div className="flex min-h-screen bg-page">
        <aside
          className={cn(
            'sticky top-0 flex h-screen shrink-0 flex-col overflow-hidden border-r border-line bg-surface transition-[width] duration-200 ease-out',
            collapsed ? 'w-16' : 'w-(--width-sidebar)',
          )}
        >
          <div
            className={cn(
              'flex pb-4 pt-5',
              collapsed ? 'flex-col items-center gap-2 px-4' : 'items-center justify-between px-5',
            )}
          >
            <Logo compact={collapsed} />
            <button
              type="button"
              onClick={toggleNav}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
              title={`${collapsed ? 'Expand' : 'Collapse'} navigation (${NAV_TOGGLE_KEY})`}
              className="flex size-8 shrink-0 items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-ghost-hover hover:text-ink"
            >
              {collapsed ? (
                <PanelLeftOpen className="size-4" aria-hidden />
              ) : (
                <PanelLeftClose className="size-4" aria-hidden />
              )}
            </button>
          </div>
          {collapsed ? (
            contextCompact ? (
              <div className="px-3 pb-3">{contextCompact}</div>
            ) : null
          ) : context ? (
            <div className="px-3 pb-3">{context}</div>
          ) : null}
          <nav className="flex flex-1 flex-col gap-0.5 px-3" aria-label="Primary">
            {nav.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                title={collapsed ? label : undefined}
                className={({ isActive }) =>
                  cn(
                    'flex h-9 items-center whitespace-nowrap rounded-md type-body-md transition-colors',
                    collapsed ? 'justify-center px-0' : 'gap-3 px-3',
                    isActive
                      ? 'bg-brand-soft font-semibold text-ink-brand'
                      : 'font-medium text-ink-secondary hover:bg-ghost-hover hover:text-ink',
                  )
                }
              >
                <Icon className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
                <span className={collapsed ? 'sr-only' : undefined}>{label}</span>
              </NavLink>
            ))}
          </nav>
          {user ? (
            <div className="border-t border-line p-3">
              {collapsed ? (
                <div className="flex flex-col items-center gap-1">
                  <span
                    role="img"
                    aria-label={user.name}
                    title={`${user.name} · ${ROLE_LABELS[user.role]}`}
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-soft type-body-sm font-semibold text-ink-brand"
                  >
                    {initials(user.name)}
                  </span>
                  <NotificationsMenu compact />
                  <SignOutButton onClick={() => void logout()} />
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-3 rounded-md px-2 py-1.5">
                    <span
                      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-soft type-body-sm font-semibold text-ink-brand"
                      aria-hidden
                    >
                      {initials(user.name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate type-body-md font-medium text-ink">{user.name}</p>
                      <p className="truncate type-body-sm text-ink-tertiary">{user.email}</p>
                    </div>
                    <NotificationsMenu compact={false} />
                    <SignOutButton onClick={() => void logout()} />
                  </div>
                  <div className="px-2 pb-1 pt-1.5">
                    <Badge tone={isEdmoStaff(user.role) ? 'brand' : 'neutral'}>
                      {ROLE_LABELS[user.role]}
                    </Badge>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </aside>
        <main className="min-w-0 flex-1">
          {viewAs ? <ViewAsBanner session={viewAs} /> : null}
          <div className={cn('py-8', wide ? 'px-6' : 'mx-auto max-w-(--container-page) px-10')}>
            {children}
          </div>
        </main>
      </div>
    </LayoutContext.Provider>
  );
}

/** Shown to EDMO staff while they look at the console as the client: read-only, with the way out. */
function ViewAsBanner({ session }: { session: { institutionName: string } }) {
  const { endViewAs } = useAuth();
  const navigate = useNavigate();
  const [ending, setEnding] = useState(false);
  async function exit() {
    setEnding(true);
    try {
      await endViewAs();
      void navigate('/institutions');
    } finally {
      setEnding(false);
    }
  }
  return (
    <div
      role="status"
      className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-warning-line bg-warning-soft px-6 py-2"
    >
      <p className="flex items-center gap-2 type-body-sm text-warning">
        <Eye className="size-4" aria-hidden />
        <span>
          Viewing as the Client Admin of <strong>{session.institutionName}</strong>. Read-only:
          nothing you click changes anything, and this session is in their audit log.
        </span>
      </p>
      <Button size="sm" variant="secondary" loading={ending} onClick={() => void exit()}>
        Exit view-as
      </Button>
    </div>
  );
}

function SignOutButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Sign out"
      aria-label="Sign out"
      className="flex size-8 shrink-0 items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-ghost-hover hover:text-ink"
    >
      <LogOut className="size-4" aria-hidden />
    </button>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
}
