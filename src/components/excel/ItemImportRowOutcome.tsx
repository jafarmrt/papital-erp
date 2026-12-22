import React from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import { itemImportValueText, type ItemImportChange, type ItemImportPreviewRow } from '../../lib/items/itemImportPreview';

const ACTION_LABELS: Record<ItemImportPreviewRow['action'], { text: string; className: string }> = {
  create: { text: 'کالای تازه', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  update: { text: 'تغییر می‌کند', className: 'bg-blue-50 text-blue-800 border-blue-200' },
  none: { text: 'بی‌تغییر', className: 'bg-slate-50 text-slate-600 border-slate-200' },
  refused: { text: 'ثبت نمی‌شود', className: 'bg-red-50 text-red-800 border-red-200' },
};

/** «موجودی انبار اصلی: از ۷ به ۱۰»؛ مقدار کالای تازه «از» ندارد */
function ChangeLine({ change }: { change: ItemImportChange }) {
  const to = itemImportValueText(change.to, change.numeric);
  const from = change.from ? itemImportValueText(change.from, change.numeric) : null;
  return (
    <li className={`text-xs leading-relaxed ${change.kind === 'stock' ? 'text-amber-900 font-bold' : 'text-slate-700'}`}>
      <span className="text-slate-500">{change.label}: </span>
      {from !== null && <>از <bdi className="line-through decoration-slate-400" title={from}>{shorten(from)}</bdi> به </>}
      <bdi className="font-bold" title={to}>{shorten(to)}</bdi>
    </li>
  );
}

const shorten = (text: string) => (text.length > 60 ? `${text.slice(0, 60)}…` : text);

interface ItemImportRowOutcomeProps {
  /** what the server says the row would do; undefined while it is being asked */
  server: ItemImportPreviewRow | undefined;
  problems: string[];
  /** the window itself refuses the row (its code or name), so what the server would do is not shown */
  blocked: boolean;
  asking: boolean;
}

/** v12 full review, package 5: what one row of the file does, before anything is written */
export const ItemImportRowOutcome: React.FC<ItemImportRowOutcomeProps> = ({ server, problems, blocked, asking }) => {
  const label = blocked ? ACTION_LABELS.refused : server && ACTION_LABELS[server.action];
  return (
    <div className="space-y-1">
      {label && (
        <span className={`inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded-md text-xs border ${label.className}`}>
          {server?.action === 'none' && !blocked && <CheckCircle2 size={12} />}
          {label.text}
        </span>
      )}
      {!label && asking && (
        <span className="inline-flex items-center gap-1 text-xs text-slate-500"><Loader2 size={12} className="animate-spin" /> در حال سنجش با سامانه…</span>
      )}
      {!blocked && server && server.changes.length > 0 && (
        <ul className="space-y-0.5">{server.changes.map(c => <ChangeLine key={`${c.kind}-${c.label}`} change={c} />)}</ul>
      )}
      {problems.map(message => (
        <div key={message} className="text-xs font-bold flex items-start gap-1 px-2 py-0.5 rounded bg-red-50 text-red-800">
          <AlertTriangle size={12} className="shrink-0 mt-0.5" />{message}
        </div>
      ))}
      {!blocked && server?.notes.map(note => (
        <div key={note} className="text-xs flex items-start gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700">
          <Info size={12} className="shrink-0 mt-0.5" />{note}
        </div>
      ))}
    </div>
  );
};
