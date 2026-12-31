import { toast } from 'react-hot-toast';
import { codeInText, formatPersianNumber } from '../../utils';
import { Item } from '../../types';
import type { DocItemRow } from '../../components/documents/DocItemsTable';
import { reservedQuantityText } from '../../lib/inventory/warehouseSellable';
import { reservationMatchesListItem, type GlobalReservation } from '../../lib/documents/stockReservations';
import { mainQuantityOf, priceForUnit, secondUnitOf } from '../../lib/units/secondUnit';
import { aboveStockUnread } from '../../lib/readState';
import type { StockDocumentForm } from './useStockDocumentForm';

/**
 * TD-080 (بخش ۳): کنترل‌کننده‌های اقلام فرم رسید/حواله انبار — منتقل‌شده بدون تغییر رفتار از DocumentsPage.
 * تابع ساده (بدون hook) است و در هر رندر با وضعیت تازه فرم ساخته می‌شود، مانند توابع داخلی صفحه اصلی.
 */
/**
 * v7.0.102 (TD-233): ردیف رزرو پیش‌فاکتور در پیام سقف خروج «پیش‌فاکتور» نامیده می‌شود، نه «پروژه».
 * v9.0.346 (TD-803): مقدار با رقم فارسی («(۴ عدد)»)، مثل همه عددهای پیام‌های این فایل.
 */
export function reservationSourceLabel(r: GlobalReservation): string {
  const kind = r.sourceType === 'proforma' ? 'پیش‌فاکتور' : 'پروژه';
  return `${kind} «${codeInText(r.projectCode) || r.projectTitle}» (${formatPersianNumber(r.reservedQty)} ${r.unit})`;
}

