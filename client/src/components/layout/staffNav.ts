import { Building2, Inbox, Package, Settings, Users, type LucideIcon } from 'lucide-react';
import type { Permission, PublicUser } from '@tce/shared';
import { hasPermission } from '@tce/shared';
import type { NavItem } from './AppShell.tsx';

interface StaffNavItem extends NavItem {
  icon: LucideIcon;
  permission: Permission | null;
}

const ITEMS: StaffNavItem[] = [
  { to: '/institutions', label: 'Portfolio', icon: Building2, end: true, permission: null },
  { to: '/requests', label: 'Requests inbox', icon: Inbox, permission: 'requests.manage' },
  { to: '/products', label: 'Product catalog', icon: Package, permission: 'productCatalog.manage' },
  { to: '/staff', label: 'EDMO staff', icon: Users, permission: 'staff.manage' },
  { to: '/settings', label: 'Settings', icon: Settings, permission: 'settings.manage' },
];

/** The EDMO staff navigation: only the screens this user may open. */
export function staffNav(user: PublicUser | null): NavItem[] {
  if (!user) return [];
  return ITEMS.filter((i) => i.permission === null || hasPermission(user, i.permission)).map(
    ({ to, label, icon, end }) => ({ to, label, icon, end }),
  );
}
