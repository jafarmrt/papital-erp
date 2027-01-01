import { useState, useEffect, lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Item } from '../types';
import { useHasAnyPermission, useHasPermission } from '../contexts/AuthContext';
import { Search, Plus, FileSpreadsheet, CheckSquare, Package, Box, AlertTriangle, Layers, Tag } from 'lucide-react';
import { useSearch } from '../SearchContext';
import { NO_ITEM_LIST_FILTER, parseItemListSort, type ItemListFilter, type ItemListSort } from '../lib/items/itemListSort';
import { ITEM_KARDEX_READ_PERMISSIONS } from '../lib/permissions/stockActionPermissions';
import ConfirmModal from '../components/ConfirmModal';
import ImagePreviewModal from '../components/items/ImagePreviewModal';
import ItemsTable from '../components/items/ItemsTable';
import { ItemCodeChangeModal } from '../components/items/ItemCodeChangeModal';
import ItemFormModal from '../components/items/ItemFormModal';
import { ItemListFilters } from '../components/items/ItemListFilters';
import RunningKardexModal from '../components/RunningKardexModal';
import { knownCount, readStateOf } from '../lib/readState';

const UnifiedExcelModal = lazy(() => import('../components/UnifiedExcelModal'));
import {
  useItemsQuery,
  useItemChangeRefresh,
  useCategoriesQuery,
  useWarehousesQuery,
  useArchiveItemMutation,
  useSyncItemMutation
} from '../hooks/queries';
import { PageHeader, PageStat } from '../components/common/PageHeader';
import { HEADER_BUTTON, HEADER_PRIMARY_BUTTON, HEADER_SWITCH, headerSwitchButton } from '../components/common/pageHeaderStyles';

