import { createBrowserRouter, Navigate } from 'react-router';
import { Root } from './components/layout/Root.tsx';
import { HomeRedirect, RequireAuth, RequirePermission, RequireRole } from './auth/guards.tsx';
import { WorkspaceLayout, WorkspaceHome } from './components/layout/WorkspaceLayout.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { InstitutionsPage } from './pages/InstitutionsPage.tsx';
import { StaffPage } from './pages/StaffPage.tsx';
import { SourcesPage } from './pages/SourcesPage.tsx';
import { SourceViewerPage } from './pages/SourceViewerPage.tsx';
import { ReviewPage } from './pages/ReviewPage.tsx';
import { ExportPage } from './pages/ExportPage.tsx';
import { AuditPage } from './pages/AuditPage.tsx';
import { ProductsPage } from './pages/ProductsPage.tsx';
import { RequestsPage } from './pages/RequestsPage.tsx';
import { ContractPage } from './pages/ContractPage.tsx';
import { RequestsInboxPage } from './pages/RequestsInboxPage.tsx';
import { ProductCatalogPage } from './pages/ProductCatalogPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { UsagePage } from './pages/UsagePage.tsx';
import { BillingPage } from './pages/BillingPage.tsx';
import { TeamPage } from './pages/TeamPage.tsx';
import { InvitePage } from './pages/InvitePage.tsx';
import { ConnectorsPage } from './pages/ConnectorsPage.tsx';
import { ConnectorPage } from './pages/ConnectorPage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { RouteErrorPage } from './pages/RouteErrorPage.tsx';

export const router = createBrowserRouter([
  {
    element: <Root />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/invite/:token', element: <InvitePage /> },
      {
        element: <RequireAuth />,
        children: [
          { index: true, element: <HomeRedirect /> },
          {
            element: <RequireRole roles={['super_admin', 'admin']} />,
            children: [
              { path: '/institutions', element: <InstitutionsPage /> },
              { path: '/workspaces', element: <Navigate to="/institutions" replace /> },
              { path: '/requests', element: <RequestsInboxPage /> },
            ],
          },
          {
            element: <RequirePermission permission="productCatalog.manage" />,
            children: [{ path: '/products', element: <ProductCatalogPage /> }],
          },
          {
            element: <RequirePermission permission="settings.manage" />,
            children: [{ path: '/settings', element: <SettingsPage /> }],
          },
          {
            element: <RequirePermission permission="staff.manage" />,
            children: [{ path: '/staff', element: <StaffPage /> }],
          },
          {
            path: '/w/:institutionId',
            element: <WorkspaceLayout />,
            children: [
              { index: true, element: <WorkspaceHome /> },
              { path: 'sources', element: <SourcesPage /> },
              { path: 'sources/:sourceId', element: <SourceViewerPage /> },
              { path: 'review', element: <ReviewPage /> },
              { path: 'export', element: <ExportPage /> },
              { path: 'audit', element: <AuditPage /> },
              { path: 'products', element: <ProductsPage /> },
              { path: 'requests', element: <RequestsPage /> },
              { path: 'contract', element: <ContractPage /> },
              { path: 'usage', element: <UsagePage /> },
              { path: 'billing', element: <BillingPage /> },
              { path: 'team', element: <TeamPage /> },
              { path: 'connectors', element: <ConnectorsPage /> },
              { path: 'connectors/:connectorId', element: <ConnectorPage /> },
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);
