import { Combine, FileInput, FileOutput, Lock } from 'lucide-react';
import { CONVERSION_TITLE } from '../../../lib/documents/itemConversion';
import { knownCount, type ReadState } from '../../../lib/readState';
import { PageHeader } from '../../common/PageHeader';
import { HEADER_BUTTON } from '../../common/pageHeaderStyles';

interface StockDocumentHeaderProps {
  actionType: 'in' | 'out';
  totalReservedItemsCount: number;
  reservedRead: ReadState;
  onToggleReservations: () => void;
  /** none for a user who may not record a conversion of goods */
  onConvert?: () => void;
}

/** TD-080 (بخش ۳): سربرگ صفحه رسید/حواله انبار با نشان اقلام رزرو شده — استخراج‌شده از DocumentsPage */
export function StockDocumentHeader({ actionType, totalReservedItemsCount, reservedRead, onToggleReservations, onConvert }: StockDocumentHeaderProps) {
  return (
    <PageHeader icon={actionType === 'in' ? FileInput : FileOutput} title="ورود و خروج انبار"
      badge={(
        <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${actionType === 'in'
          ? 'bg-emerald-50 text-emerald-900 border-emerald-200' : 'bg-amber-50 text-amber-900 border-amber-200'}`}>
          {actionType === 'in' ? 'ثبت ورود کالا (رسید انبار)' : 'ثبت خروج کالا (حواله مصرف)'}
        </span>
      )}
      description="ثبت رسید ورود و حواله مصرف، با محاسبه خودکار میانگین موزون بها و سند حسابداری"
      actions={(
        <>
          {onConvert && (
            <button type="button" onClick={onConvert} className={HEADER_BUTTON}>
              <Combine size={15} className="text-cyan-700" />
              <span>{CONVERSION_TITLE}</span>
            </button>
          )}
          <button type="button" onClick={onToggleReservations} className={HEADER_BUTTON}>
            <Lock size={15} className="text-purple-600" />
            <span>اقلام رزرو شده انبار ({knownCount(reservedRead, totalReservedItemsCount)} کالا)</span>
          </button>
        </>
      )} />
  );
}
