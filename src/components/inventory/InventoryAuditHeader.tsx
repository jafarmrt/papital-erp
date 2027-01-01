import { ShieldCheck, RotateCcw, ArrowLeftRight, ClipboardCheck, Layers, Boxes, type LucideIcon } from 'lucide-react';
import type { InventoryAuditTab } from '../../hooks/inventoryAudit/useInventoryAuditQueries';
import { useHasAnyPermission } from '../../contexts/AuthContext';
import { READ_PERMISSIONS } from '../../lib/recordReadPermissions';
import { BOM_ALLOCATIONS_TAB_LABEL } from '../../lib/projects/allocationLabels';
import { formatPersianNumber } from '../../utils';
import { ActionMenu, type ActionMenuItem } from '../ActionMenu';
import { usePhoneWidth } from '../../lib/pwa/usePhoneWidth';
import { PageHeader } from '../common/PageHeader';
import { HEADER_PRIMARY_BUTTON, HEADER_SWITCH, headerSwitchButton } from '../common/pageHeaderStyles';

/**
 * سربرگ صفحه انبارگردانی: عنوان، دکمه حواله انتقال، منوی سه‌نقطه (بازسازی موجودی) و زبانه‌ها. v11 phase 6.3a (U24): شمارش،
 * زبانه پیش‌فرض صفحه، نخستین زبانه است و بازسازی موجودی که کار نگهداری است در منوی سه‌نقطه می‌آید (AGENTS §6.8)؛ زبانه‌ها
 * در گوشی به سطر بعد می‌روند. پیش‌تر نخستین و پررنگ‌ترین دکمه صفحه شمارش در گوشی «بازسازی موجودی» بود و زبانه چهارم بریده می‌شد.
 * v11 phase 6.3b: on a phone the transfer is in the same menu too, so counting (the first tab) leads the page.
 */

const TABS: Array<{ id: InventoryAuditTab; label: string; icon: LucideIcon }> = [
  { id: 'new_audit', label: 'شمارش و ثبت انبارگردانی', icon: ClipboardCheck },
  { id: 'integrity', label: 'بررسی سلامت و تطبیق موجودی', icon: ShieldCheck },
  { id: 'reports', label: 'سوابق دوره‌ها', icon: Layers },
  { id: 'transfers', label: 'حواله‌های انتقال', icon: ArrowLeftRight },
  { id: 'bom_allocations', label: BOM_ALLOCATIONS_TAB_LABEL, icon: Boxes },
];

const TRANSFER_LABEL = 'ثبت حواله انتقال انبار';

interface InventoryAuditHeaderProps {
  activeTab: InventoryAuditTab;
  onTabChange: (tab: InventoryAuditTab) => void;
  discrepancyItems: number | undefined;
  /** v10.0.249 (TD-1130): بی مجوز `inventory.reconcile` / `warehouse.transfer` داده نمی‌شود و دکمه نیست */
  onOpenRebuild?: () => void;
  onOpenTransfer?: () => void;
}

/** v9.0.415 (TD-760): زبانه تخصیص مواد فقط برای کسی که API آن (`GET /inventory/allocations`) را می‌خواند */
export const useCanSeeBomAllocations = () => useHasAnyPermission(READ_PERMISSIONS.bomAllocations);

export function InventoryAuditHeader({ activeTab, onTabChange, discrepancyItems, onOpenRebuild, onOpenTransfer }: InventoryAuditHeaderProps) {
  const canSeeAllocations = useCanSeeBomAllocations();
  const tabs = TABS.filter(tab => tab.id !== 'bom_allocations' || canSeeAllocations);
  const isPhone = usePhoneWidth();
  const tools: ActionMenuItem[] = [
    ...(isPhone && onOpenTransfer ? [{ label: TRANSFER_LABEL, icon: ArrowLeftRight, onClick: onOpenTransfer }] : []),
    ...(onOpenRebuild ? [{ label: 'بازسازی موجودی از روی کاردکس', icon: RotateCcw, onClick: onOpenRebuild, variant: 'warning' as const }] : []),
  ];
  return (
    <PageHeader icon={ShieldCheck} title="انبارگردانی دوره‌ای"
      description="شمارش دوره‌ای، تطبیق موجودی با کاردکس و انتقال بین انبارها"
      actions={(
        <>
          {onOpenTransfer && !isPhone && (
            <button type="button" onClick={onOpenTransfer} className={HEADER_PRIMARY_BUTTON}>
              <ArrowLeftRight size={15} />
              <span>{TRANSFER_LABEL}</span>
            </button>
          )}
          <ActionMenu title="ابزارهای موجودی" items={tools} />
        </>
      )}>
      <div className={HEADER_SWITCH}>
        {tabs.map(({ id, label, icon: Icon }) => (
          <button type="button" key={id} onClick={() => onTabChange(id)} aria-pressed={activeTab === id} className={headerSwitchButton(activeTab === id)}>
            <Icon size={16} />
            <span>{label}</span>
            {id === 'integrity' && (discrepancyItems ?? 0) > 0 && (
              <span className="bg-rose-600 text-white text-[10px] px-1.5 rounded-full font-bold">
                {formatPersianNumber(discrepancyItems)}
              </span>
            )}
          </button>
        ))}
      </div>
    </PageHeader>
  );
}