export function createStockDocumentItemActions(form: StockDocumentForm, itemsList: Item[], reservationsKnown = true) {
  const {
    actionType, docType, docItems, setDocItems, selectedItem, setSelectedItem, selectedItemObj, setSelectedItemObj,
    quantity, setQuantity, unitPrice, setUnitPrice, selectedProjectId, selectedProjectReservedItems,
    getItemReservationSummary, reservedItemsLoading, enteredUnit, setEnteredUnit,
  } = form;
  /** v12 (request 7): a typed quantity in the main unit; the whole stock of the warehouse is taken whole, as the server does */
  const mainQuantity = (item: Item, typed: number, unit: string | undefined) => (
    mainQuantityOf(item, typed, unit, actionType === 'out' ? getItemReservationSummary(item).locationStock : null)
  );
  // v11 phase 6.1ch (C13): reserved items the cut item list lacks are still being read by id
  const reservedItemsPending = () => {
    if (reservedItemsLoading) toast('کالاهای رزرو شده این پروژه هنوز خوانده می‌شوند؛ چند لحظه دیگر دوباره بزنید.', { icon: '⏳' });
    return reservedItemsLoading;
  };

  const handleAddAllProjectReservedItems = () => {
    if (reservedItemsPending()) return;
    if (selectedProjectReservedItems.length === 0) {
      toast.error('هیچ کالای رزرو شده‌ای برای این پروژه یافت نشد.');
      return;
    }

    // v7.0.102 (TD-233): چند ردیف رزرو یک کالا جمع می‌شوند (پیش‌تر آخرین ردیف جایگزین بقیه می‌شد) و مقدار هر کالا
    // به سقف قابل خروج همان لحظه محدود می‌شود تا خطای سقف به ثبت نهایی نرسد
    const qtyByItem = new Map<number, { item: Item; quantity: number }>();
    const missingItems: string[] = [];

    for (const rItem of selectedProjectReservedItems) {
      const matchedItem = itemsList.find(i => reservationMatchesListItem(rItem, i));

      if (matchedItem) {
        const current = qtyByItem.get(matchedItem.id);
        qtyByItem.set(matchedItem.id, { item: matchedItem, quantity: (current?.quantity || 0) + Number(rItem.reservedQty || 0) });
      } else {
        missingItems.push(rItem.itemName || rItem.itemCode);
      }
    }

    const itemsToAdd: DocItemRow[] = [];
    const cappedItems: string[] = [];
    for (const { item, quantity: reservedTotal } of qtyByItem.values()) {
      const { maxAllowedForExit } = getItemReservationSummary(item);
      const quantity = Math.min(reservedTotal, maxAllowedForExit);
      if (quantity < reservedTotal) cappedItems.push(`«${item.name}» (${formatPersianNumber(maxAllowedForExit)} ${item.unit})`);
      if (quantity <= 0) continue;
      itemsToAdd.push({
        item,
        quantity,
        unitPrice: Number(item.purchase_price || item.sell_price || 0)
      });
    }

    if (itemsToAdd.length > 0) {
      setDocItems(prev => {
        const newMap = new Map<number, DocItemRow>();
        for (const it of prev) {
          newMap.set(it.item.id, { ...it });
        }
        for (const it of itemsToAdd) {
          newMap.set(it.item.id, it);
        }
        return Array.from(newMap.values());
      });
      toast.success(`تعداد ${formatPersianNumber(itemsToAdd.length)} قلم کالای رزرو شده به حواله خروج افزوده شد.`);
    }

    if (cappedItems.length > 0) {
      toast(`مقدار این کالاها به موجودی قابل خروج محدود شد: ${cappedItems.join('، ')}`, { icon: '⚠️' });
    }

    if (missingItems.length > 0) {
      toast(`کالاهای زیر در پایگاه داده انبار به عنوان کالای فیزیکی فعال یافت نشدند: ${missingItems.join('، ')}`, { icon: '⚠️' });
    }
  };

  const handleAddSingleProjectReservedItem = (rItem: GlobalReservation) => {
    if (reservedItemsPending()) return;
    const matchedItem = itemsList.find(i => reservationMatchesListItem(rItem, i));

    if (!matchedItem) {
      toast.error(`کالای «${rItem.itemName || codeInText(rItem.itemCode)}» در انبار یافت نشد.`);
      return;
    }

    setDocItems(prev => {
      const existingIdx = prev.findIndex(p => p.item.id === matchedItem.id);
      if (existingIdx >= 0) {
        return prev.map((p, idx) => idx === existingIdx ? { ...p, quantity: rItem.reservedQty, enteredUnit: undefined } : p);
      }
      return [...prev, {
        item: matchedItem,
        quantity: rItem.reservedQty,
        unitPrice: Number(matchedItem.purchase_price || matchedItem.sell_price || 0)
      }];
    });

    toast.success(`کالای «${matchedItem.name}» (${formatPersianNumber(rItem.reservedQty)} ${rItem.unit}) به اقلام حواله اضافه شد.`);
  };

  // v10.1.6 (N-06): بهای خالی رسید تولید یعنی میانگین موزون بهای فعلی کالا، نه بهای خرید
  const lastPurchasePrice = (item: Item, unit: string): number | '' => {
    const price = docType !== 'production_receipt' && item.purchase_price ? Number(item.purchase_price) : 0;
    return price > 0 ? priceForUnit(item, price, unit) : '';
  };

  const handleItemSelect = (val: string, rawItem?: Item) => {
    setSelectedItem(val);
    setSelectedItemObj(rawItem || null);
    setEnteredUnit('');
    if (rawItem) {
      if (actionType === 'in') setUnitPrice(lastPurchasePrice(rawItem, ''));
    } else {
      setUnitPrice('');
    }
  };

  /** v12 (request 7): the unit of the quantity and the price; the price the form filled in follows it, a typed one stays */
  const handleUnitSelect = (unit: string) => {
    if (actionType === 'in' && selectedItemObj && unitPrice === lastPurchasePrice(selectedItemObj, enteredUnit)) setUnitPrice(lastPurchasePrice(selectedItemObj, unit));
    setEnteredUnit(unit);
  };

  const handleAddItem = () => {
    if (!selectedItem || !selectedItemObj) {
      toast.error('لطفاً ابتدا کالا را انتخاب کنید.');
      return;
    }
    if (!quantity || Number(quantity) <= 0) {
      toast.error('لطفاً تعداد کالا را وارد کنید (باید بیشتر از صفر باشد).');
      return;
    }
    const it = selectedItemObj;
    const reqQty = Number(quantity);
    const itemPrice = Number(unitPrice || 0);
    const unit = enteredUnit && secondUnitOf(it) ? enteredUnit : undefined;
    const listed = docItems.find(p => p.item.id === it.id);
    if (listed && (listed.enteredUnit ?? '') !== (unit ?? '')) {
      toast.error(`«${it.name}» با واحد «${listed.enteredUnit ?? it.unit}» در جدول اقلام است؛ با همان واحد اضافه کنید یا مقدار و واحد همان ردیف را تغییر دهید.`);
      return;
    }

    if (actionType === 'out') {
      const { reservedForOtherProjects, reservedElsewhere, maxAllowedForExit, matchingReservations } = getItemReservationSummary(it);

      const totalRequestedInDoc = mainQuantity(it, (listed?.quantity || 0) + reqQty, unit);

      if (totalRequestedInDoc > maxAllowedForExit) {
        if (!reservationsKnown) {
          toast.error(aboveStockUnread(it, maxAllowedForExit));
        } else if (reservedForOtherProjects > 0) {
          const otherProjTitles = matchingReservations
            .filter(r => String(r.projectId) !== String(selectedProjectId))
            .map(reservationSourceLabel)
            .join('، ');

          toast.error(
            `خطا: امکان خروج بیش از ${formatPersianNumber(maxAllowedForExit)} ${it.unit} وجود ندارد!\nتعداد ${reservedQuantityText(reservedForOtherProjects, reservedElsewhere)} ${it.unit} برای سایر پروژه‌ها و پیش‌فاکتورها (${otherProjTitles}) رزرو شده است و قابل خروج نیست.`
          );
        } else {
          toast.error(`موجودی کافی نیست! موجودی قابل خروج: ${formatPersianNumber(maxAllowedForExit)} ${it.unit}`);
        }
        return;
      }
    }

    setDocItems(prev => {
      const existingIndex = prev.findIndex(p => p.item.id === it.id);
      if (existingIndex >= 0) {
        return prev.map((p, idx) => idx === existingIndex ? {
          ...p,
          quantity: p.quantity + reqQty,
          unitPrice: itemPrice > 0 ? itemPrice : p.unitPrice
        } : p);
      }
      return [...prev, { item: it, quantity: reqQty, unitPrice: itemPrice, ...(unit ? { enteredUnit: unit } : {}) }];
    });

    setSelectedItem('');
    setSelectedItemObj(null);
    setQuantity('');
    setUnitPrice('');
    setEnteredUnit('');
  };

  /** Says why a line can't take this much out, in the main unit of its item */
  const withinExitLimit = (item: Item, mainQty: number): boolean => {
    const { reservedForOtherProjects, reservedElsewhere, maxAllowedForExit, matchingReservations } = getItemReservationSummary(item);
    if (mainQty <= maxAllowedForExit) return true;
    if (!reservationsKnown) {
      toast.error(aboveStockUnread(item, maxAllowedForExit));
    } else if (reservedForOtherProjects > 0) {
      const otherProjTitles = matchingReservations
        .filter(r => String(r.projectId) !== String(selectedProjectId))
        .map(reservationSourceLabel)
        .join('، ');

      toast.error(
        `خطا: حداکثر سقف مجاز خروج این کالا ${formatPersianNumber(maxAllowedForExit)} ${item.unit} است. ${reservedQuantityText(reservedForOtherProjects, reservedElsewhere)} ${item.unit} برای ${otherProjTitles} رزرو است.`
      );
    } else {
      toast.error(`حداکثر موجودی قابل خروج ${formatPersianNumber(maxAllowedForExit)} ${item.unit} است.`);
    }
    return false;
  };

  const handleUpdateItemQty = (index: number, newQty: number) => {
    if (newQty <= 0) return;
    const { item, enteredUnit: unit } = docItems[index];
    if (actionType === 'out' && !withinExitLimit(item, mainQuantity(item, newQty, unit))) return;
    setDocItems(prev => prev.map((row, idx) => idx === index ? { ...row, quantity: newQty } : row));
  };

  /** v12 (request 7): the typed quantity stays and is read in the other unit; a price nobody changed follows it */
  const handleUpdateItemUnit = (index: number, unit: string) => {
    const { item, quantity: typed, enteredUnit: before, unitPrice: price } = docItems[index];
    if (actionType === 'out' && !withinExitLimit(item, mainQuantity(item, typed, unit))) return;
    const known = Number(item.purchase_price || item.sell_price || 0);
    const nextPrice = price === priceForUnit(item, known, before) ? priceForUnit(item, known, unit) : price;
    setDocItems(prev => prev.map((row, idx) => idx === index ? { ...row, enteredUnit: unit || undefined, unitPrice: nextPrice } : row));
  };

  const handleUpdateItemPrice = (index: number, newPrice: number) => {
    setDocItems(prev => prev.map((item, idx) => idx === index ? { ...item, unitPrice: Math.max(0, newPrice) } : item));
  };

  const handleRemove = (id: number) => {
    setDocItems(prev => prev.filter(p => p.item.id !== id));
  };

  return {
    handleAddAllProjectReservedItems,
    handleAddSingleProjectReservedItem,
    handleItemSelect,
    handleUnitSelect,
    handleAddItem,
    handleUpdateItemQty,
    handleUpdateItemUnit,
    handleUpdateItemPrice,
    handleRemove,
  };
}

export type StockDocumentItemActions = ReturnType<typeof createStockDocumentItemActions>;
