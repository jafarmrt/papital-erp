import React, { lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { User } from '../types';
import { PageLoader } from './PageLoader';
import { ProtectedRoute } from './auth/ProtectedRoute';
import TimezoneProvider from './providers/TimezoneProvider';
import { ConfirmDialogHost } from './ConfirmDialogHost';
import { ErrorBoundary } from './ErrorBoundary';
import { reloadOnceForNewVersion } from '../lib/system/chunkReload';
import { NotFoundPage } from './NotFoundPage';

// Helper for resilient lazy loading with auto-retry and cache-busting reload
function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (error: any) {
      console.warn('Dynamic import failed, retrying module load...', error);
      try {
        await new Promise(r => setTimeout(r, 400));
        return await factory();
      } catch (err: any) {
        // OBS-R2-92: one automatic reload per guard window for a chunk that cannot be loaded, never a loop
        if (reloadOnceForNewVersion(err)) return new Promise(() => {});
        throw err;
      }
    }
  });
}

import Dashboard from '../pages/Dashboard';

// Lazy-loaded page components for Code Splitting (FE-001)
const InventoryStatusPage = lazyWithRetry(() => import('../pages/InventoryStatusPage'));
const CustomersPage = lazyWithRetry(() => import('../pages/CustomersPage'));
const PricingPage = lazyWithRetry(() => import('../pages/PricingPage'));
const GalleryPage = lazyWithRetry(() => import('../pages/GalleryPage'));
const MediaLibraryPage = lazyWithRetry(() => import('../pages/MediaLibraryPage'));
const MediaProductPage = lazyWithRetry(() => import('../pages/MediaProductPage'));
const DocumentsPage = lazyWithRetry(() => import('../pages/DocumentsPage'));
const CreateInvoicePage = lazyWithRetry(() => import('../pages/CreateInvoicePage'));
const InvoicesListPage = lazyWithRetry(() => import('../pages/InvoicesListPage'));
const InventoryAuditPage = lazyWithRetry(() => import('../pages/InventoryAuditPage'));
const SettingsPage = lazyWithRetry(() => import('../pages/SettingsPage'));
const UsersPage = lazyWithRetry(() => import('../pages/UsersPage'));
const ActivityLogsPage = lazyWithRetry(() => import('../pages/ActivityLogsPage'));
const TransactionsPage = lazyWithRetry(() => import('../pages/TransactionsPage'));
const ReservedItemsReportPage = lazyWithRetry(() => import('../pages/ReservedItemsReportPage'));
const StorefrontOrdersPage = lazyWithRetry(() => import('../pages/StorefrontOrdersPage'));
const StorefrontBuyersPage = lazyWithRetry(() => import('../pages/StorefrontBuyersPage'));
const StorefrontSettingsPage = lazyWithRetry(() => import('../pages/StorefrontSettingsPage'));
const StorefrontMenusPage = lazyWithRetry(() => import('../pages/StorefrontMenusPage'));
const StorefrontPagesPage = lazyWithRetry(() => import('../pages/StorefrontPagesPage'));
const StorefrontNewsPage = lazyWithRetry(() => import('../pages/StorefrontNewsPage'));
const StorefrontCollectionsPage = lazyWithRetry(() => import('../pages/StorefrontCollectionsPage'));
const StorefrontFormsPage = lazyWithRetry(() => import('../pages/StorefrontFormsPage'));
const StorefrontMessagesPage = lazyWithRetry(() => import('../pages/StorefrontMessagesPage'));
const StorefrontReviewsPage = lazyWithRetry(() => import('../pages/StorefrontReviewsPage'));
const StorefrontNoticesPage = lazyWithRetry(() => import('../pages/StorefrontNoticesPage'));
const ManagementReportsPage = lazyWithRetry(() => import('../pages/ManagementReportsPage'));
const ProjectsPage = lazyWithRetry(() => import('../pages/ProjectsPage'));
const ProjectDetailPage = lazyWithRetry(() => import('../pages/ProjectDetailPage'));
const ProjectInventoryPage = lazyWithRetry(() => import('../pages/ProjectInventoryPage'));
const ProcurementPage = lazyWithRetry(() => import('../pages/ProcurementPage'));
const ReorderAlertsPage = lazyWithRetry(() => import('../pages/ReorderAlertsPage'));
const PendingMaterialsPage = lazyWithRetry(() => import('../pages/PendingMaterialsPage'));
const TransfersPage = lazyWithRetry(() => import('../pages/TransfersPage'));
const DailyLogsPage = lazyWithRetry(() => import('../pages/DailyLogsPage'));
const PersonnelPage = lazyWithRetry(() => import('../pages/PersonnelPage'));
const PieceworkPayrollPage = lazyWithRetry(() => import('../pages/PieceworkPayrollPage'));
const SalesCommissionPage = lazyWithRetry(() => import('../pages/SalesCommissionPage'));
const MyCommissionPage = lazyWithRetry(() => import('../pages/MyCommissionPage'));
const MyPayslipsPage = lazyWithRetry(() => import('../pages/MyPayslipsPage'));
const WorkshopPage = lazyWithRetry(() => import('../pages/WorkshopPage'));
const CRMPage = lazyWithRetry(() => import('../pages/CRMPage'));
const AccountingPage = lazyWithRetry(() => import('../pages/AccountingPage'));
const ApprovalInboxPage = lazyWithRetry(() => import('../pages/ApprovalInboxPage'));
const WorkflowManagementPage = lazyWithRetry(() => import('../pages/WorkflowManagementPage'));
const DomainEventsPage = lazyWithRetry(() => import('../pages/DomainEventsPage'));
const ItemsPage = lazyWithRetry(() => import('../pages/ItemsPage'));

