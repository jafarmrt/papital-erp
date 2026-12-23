import { useEffect, useId, useMemo, useState } from 'react';
import { CheckCircle2, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import type { BankAccount } from '../../../types';
import { errorMessageOf, formatPersianNumber } from '../../../utils';
import { isRialCurrency } from '../../../lib/rialDisplay';
import { searchMatches } from '../../../lib/search/searchText';
import type { BankMatchLine } from '../../../lib/treasury/reconcilableCheque';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { confirmAction } from '../../ConfirmDialogHost';
import { Modal } from '../../common/Modal';
import { amountMatches } from './bankStatementCells';
import { amountTolerance, candidateKey, idsBySource, isWholeMatch, newMatchedIdsBySource, newMatchedLines, standsForMoney, type ReconcileMatchedRow } from './bankStatementMatcher';
import type { StatementColumns } from './bankStatementTable';
import { useBankStatement } from './useBankStatement';
import { ManualMatchPanel } from './ManualMatchPanel';
import { MissingInBankList } from './MissingInBankList';
import { StatementFilePicker } from './StatementFilePicker';
import { StatementReadingPanel } from './StatementReadingPanel';
import { StatementRowsTable } from './StatementRowsTable';
import { StatementSummary } from './StatementSummary';

interface BankReconciliationModalProps {
  isOpen: boolean;
  onClose: () => void;
  bankAccounts: BankAccount[];
  initialBankAccountId?: number | string;
  onReconcileTransactions?: (bankAccountId: number, txIds: number[], batch: string, reconciled: boolean, chequeIds?: number[], lines?: BankMatchLine[]) => Promise<void>;
}

type Segment = 'all' | 'matched' | 'onlyBank' | 'onlyProgram';

/**
 * «مغایرت‌گیری بانکی»: the bank's statement beside the account's rows of the program. v12 (full review fixes, package 7):
 * both sides are listed, the closing balances are compared, and a match is made or taken off by hand as well.
 */
export function BankReconciliationModal({ isOpen, onClose, bankAccounts, initialBankAccountId, onReconcileTransactions }: BankReconciliationModalProps) {
  const fieldId = useId();
  const rial = useRialDisplay();
  const [accountId, setAccountId] = useState(() => Number(initialBankAccountId || bankAccounts[0]?.id) || null);
  const account = bankAccounts.find(b => b.id === accountId);
  const statement = useBankStatement(accountId, account?.currency);
  const { loaded, rows, missing } = statement;
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);
  const [segment, setSegment] = useState<Segment>('all');
  const [search, setSearch] = useState('');
  const [pickingFor, setPickingFor] = useState<number | null>(null);
  const money = (amount: number | string) => rial.money(amount, account?.currency);

  const fresh = useMemo(() => newMatchedIdsBySource(rows), [rows]);
  const freshCount = fresh.txIds.length + fresh.chequeIds.length;
  const matchedCount = rows.filter(isWholeMatch).length;
  const pickingRow = rows.find(r => r.rowNo === pickingFor);
  const free = useMemo(() => {
    const used = new Set(rows.flatMap(r => r.matched).map(candidateKey));
    return (loaded?.candidates ?? []).filter(t => standsForMoney(t) && !used.has(candidateKey(t)));
  }, [loaded, rows]);
  const shown = rows
    .filter(r => segment === 'all' || (segment === 'matched') === isWholeMatch(r))
    .filter(r => amountMatches(search, r.amount, money(r.amount)) || searchMatches(search, r.description, r.tracking, r.chequeNumber, ...r.matched.flatMap(t => [t.transactionNumber, t.partyName])));
  const shownMissing = missing.filter(t => amountMatches(search, t.amount, money(t.amount)) || searchMatches(search, t.transactionNumber, t.partyName, t.trackingNumber));

  // a line whose match changed elsewhere, or a statement read again, closes the panel of the manual match
  useEffect(() => { setPickingFor(null); }, [loaded?.reading]);

  const run = async (kind: 'reading' | 'saving', work: () => Promise<void>, failure: string) => {
    if (busy) return;
    setBusy(kind);
    try {
      await work();
    } catch (err) {
      console.error('Bank reconciliation failed:', err);
      toast.error(errorMessageOf(err) || failure);
    } finally {
      setBusy(null);
    }
  };

  const readFile = (file: File) => run('reading', async () => {
    const next = await statement.readFile(file);
    if (next.reading.rows.length === 0) toast.error('هیچ ردیفی از این فایل خوانده نشد. سطر عنوان و ستون‌ها را در همین پنجره ببینید و درست کنید.');
  }, 'خطا در خواندن فایل صورت‌حساب');

  const changeColumns = (columns: StatementColumns, sideSettled?: boolean) => run('reading', () => statement.changeColumns(columns, sideSettled), 'خطا در خواندن دوبارهٔ فایل');
  const changeTable = (sheet: number, header?: number) => run('reading', () => statement.changeTable(sheet, header), 'خطا در خواندن دوبارهٔ فایل');

  const save = async () => {
    if (!onReconcileTransactions || accountId === null) return;
    const ok = await confirmAction({
      title: 'ثبت تطبیق با صورت‌حساب بانک',
      message: `${formatPersianNumber(freshCount)} تراکنش برنامه به‌عنوان «دیده‌شده در بانک» علامت می‌خورد. ادامه می‌دهید؟`,
    });
    if (!ok) return;
    await run('saving', async () => {
      const lines = newMatchedLines(rows);
      await onReconcileTransactions(accountId, fresh.txIds, `reconcile-${Date.now()}`, true, fresh.chequeIds, lines);
      statement.markReconciled(new Map(lines.map(l => [`${l.kind}:${l.id}`, l.line])));
      toast.success(`تطبیق ${formatPersianNumber(freshCount)} تراکنش ثبت شد.`);
    }, 'خطا در ثبت تطبیق');
  };

  const takeOff = async (row: ReconcileMatchedRow) => {
    const recorded = row.matched.filter(t => t.reconciled);
    if (recorded.length === 0 || !onReconcileTransactions || accountId === null) { statement.choose(row.rowNo, []); return; }
    const ok = await confirmAction({
      title: 'برداشتن تطبیق ثبت‌شده',
      message: `تطبیق ${recorded.map(t => `«${t.transactionNumber}»`).join('، ')} با صورت‌حساب بانک برداشته می‌شود. خود تراکنش و سندش تغییر نمی‌کند. ادامه می‌دهید؟`,
    });
    if (!ok) return;
    await run('saving', async () => {
      const { txIds, chequeIds } = idsBySource(recorded);
      await onReconcileTransactions(accountId, txIds, '', false, chequeIds);
      statement.markReconciled(new Map(recorded.map(t => [candidateKey(t), null])));
      statement.choose(row.rowNo, []);
      toast.success('تطبیق برداشته شد.');
    }, 'خطا در برداشتن تطبیق');
  };

  const segments: [Segment, string, number][] = [
    ['all', 'همهٔ ردیف‌ها', rows.length], ['matched', 'تطبیق‌یافته', matchedCount],
    ['onlyBank', 'در برنامه نیست', rows.length - matchedCount], ['onlyProgram', 'در صورت‌حساب نیست', missing.length],
  ];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closeDisabled={busy === 'saving'}
      closeOnEscape={busy !== 'saving'}
      closeOnBackdropClick={false}
      size="4xl"
      icon={<ShieldCheck size={22} />}
      title="مغایرت‌گیری بانکی"
      subtitle="صورت‌حساب بانک کنار تراکنش‌های ثبت‌شده در برنامه"
      badge={loaded?.table.bankName && <span className="text-[11px] px-2 py-0.5 rounded-lg bg-teal-100 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300">{loaded.table.bankName}</span>}
      footer={(
        <>
          <button type="button" onClick={onClose} disabled={busy === 'saving'} className="px-4 py-2 text-xs font-bold border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50">بستن</button>
          {freshCount > 0 && onReconcileTransactions && (
            <button type="button" onClick={() => { void save(); }} disabled={busy !== null} className="px-4 py-2 text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white rounded-xl flex items-center gap-1.5 disabled:opacity-50 cursor-pointer">
              {busy === 'saving' ? <RefreshCw size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              ثبت تطبیق {formatPersianNumber(freshCount)} تراکنش
            </button>
          )}
        </>
      )}
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 text-xs">
        <div className="w-full sm:w-80">
          <label htmlFor={`${fieldId}-account`} className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">حساب بانکی</label>
          <select
            id={`${fieldId}-account`}
            value={accountId ?? ''}
            // v11 phase 6.1ch (M13): the statement is matched with the account's rows read for it; no switch meanwhile
            disabled={busy !== null}
            onChange={e => { setAccountId(Number(e.target.value) || null); statement.clear(); }}
            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl font-bold focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 outline-hidden"
          >
            <option value="">انتخاب حساب بانکی...</option>
            {bankAccounts.map(b => <option key={b.id} value={b.id}>{b.title} {b.accountNumber ? `(${b.accountNumber})` : ''}</option>)}
          </select>
        </div>
        {account && (
          <p className="text-slate-600 dark:text-slate-300">ماندهٔ امروز این حساب در برنامه: <strong>{money(account.currentBalance ?? account.treasuryBalance ?? 0)}</strong></p>
        )}
      </div>

      <StatementFilePicker
        fileName={loaded?.fileName ?? null}
        summary={`${formatPersianNumber(rows.length)} ردیف از برگهٔ «${loaded?.table.sheetName ?? ''}» خوانده شد.`}
        busy={busy === 'reading'}
        onFile={file => {
          if (accountId === null) { toast.error('لطفاً ابتدا حساب بانکی را انتخاب کنید.'); return; }
          void readFile(file);
        }}
      />

      {loaded && (
        <StatementReadingPanel
          key={loaded.fileName}
          sheets={loaded.sheets}
          table={loaded.table}
          columns={loaded.columns}
          reading={loaded.reading}
          busy={busy !== null}
          onColumnsChange={(columns, sideSettled) => { void changeColumns(columns, sideSettled); }}
          onTableChange={(sheet, header) => { void changeTable(sheet, header); }}
        />
      )}

      {rows.length > 0 && accountId !== null && (
        <>
          <StatementSummary bankAccountId={accountId} rows={rows} missing={missing} money={money} />
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
            <div role="group" aria-label="کدام ردیف‌ها" className="flex flex-wrap gap-1 bg-slate-100 dark:bg-slate-750 p-1 rounded-xl font-bold">
              {segments.map(([key, label, count]) => (
                <button key={key} type="button" aria-pressed={segment === key} onClick={() => setSegment(key)}
                  className={`px-3 py-1.5 rounded-lg cursor-pointer ${segment === key ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
                  {label} ({formatPersianNumber(count)})
                </button>
              ))}
            </div>
            <div className="relative w-full lg:w-64">
              <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input type="text" aria-label="جست‌وجو در ردیف‌ها" placeholder="جست‌وجو در شرح، پیگیری، طرف‌حساب..." value={search} onChange={e => setSearch(e.target.value)}
                className="w-full pr-8 pl-3 py-1.5 bg-slate-50 dark:bg-slate-750 border border-slate-200 dark:border-slate-700 rounded-xl focus:border-teal-500 outline-hidden" />
            </div>
          </div>
          {pickingRow && (
            <ManualMatchPanel
              key={pickingRow.rowNo}
              row={pickingRow}
              free={free.filter(t => t.type === pickingRow.type)}
              tolerance={amountTolerance(isRialCurrency(account?.currency))}
              money={money}
              onPick={picked => { statement.choose(pickingRow.rowNo, picked); setPickingFor(null); }}
              onClose={() => setPickingFor(null)}
            />
          )}
          {segment === 'onlyProgram'
            ? <MissingInBankList missing={shownMissing} money={money} />
            : <StatementRowsTable rows={shown} money={money} onPickByHand={row => setPickingFor(row.rowNo)} onAccept={(row, t) => statement.choose(row.rowNo, [t])} onTakeOff={row => { void takeOff(row); }} />}
        </>
      )}

      {!loaded && (
        <p className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-850/40 border border-slate-200/60 dark:border-slate-700/60 text-xs text-slate-600 dark:text-slate-300 leading-6">
          خروجی اکسل گردش حساب را از اینترنت‌بانک بگیرید و در کادر بالا رها کنید. برنامه هر ردیف را اول با شماره پیگیری یا چک و بعد با مبلغ و نزدیک‌ترین روز پیدا می‌کند.
          ردیف‌هایی که فقط در بانک یا فقط در برنامه هستند جدا نشان داده می‌شوند و هر تطبیقی را می‌توانید خودتان عوض کنید یا بردارید.
        </p>
      )}
    </Modal>
  );
}
