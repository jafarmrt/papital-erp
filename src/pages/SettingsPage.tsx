import { useMemo, useState } from 'react';
import { Settings, Menu, X } from 'lucide-react';
import { User } from '../types';
import ConfirmModal from '../components/ConfirmModal';
import { cn } from '../utils';
import SystemHealthDiagnostic from '../components/SystemHealthDiagnostic';
import { SystemConfigTab } from '../components/settings/SystemConfigTab';
import { useSettings } from '../hooks/useSettings';
import { GeneralSettingsTab } from '../components/settings/GeneralSettingsTab';
import { CategoriesTab, CategoryModal } from '../components/settings/CategoriesTab';
import { WarehousesTab, WarehouseModal } from '../components/settings/WarehousesTab';
import { PricingStrategiesTab } from '../components/settings/PricingStrategiesTab';
import { WorkflowPresetsTab } from '../components/settings/WorkflowPresetsTab';
import { InventoryControlPresetTab } from '../components/settings/InventoryControlPresetTab';
import { TaskTitlesSettingsTab } from '../components/settings/TaskTitlesSettingsTab';
import { PayrollStatutoryRatesTab } from '../components/settings/PayrollStatutoryRatesTab';
import { PayrollEidiRatesSection } from '../components/settings/PayrollEidiRatesSection';
import { SystemOperationsTab, ClearDataModal } from '../components/settings/SystemOperationsTab';
import { WooCommerceTab } from '../components/settings/WooCommerceTab';
import { MessengerBotsTab } from '../components/settings/MessengerBotsTab';
import { AccountingSettingsTab } from '../components/settings/AccountingSettingsTab';
import { ChartOfAccountsSettingsTab } from '../components/settings/ChartOfAccountsSettingsTab';
import { 
  SETTINGS_GROUPS, 
  getVisibleGroups, 
  findGroupByTabId, 
  findTabById 
} from '../components/settings/settingsNavigationConfig';
import { SettingsNavigationSidebar } from '../components/settings/SettingsNavigationSidebar';
import { isSystemAdminViewer } from '../lib/permissions/pageAccess';
import { canEditSettingKey } from '../lib/settings/settingKeyAccess';
import { PageHeader } from '../components/common/PageHeader';
import { HEADER_BUTTON } from '../components/common/pageHeaderStyles';

interface SettingsPageProps {
  currentUser: User;
  userPermissions?: { permissions: string[]; isAdmin: boolean; roleName?: string };
}