export default function ItemsPage() {
  // v9.0.209 (O14): دکمه‌ها با مجوز همان مسیر سرور (ساخت، ویرایش، حذف کالا، همگام‌سازی ووکامرس)، نه نقش «viewer»
  const canCreate = useHasPermission('products.create');
  const canEdit = useHasPermission('products.edit');
  const canDelete = useHasPermission('products.delete');
  const canSyncShop = useHasPermission('woocommerce.manage');
  const canChangeCode = useHasPermission('products.change_code');
  const canOpenKardex = useHasAnyPermission(ITEM_KARDEX_READ_PERMISSIONS);
  const { searchQuery: search, debouncedSearchQuery, setSearchQuery: setSearch } = useSearch();
  const [page, setPage] = useState(1);

  // V10-2.2: تب دوتایی محصول/مواد اولیه در یک صفحه واحد — منبع حقیقت = کوئری‌پارام URL برای deep-link
  const [searchParams, setSearchParams] = useSearchParams();
  const type: 'product' | 'raw_material' = searchParams.get('type') === 'raw_material' ? 'raw_material' : 'product';
  const entityLabel = type === 'product' ? 'محصولات' : 'مواد اولیه';

  const handleTypeSwitch = (nextType: 'product' | 'raw_material') => {
    if (nextType === type) return;
    setPage(1);
    setSortConfig(null);
    setFilter(NO_ITEM_LIST_FILTER);
    setEditingItem(null);
    setSearchParams(nextType === 'raw_material' ? { type: nextType } : {});
  };
  const [sortConfig, setSortConfig] = useState<ItemListSort | null>(null);
  const [filter, setFilter] = useState<ItemListFilter>(NO_ITEM_LIST_FILTER);
  const [kardexItemId, setKardexItemId] = useState<number | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [showExcelModal, setShowExcelModal] = useState(false);
  const [syncingItemId, setSyncingItemId] = useState<number | null>(null);
  const [confirmState, setConfirmState] = useState<{ isOpen: boolean; itemId: number }>({ isOpen: false, itemId: 0 });

  const [viewImage, setViewImage] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [codeChangeItem, setCodeChangeItem] = useState<Item | null>(null);

  // React Query Hooks (V4 Phase 6.2 U-1: اتصال به debouncedSearchQuery برای حذف بار شبکه غیرضروری)
  const itemsQuery = useItemsQuery(type, page, 50, debouncedSearchQuery, sortConfig, filter);
  const itemsRead = readStateOf(itemsQuery);
  const { data: itemsResponse, isLoading: loading } = itemsQuery;
  const refreshAfterItemChange = useItemChangeRefresh();
  const categoriesQuery = useCategoriesQuery(type);
  const allCategories = categoriesQuery.data ?? [];
  const { data: warehouses = [] } = useWarehousesQuery();

  const archiveMutation = useArchiveItemMutation();
  const syncMutation = useSyncItemMutation();

  const items = itemsResponse?.data || [];
  const totalPages = itemsResponse?.totalPages || 1;
  const totalItems = itemsResponse?.total || 0;

  // Reset to page 1 on debounced search change
  useEffect(() => {
    setPage(1);
  }, [debouncedSearchQuery]);

  // v10.0.218 (OBS-R1-74): ستون و جهت به سرور می‌رود و همه کالاهای پالایش مرتب می‌شوند، نه فقط صفحه جاری
  const requestSort = (key: string) => {
    const direction = sortConfig && sortConfig.key === key && sortConfig.direction === 'asc' ? 'desc' : 'asc';
    const next = parseItemListSort(key, direction);
    if (!next) return;
    setSortConfig(next);
    setPage(1);
  };

  const executeArchive = async () => {
    const id = confirmState.itemId;
    await archiveMutation.mutateAsync(id);
    setConfirmState({ isOpen: false, itemId: 0 });
  };

  const handleSyncItem = async (itemId: number) => {
    setSyncingItemId(itemId);
    try {
      await syncMutation.mutateAsync(itemId);
    } finally {
      setSyncingItemId(null);
    }
  };

  const handleEdit = (item: Item) => {
    setEditingItem(item);
    setShowModal(true);
  };

  const handleAddNew = () => {
    setEditingItem(null);
    setShowModal(true);
  };

  const filtered = Boolean(filter.category || filter.stock || debouncedSearchQuery.trim());
  const lowStockCount = itemsResponse?.stats?.lowStock ?? 0;

  return (
    <div className="space-y-6">
      <ImagePreviewModal imageUrl={viewImage} onClose={() => setViewImage(null)} />

      <PageHeader icon={type === 'product' ? Package : Box} title="محصولات و مواد اولیه"
        description={type === 'product'
          ? 'ثبت و فهرست محصولات نهایی، کدگذاری دقیق، مشخصات فنی و توزیع انبارها'
          : 'مدیریت و دسته‌بندی مواد اولیه، کنترل نقطه سفارش و زنجیره تامین انبار'}
        actions={(
          <>
            {canCreate && (
              <button type="button" onClick={handleAddNew} className={HEADER_PRIMARY_BUTTON}>
                <Plus size={16} />
                ثبت {type === 'product' ? 'محصول جدید' : 'ماده اولیه جدید'}
              </button>
            )}
            {type === 'raw_material' && (
              <Link to="/pending-materials" className={HEADER_BUTTON}>
                <CheckSquare size={16} className="text-amber-600" />
                صف تأیید مواد اولیه جدید
              </Link>
            )}
            <button type="button" onClick={() => setShowExcelModal(true)} className={HEADER_BUTTON}>
              <FileSpreadsheet size={16} className="text-emerald-600" />
              ورود و خروج اکسل
            </button>
          </>
        )}>
        {/* V10-2.2: سوییچ تب محصولات / مواد اولیه (الگوی GalleryPage) */}
        <div className={HEADER_SWITCH}>
          <button type="button" onClick={() => handleTypeSwitch('product')} aria-pressed={type === 'product'} className={headerSwitchButton(type === 'product')}>محصولات نهایی</button>
          <button type="button" onClick={() => handleTypeSwitch('raw_material')} aria-pressed={type === 'raw_material'} className={headerSwitchButton(type === 'raw_material')}>مواد اولیه</button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <PageStat icon={Layers} tone="blue" label={filtered ? 'اقلام یافت‌شده' : 'کل اقلام ثبت‌شده'}>
            <p className="text-base font-black text-slate-900">{knownCount(itemsRead, totalItems || items.length)} مورد</p>
          </PageStat>
          <PageStat icon={Tag} tone="purple" label="دسته‌بندی‌های فعال">
            <p className="text-base font-black text-slate-900">{knownCount(readStateOf(categoriesQuery), allCategories.length)} دسته</p>
          </PageStat>
          <PageStat icon={AlertTriangle} tone="amber" label="اقلام زیر نقطه سفارش">
            <p className="text-base font-black text-amber-700">{knownCount(itemsRead, lowStockCount)} مورد</p>
          </PageStat>
        </div>
      </PageHeader>

      {/* Main Table Card */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-sm flex flex-col min-h-[460px] overflow-hidden">
        <div className="p-4 bg-slate-50/70 border-b border-slate-200/80 flex justify-between items-center flex-wrap gap-4">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
            <div className="relative w-full max-w-md">
              <Search className="absolute right-3.5 top-3 text-slate-400" size={17} />
              <input 
                type="text" 
                placeholder="جست‌وجو بر اساس نام کالا، کد شناسایی یا دسته‌بندی..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-3 pr-10 py-2 rounded-xl border border-slate-300/80 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white shadow-2xs transition-all"
              />
            </div>
            <ItemListFilters value={filter} categories={allCategories} onChange={(next) => { setFilter(next); setPage(1); }} />
          </div>

          <div className="text-xs font-bold text-slate-500 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-2xs">
            نمایش {knownCount(itemsRead, items.length)} از {knownCount(itemsRead, totalItems || items.length)} قلم
          </div>
        </div>

        <ItemsTable
          sortedItems={items}
          warehouses={warehouses}
          sortConfig={sortConfig}
          requestSort={requestSort}
          loading={loading}
          read={itemsRead}
          onViewImage={setViewImage}
          onEditItem={canEdit ? handleEdit : undefined}
          onArchiveItem={canDelete ? (itemId) => setConfirmState({ isOpen: true, itemId }) : undefined}
          onSyncItem={canSyncShop ? handleSyncItem : undefined}
          onChangeCode={canChangeCode ? setCodeChangeItem : undefined}
          onOpenKardex={canOpenKardex ? setKardexItemId : undefined}
          filtered={filtered}
          syncingItemId={syncingItemId}
          page={page}
          totalPages={totalPages}
          totalItems={totalItems}
          onPageChange={setPage}
        />
      </div>

      <ItemFormModal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        type={type}
        editingItem={editingItem}
        allCategories={allCategories}
        warehouses={warehouses}
        onSuccess={refreshAfterItemChange}
      />

      {codeChangeItem && (
        <ItemCodeChangeModal item={codeChangeItem} onClose={() => setCodeChangeItem(null)} onChanged={refreshAfterItemChange} />
      )}

      {kardexItemId !== null && <RunningKardexModal itemId={kardexItemId} isOpen onClose={() => setKardexItemId(null)} />}

      <ConfirmModal 
        isOpen={confirmState.isOpen}
        title="بایگانی کالا"
        message="آیا از حذف (بایگانی) این کالا اطمینان دارید؟ با انتقال کالا به بایگانی، این مورد دیگر در جداول فعال محصولات و مواد اولیه نشان داده نخواهد شد. اما برای حفظ ثبات و صحت اسناد مالی و فاکتورهای قبلی، تمام تراکنش‌ها و اقلام فاکتورهای ثبت شده با این کالا کماکان به طور دقیق نگهداری می‌شوند."
        onConfirm={executeArchive}
        onCancel={() => setConfirmState({ isOpen: false, itemId: 0 })}
        confirmText="بله، انتقال به بایگانی"
        cancelText="انصراف"
      />

      {showExcelModal && (
        <Suspense fallback={null}>
          <UnifiedExcelModal
            isOpen={showExcelModal}
            onClose={() => setShowExcelModal(false)}
            onSuccess={refreshAfterItemChange}
            typeFilter={type}
            title={`مدیریت اکسل ${entityLabel} و قیمت‌گذاری‌ها`}
          />
        </Suspense>
      )}
    </div>
  );
}
