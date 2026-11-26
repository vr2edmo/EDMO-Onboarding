import { createContext, useContext } from 'react';
import { Link, Navigate, Outlet, useMatch, useParams } from 'react-router';
import {
  Building2,
  Cable,
  ChevronLeft,
  ClipboardCheck,
  Download,
  FileSignature,
  Files,
  Gauge,
  LayoutDashboard,
  Receipt,
  Package,
  ScrollText,
  Send,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { Institution, Permission } from '@tce/shared';
import { TERM_SYSTEM_LABELS, isEdmoStaff } from '@tce/shared';
import { useInstitution } from '../../api/institutions.ts';
import { ApiError } from '../../api/client.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { useCanIn } from '../../auth/permissions.ts';
import { AppShell, type NavItem } from './AppShell.tsx';
import { FullPageSpinner } from '../ui/Spinner.tsx';
import { EmptyState, FullPageError } from '../ui/States.tsx';
import { Button } from '../ui/Button.tsx';
import { Badge } from '../ui/Badge.tsx';
import { OverviewPage } from '../../pages/OverviewPage.tsx';
import { cn } from '../../lib/cn.ts';

const WorkspaceContext = createContext<Institution | null>(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useWorkspace(): Institution {
  const ws = useContext(WorkspaceContext);
  if (!ws) throw new Error('useWorkspace must be used inside WorkspaceLayout');
  return ws;
}

interface WorkspaceNavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  permission: Permission;
  end?: boolean;
}

/** Every workspace screen and the permission that shows it. Order is the navigation order. */
const WORKSPACE_NAV: WorkspaceNavItem[] = [
  { path: '', label: 'Overview', icon: LayoutDashboard, permission: 'institution.view', end: true },
  { path: '/products', label: 'Products', icon: Package, permission: 'products.view' },
  { path: '/usage', label: 'Usage', icon: Gauge, permission: 'usage.view' },
  { path: '/billing', label: 'Billing', icon: Receipt, permission: 'billing.view' },
  { path: '/contract', label: 'Contract', icon: FileSignature, permission: 'billing.view' },
  { path: '/requests', label: 'Requests', icon: Send, permission: 'requests.view' },
  { path: '/team', label: 'Team', icon: Users, permission: 'team.view' },
  { path: '/connectors', label: 'Connectors', icon: Cable, permission: 'connectors.view' },
  { path: '/sources', label: 'Sources', icon: Files, permission: 'catalog.view' },
  { path: '/review', label: 'Review', icon: ClipboardCheck, permission: 'catalog.view' },
  { path: '/export', label: 'Export', icon: Download, permission: 'catalog.manage' },
  { path: '/audit', label: 'Audit log', icon: ScrollText, permission: 'audit.view' },
];

// eslint-disable-next-line react-refresh/only-export-components
export function workspaceNav(
  institutionId: string,
  can: (permission: Permission) => boolean,
): NavItem[] {
  const base = `/w/${institutionId}`;
  return WORKSPACE_NAV.filter((i) => can(i.permission)).map(({ path, label, icon, end }) => ({
    to: `${base}${path}`,
    label,
    icon,
    end,
  }));
}

/** Loads the institution for /w/:institutionId and provides it to the workspace screens. */
export function WorkspaceLayout() {
  const { institutionId = '' } = useParams();
  const { user } = useAuth();
  const can = useCanIn(institutionId);
  const institution = useInstitution(institutionId);
  // Review lays a table beside a record editor, so it gets the whole window, not the column.
  const wide = Boolean(useMatch('/w/:institutionId/review'));
  const staff = user ? isEdmoStaff(user.role) : false;

  if (institution.isPending) return <FullPageSpinner label="Opening institution" />;

  if (institution.isError) {
    const err = institution.error;
    if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
      return <NoWorkspace status={err.status} isStaff={staff} />;
    }
    return <FullPageError error={err} />;
  }

  const nav = workspaceNav(institutionId, can);
  const ws = institution.data;
  const context = (
    <div className="rounded-md border border-line bg-page p-3">
      {staff ? (
        <Link
          to="/institutions"
          className="mb-2 inline-flex items-center gap-1 type-body-sm font-medium text-ink-tertiary hover:text-ink"
        >
          <ChevronLeft className="size-3.5" aria-hidden /> All institutions
        </Link>
      ) : (
        <p className="mb-1.5 type-overline text-ink-tertiary">Institution</p>
      )}
      <p className="truncate type-body-md font-semibold text-ink" title={ws.name}>
        {ws.name}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1">
        <Badge tone="neutral">{ws.catalogYear}</Badge>
        <Badge tone="neutral">{TERM_SYSTEM_LABELS[ws.termSystem]}</Badge>
        {ws.state ? <Badge tone="neutral">{ws.state}</Badge> : null}
      </div>
    </div>
  );

  const compactClasses =
    'flex h-10 items-center justify-center rounded-md border border-line bg-page text-ink-secondary';
  const contextCompact = staff ? (
    <Link
      to="/institutions"
      title={`${ws.name} · All institutions`}
      className={cn(compactClasses, 'transition-colors hover:text-ink')}
    >
      <Building2 className="size-4" aria-hidden />
    </Link>
  ) : (
    <div title={ws.name} className={compactClasses}>
      <Building2 className="size-4" aria-hidden />
    </div>
  );

  return (
    <WorkspaceContext.Provider value={ws}>
      <AppShell nav={nav} context={context} contextCompact={contextCompact} wide={wide}>
        <Outlet />
      </AppShell>
    </WorkspaceContext.Provider>
  );
}

/** The index route: the overview when allowed, otherwise the first screen the user may see. */
export function WorkspaceHome() {
  const ws = useWorkspace();
  const can = useCanIn(ws.id);
  if (can('institution.view')) return <OverviewPage />;
  const [first] = workspaceNav(ws.id, can);
  if (first) return <Navigate to={first.to} replace />;
  return (
    <EmptyState
      title="Nothing to show yet"
      description="Your account has no permissions in this institution. Ask your Client Admin to grant some."
    />
  );
}

function NoWorkspace({ status, isStaff }: { status: number; isStaff: boolean }) {
  const { logout } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center bg-page">
      <EmptyState
        icon={<Building2 aria-hidden />}
        title={status === 403 ? 'This institution is not yours' : 'Institution not found'}
        description={
          status === 403
            ? isStaff
              ? 'This institution is not assigned to you. A Super Admin can assign it on the EDMO staff screen.'
              : 'Your account belongs to a different institution. Open your own to continue.'
            : 'The institution may have been removed, or the link is wrong.'
        }
        action={
          isStaff ? (
            <Button variant="secondary" onClick={() => (window.location.href = '/institutions')}>
              All institutions
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => (window.location.href = '/')}>
                My institution
              </Button>
              <Button variant="ghost" onClick={() => void logout()}>
                Sign out
              </Button>
            </>
          )
        }
      />
    </div>
  );
}