export interface AppRoutesProps {
  user: User;
  userPermissions: { permissions: string[]; isAdmin: boolean; roleName?: string };
  permissionsLoaded: boolean;
}

export function AppRoutes({ user, userPermissions, permissionsLoaded }: AppRoutesProps) {
  // OBS-R2-92: an error caught on one page is cleared when the user moves to another page
  const { pathname, search, key } = useLocation();
  // v12 phase 9a: the former settings tab «فروشگاه سایت» is the page /site-settings; its old address goes there for anyone
  if (pathname === '/settings' && new URLSearchParams(search).get('tab') === 'storefront') return <Navigate to="/site-settings" replace />;
  return (
    <Suspense fallback={<PageLoader />}>
      {/* V10-1.3: ساعت توافقی واحد — همه فرمتورها از display_timezone تنظیمات تغذیه می‌شوند */}
      <TimezoneProvider>
      {/* V10-3.1: هاست تایید استاندارد — همه confirm های Promise-based از اینجا رندر می‌شوند */}
      <ConfirmDialogHost />
      <ErrorBoundary resetKey={pathname}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
        {/* V10-5.0: وضعیت انبار = داشبورد تحلیلی و هوش تجاری انبار */}
        <Route path="/inventory-status" element={<ProtectedRoute page="/inventory-status" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><InventoryStatusPage /></ProtectedRoute>} />
        <Route path="/crm" element={
          <ProtectedRoute page="/crm" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <CRMPage user={user} />
          </ProtectedRoute>
        } />
        <Route path="/daily-logs" element={
          <ProtectedRoute page="/daily-logs" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <DailyLogsPage user={user} />
          </ProtectedRoute>
        } />
        <Route path="/reorder-alerts" element={
          <ProtectedRoute page="/reorder-alerts" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <ReorderAlertsPage user={user} />
          </ProtectedRoute>
        } />
        {/* V10-2.2: مسیر canonical واحد برای کالاها — تب محصول/مواد اولیه با query param (?type=raw_material) */}
        <Route path="/products" element={
          <ProtectedRoute page="/products" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <ItemsPage />
          </ProtectedRoute>
        } />
        <Route path="/transfers" element={
          <ProtectedRoute page="/transfers" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <TransfersPage user={user} />
          </ProtectedRoute>
        } />
        {/* V10-2.2: مسیر قدیمی /materials حفظ شد (redirect) */}
        <Route path="/materials" element={<Navigate to="/products?type=raw_material" replace />} />
        <Route path="/pending-materials" element={
          <ProtectedRoute page="/pending-materials" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <PendingMaterialsPage user={user} />
          </ProtectedRoute>
        } />
        <Route path="/gallery" element={
          <ProtectedRoute page="/gallery" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <GalleryPage user={user} />
          </ProtectedRoute>
        } />
        <Route path="/media-library" element={
          <ProtectedRoute page="/media-library" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <MediaLibraryPage user={user} />
          </ProtectedRoute>
        } />
        <Route path="/media-library/products/:itemId" element={
          <ProtectedRoute page="/media-library/products/:itemId" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <MediaProductPage user={user} />
          </ProtectedRoute>
        } />
        <Route path="/pricing" element={
          <ProtectedRoute page="/pricing" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <PricingPage />
          </ProtectedRoute>
        } />
        <Route path="/customers" element={
          <ProtectedRoute page="/customers" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <CustomersPage user={user} />
          </ProtectedRoute>
        } />
        <Route path="/receipts" element={
          <ProtectedRoute page="/receipts" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <DocumentsPage user={user} />
          </ProtectedRoute>
        } />
        {/* v10.0.213 (OBS-R1-102): حواله انبار در صفحه اسناد انبار ثبت می‌شود؛ پیش‌تر این نشانی فرم فاکتور فروش را باز می‌کرد */}
        <Route path="/remittances" element={<Navigate to="/receipts" replace />} />
        {/* v11 phase 6.3b: the links the seeded notification rules wrote before (stored notifications and rules keep them) */}
        <Route path="/items" element={<Navigate to="/products" replace />} />
        <Route path="/workflow-inbox" element={<Navigate to="/approval-inbox" replace />} />
        <Route path="/invoices/create" element={
          <ProtectedRoute page="/invoices/create" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <CreateInvoicePage user={user} />
          </ProtectedRoute>
        } />
        <Route path="/invoices" element={
          <ProtectedRoute page="/invoices" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            {/* a link into the list (`?search=1001`, a notice of the bell) opens it anew, also from the list itself */}
            <InvoicesListPage key={key} /></ProtectedRoute>
        } />
        <Route path="/audit" element={
          <ProtectedRoute page="/audit" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <InventoryAuditPage user={user} />
          </ProtectedRoute>
        } />
        <Route path="/projects" element={
          <ProtectedRoute page="/projects" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <ProjectsPage />
          </ProtectedRoute>
        } />
        <Route path="/projects/:projectId/:tab?" element={
          <ProtectedRoute page="/projects/:projectId/:tab?" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <ProjectDetailPage />
          </ProtectedRoute>
        } />
        <Route path="/project-inventory" element={
          <ProtectedRoute page="/project-inventory" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <ProjectInventoryPage user={user} />
          </ProtectedRoute>
        } />
        <Route path="/procurement" element={
          <ProtectedRoute page="/procurement" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <ProcurementPage />
          </ProtectedRoute>
        } />
        {/* v12 phase 9a: the sidebar's «فروشگاه سایت», one line each */}
        <Route path="/site-orders" element={<ProtectedRoute page="/site-orders" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontOrdersPage /></ProtectedRoute>} />
        <Route path="/site-buyers" element={<ProtectedRoute page="/site-buyers" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontBuyersPage /></ProtectedRoute>} />
        <Route path="/site-settings" element={<ProtectedRoute page="/site-settings" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontSettingsPage /></ProtectedRoute>} />
        <Route path="/site-menus" element={<ProtectedRoute page="/site-menus" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontMenusPage /></ProtectedRoute>} />
        <Route path="/site-pages" element={<ProtectedRoute page="/site-pages" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontPagesPage /></ProtectedRoute>} />
        <Route path="/site-news" element={<ProtectedRoute page="/site-news" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontNewsPage /></ProtectedRoute>} />
        <Route path="/site-collections" element={<ProtectedRoute page="/site-collections" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontCollectionsPage /></ProtectedRoute>} />
        <Route path="/site-forms" element={<ProtectedRoute page="/site-forms" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontFormsPage /></ProtectedRoute>} />
        <Route path="/site-messages" element={<ProtectedRoute page="/site-messages" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontMessagesPage /></ProtectedRoute>} />
        <Route path="/site-reviews" element={<ProtectedRoute page="/site-reviews" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontReviewsPage /></ProtectedRoute>} />
        <Route path="/site-notices" element={<ProtectedRoute page="/site-notices" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><StorefrontNoticesPage /></ProtectedRoute>} />
        <Route path="/reserved-items" element={<ProtectedRoute page="/reserved-items" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}><ReservedItemsReportPage /></ProtectedRoute>} />
        <Route path="/transactions" element={
          <ProtectedRoute page="/transactions" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <TransactionsPage />
          </ProtectedRoute>
        } />
        <Route path="/activity-logs" element={
          <ProtectedRoute page="/activity-logs" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <ActivityLogsPage />
          </ProtectedRoute>
        } />
        <Route path="/settings" element={
          <ProtectedRoute page="/settings" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <SettingsPage currentUser={user} userPermissions={userPermissions} />
          </ProtectedRoute>
        } />
        <Route path="/users" element={
          <ProtectedRoute page="/users" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <UsersPage currentUser={user} userPermissions={userPermissions} />
          </ProtectedRoute>
        } />
        <Route path="/personnel" element={
          <ProtectedRoute page="/personnel" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <PersonnelPage />
          </ProtectedRoute>
        } />
        <Route path="/piecework" element={
          <ProtectedRoute page="/piecework" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <PieceworkPayrollPage />
          </ProtectedRoute>
        } />
        <Route path="/workshop" element={
          <ProtectedRoute page="/workshop" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <WorkshopPage />
          </ProtectedRoute>
        } />
        <Route path="/workshop/review" element={
          <ProtectedRoute page="/workshop/review" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <WorkshopPage />
          </ProtectedRoute>
        } />
        <Route path="/my-payslips" element={
          // فیش‌های حقوقی من: برای هر کاربر لاگین‌شده (پرسنلِ کاربر)
          <Suspense fallback={<PageLoader />}>
            <MyPayslipsPage />
          </Suspense>
        } />
        <Route path="/my-commission" element={
          // v12 evaluation: a seller's own commission, for every signed-in user; it holds nobody else's
          <Suspense fallback={<PageLoader />}>
            <MyCommissionPage />
          </Suspense>
        } />
        <Route path="/sales-commission" element={
          <ProtectedRoute page="/sales-commission" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <SalesCommissionPage />
          </ProtectedRoute>
        } />
        <Route path="/management-reports" element={
          <ProtectedRoute page="/management-reports" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <ManagementReportsPage />
          </ProtectedRoute>
        } />
        <Route path="/management-reports/:tab" element={
          <ProtectedRoute page="/management-reports" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <ManagementReportsPage />
          </ProtectedRoute>
        } />
        <Route path="/accounting" element={
          <ProtectedRoute page="/accounting" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <AccountingPage userPermissions={userPermissions} user={user} />
          </ProtectedRoute>
        } />
        <Route path="/accounting/:tab" element={
          <ProtectedRoute page="/accounting" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <AccountingPage userPermissions={userPermissions} user={user} />
          </ProtectedRoute>
        } />
        <Route path="/approval-inbox" element={
          <ProtectedRoute page="/approval-inbox" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <ApprovalInboxPage />
          </ProtectedRoute>
        } />
        <Route path="/workflow-designer" element={
          <ProtectedRoute page="/workflow-designer" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <WorkflowManagementPage />
          </ProtectedRoute>
        } />
        <Route path="/domain-events" element={
          <ProtectedRoute page="/domain-events" userPermissions={userPermissions} permissionsLoaded={permissionsLoaded} user={user}>
            <DomainEventsPage />
          </ProtectedRoute>
        } />
        {/* v11 phase 6.3a (U12): after login or setup the address may still be /login or /setup; it opens the پیشخوان */}
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path="/setup" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      </ErrorBoundary>
      </TimezoneProvider>
    </Suspense>
  );
}

export default AppRoutes;