export default function SettingsPage({ currentUser, userPermissions }: SettingsPageProps) {
  const s = useSettings();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGroupFilter, setSelectedGroupFilter] = useState<string | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // v9.0.131 (TD-668، ت۲ بسته ۱۶): زبانه‌ها و خود صفحه از جدول یکتای دسترسی؛ زبانه‌ای که کاربر نمی‌بیند (پیش‌فرض «عمومی» یا
  // `?tab=`) به نخستین زبانه دیدنی برمی‌گردد و هرگز نمایش داده نمی‌شود
  const viewer = { permissions: userPermissions?.permissions, isAdmin: userPermissions?.isAdmin, role: currentUser.role };
  const isSystemAdmin = isSystemAdminViewer(viewer);
  const visibleGroups = useMemo(() => {
    return getVisibleGroups(SETTINGS_GROUPS, currentUser.role, userPermissions);
  }, [currentUser.role, userPermissions]);

  const activeTab = (findTabById(visibleGroups, s.activeTab) ? s.activeTab : visibleGroups[0]?.tabs[0]?.id) as typeof s.activeTab | undefined;

  const activeTabItem = useMemo(() => {
    return activeTab ? findTabById(visibleGroups, activeTab) : undefined;
  }, [visibleGroups, activeTab]);

  const activeGroupItem = useMemo(() => {
    return activeTab ? findGroupByTabId(visibleGroups, activeTab) : undefined;
  }, [visibleGroups, activeTab]);

  if (visibleGroups.length === 0) {
    return <div className="p-8 text-center text-slate-500 font-farsi">عدم دسترسی</div>;
  }

  const handleSelectTab = (tabId: string) => {
    s.setActiveTab(tabId as any);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tabId);
    window.history.replaceState({}, '', url.toString());
    setIsMobileMenuOpen(false);
  };

  return (
    <div className="flex flex-col h-full gap-4 font-farsi text-right">
      <PageHeader icon={Settings} title="تنظیمات سامانه"
        badge={(activeGroupItem || activeTabItem) && (
          <span className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-600">
            {activeGroupItem && <><span className="text-slate-400" aria-hidden="true">/</span><span>{activeGroupItem.title}</span></>}
            {activeTabItem && <><span className="text-slate-400" aria-hidden="true">/</span><span className="text-blue-700">{activeTabItem.label}</span></>}
          </span>
        )}
        description={activeTabItem?.shortDesc || 'پیکربندی سامانه و مدیریت داده‌های پایه بر اساس بخش‌های مرتبط'}
        actions={(
          <button type="button" onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)} aria-expanded={isMobileMenuOpen} className={`${HEADER_BUTTON} md:hidden`}>
            {isMobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
            <span>دسته‌بندی‌ها</span>
          </button>
        )} />

      {/* Main Layout: Categorized Sidebar + Content Area */}
      <div className="flex-1 flex flex-col md:flex-row gap-4 overflow-hidden min-h-0">
        {/* Navigation Sidebar (Desktop + Collapsible Mobile) */}
        <div className={cn(
          'shrink-0',
          isMobileMenuOpen ? 'block w-full mb-4' : 'hidden md:block'
        )}>
          <SettingsNavigationSidebar
            groups={visibleGroups}
            activeTab={activeTab ?? s.activeTab}
            onSelectTab={handleSelectTab}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            selectedGroupFilter={selectedGroupFilter}
            setSelectedGroupFilter={setSelectedGroupFilter}
          />
        </div>

        {/* Content Pane */}
        <main className="flex-1 min-w-0 overflow-y-auto custom-scrollbar flex flex-col space-y-4">
          <div className="flex-1">
        {activeTab === 'general' && (
          <GeneralSettingsTab
            companyName={s.companyName}
            setCompanyName={s.setCompanyName}
            companyPhone={s.companyPhone}
            setCompanyPhone={s.setCompanyPhone}
            companyAddress={s.companyAddress}
            setCompanyAddress={s.setCompanyAddress}
            currency={s.currency}
            setCurrency={s.setCurrency}
            displayTimezone={s.displayTimezone}
            setDisplayTimezone={s.setDisplayTimezone}
            companyLogo={s.companyLogo}
            setCompanyLogo={s.setCompanyLogo}
            invoiceStartNum={s.invoiceStartNum}
            setInvoiceStartNum={s.setInvoiceStartNum}
            fastMovingDays={s.fastMovingDays}
            setFastMovingDays={s.setFastMovingDays}
            slowMovingDays={s.slowMovingDays}
            setSlowMovingDays={s.setSlowMovingDays}
            deadStockDays={s.deadStockDays}
            setDeadStockDays={s.setDeadStockDays}
            treasuryHighValueThreshold={s.treasuryHighValueThreshold}
            setTreasuryHighValueThreshold={s.setTreasuryHighValueThreshold}
            chequeReminderDays={s.chequeReminderDays}
            setChequeReminderDays={s.setChequeReminderDays}
            proformaValidDays={s.proformaValidDays}
            setProformaValidDays={s.setProformaValidDays}
            isSaving={s.isSaving}
            onSave={s.handleSaveSettings}
          />
        )}

        {activeTab === 'accounting' && (
          <AccountingSettingsTab currentUser={currentUser} canSeedDefaults={isSystemAdmin} />
        )}

        {activeTab === 'chart_of_accounts' && (
          <ChartOfAccountsSettingsTab />
        )}

        {activeTab === 'categories' && (
          <CategoriesTab
            categories={s.categories}
            read={s.categoriesRead}
            onOpenCreateModal={() => {
              s.setEditingCatId(null);
              s.setCatForm({ name: '', prefix: '', type: 'raw_material', defaultUnit: 'عدد' });
              s.setShowCatModal(true);
            }}
            onOpenEditModal={(c) => {
              s.setEditingCatId(c.id);
              s.setCatForm({
                name: c.name,
                prefix: c.prefix,
                type: c.type,
                defaultUnit: c.defaultUnit || c.default_unit || 'عدد',
                version: c.version
              });
              s.setShowCatModal(true);
            }}
            onDeleteCategory={s.handleCatDelete}
            onResetDefaults={isSystemAdmin ? s.handleResetDefaultCategories : undefined}
          />
        )}

        {activeTab === 'warehouses' && (
          <WarehousesTab
            warehouses={s.warehouses}
            read={s.warehousesRead}
            onOpenCreateModal={() => {
              s.setEditingWhId(null);
              s.setWhForm({ name: '', code: '' });
              s.setShowWhModal(true);
            }}
            onOpenEditModal={(w) => {
              s.setEditingWhId(w.id);
              s.setWhForm({ name: w.name, code: w.code, version: w.version });
              s.setShowWhModal(true);
            }}
            onDeleteWarehouse={s.handleWhDelete}
            canReactivate={isSystemAdmin}
          />
        )}

        {activeTab === 'pricing' && (
          <PricingStrategiesTab
            pricingStrategies={s.pricingStrategies}
            setPricingStrategies={s.setPricingStrategies}
            isSaving={s.isSaving}
            onSave={s.handleSaveSettings}
          />
        )}

        {activeTab === 'task_titles' && (
          <TaskTitlesSettingsTab />
        )}

        {activeTab === 'payroll_rates' && (
          <>
            <PayrollStatutoryRatesTab />
            <PayrollEidiRatesSection />
          </>
        )}

        {activeTab === 'projects' && (
          <WorkflowPresetsTab
            workflowPresets={s.workflowPresets}
            setWorkflowPresets={s.setWorkflowPresets}
            isSaving={s.isSaving}
            onSave={s.handleSaveSettings}
          />
        )}

        {activeTab === 'inventory_control' && (
          <InventoryControlPresetTab
            sections={s.inventoryControlSections}
            setSections={s.setInventoryControlSections}
            isSaving={s.isSaving}
            onSave={s.handleSaveSettings}
          />
        )}
        
        {activeTab === 'messenger' && <MessengerBotsTab />}


        {activeTab === 'woocommerce' && (
          <WooCommerceTab
            wcStoreUrl={s.wcStoreUrl}
            setWcStoreUrl={s.setWcStoreUrl}
            wcConsumerKey={s.wcConsumerKey}
            setWcConsumerKey={s.setWcConsumerKey}
            wcConsumerSecret={s.wcConsumerSecret}
            setWcConsumerSecret={s.setWcConsumerSecret}
            wcWebhookSecret={s.wcWebhookSecret}
            setWcWebhookSecret={s.setWcWebhookSecret}
            wcShopWarehouse={s.wcShopWarehouse}
            setWcShopWarehouse={s.setWcShopWarehouse}
            warehouses={s.warehouses}
            handleSaveSettings={s.handleSaveSettings}
            isSaving={s.isSaving}
            handleTestWcConnection={s.handleTestWcConnection}
            isTestingWc={s.isTestingWc}
            manualOrderId={s.manualOrderId}
            setManualOrderId={s.setManualOrderId}
            isSyncingManualOrder={s.isSyncingManualOrder}
            handleSyncManualOrder={s.handleSyncManualOrder}
            handleSyncAllStocks={s.handleSyncAllStocks}
            isSyncingAllStocks={s.isSyncingAllStocks}
            access={{
              connection: canEditSettingKey('wc_store_url', viewer),
              shopWarehouse: canEditSettingKey('wc_shop_warehouse', viewer),
              sync: isSystemAdmin || Boolean(userPermissions?.permissions?.includes('woocommerce.manage')),
            }}
          />
        )}

        {activeTab === 'health' && <SystemHealthDiagnostic />}

        {/* V1.1.1: تب پیکربندی سیستمی جایگزین تب اجرای تست شد — اجرای درون‌برنامه‌ای تست‌ها به‌دلیل آلودگی دیتابیس زنده حذف شد */}
        {activeTab === 'system_config' && (
          <SystemConfigTab />
        )}

        {activeTab === 'system' && (
          <SystemOperationsTab onOpenClearModal={() => s.setShowClearModal(true)} />
        )}
          </div>
        </main>
      </div>

      {/* Modals */}
      <CategoryModal
        isOpen={s.showCatModal}
        onClose={() => s.setShowCatModal(false)}
        isEditing={s.isEditingCat}
        catForm={s.catForm}
        setCatForm={s.setCatForm}
        isSaving={s.isSaving}
        onSubmit={s.handleCatSubmit}
      />

      <WarehouseModal
        isOpen={s.showWhModal}
        onClose={() => s.setShowWhModal(false)}
        isEditing={s.isEditingWh}
        whForm={s.whForm}
        setWhForm={s.setWhForm}
        isSaving={s.isSaving}
        onSubmit={s.handleWhSubmit}
      />

      <ClearDataModal
        isOpen={s.showClearModal}
        onClose={() => {
          s.setShowClearModal(false);
          s.setDeleteConfirmText('');
        }}
        deleteConfirmText={s.deleteConfirmText}
        setDeleteConfirmText={s.setDeleteConfirmText}
        isSaving={s.isSaving}
        onConfirmClear={s.handleClearData}
      />

      <ConfirmModal
        isOpen={s.confirmState.isOpen}
        message="آیا از حذف مطمئن هستید؟"
        onConfirm={s.executeCatDelete}
        onCancel={() => s.setConfirmState({ isOpen: false, catId: 0 })}
      />

      <ConfirmModal
        isOpen={s.whConfirmState.isOpen}
        message="این انبار غیرفعال شود؟ مدیر سامانه می‌تواند آن را دوباره فعال کند."
        onConfirm={s.executeWhDelete}
        onCancel={() => s.setWhConfirmState({ isOpen: false, whId: 0 })}
      />
    </div>
  );
}
