/** one row of the document details window whose value a holder of the key changes in place (the project, the payment due day) */
export const DETAIL_ROW_CLASS = 'bg-slate-50 p-3.5 rounded-2xl border border-slate-200 flex flex-wrap items-center gap-3';

const BUTTON = 'px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
export const DETAIL_ROW_BUTTON = `${BUTTON} bg-white hover:bg-slate-100 border border-slate-200 text-slate-700`;

interface DetailRowActionsProps {
  saving: boolean;
  /** nothing to save yet, or a value that can't be saved */
  disabled: boolean;
  onSave: () => void;
  onCancel: () => void;
}

export function DetailRowActions({ saving, disabled, onSave, onCancel }: DetailRowActionsProps) {
  return (
    <>
      <button type="button" onClick={onSave} disabled={saving || disabled} className={`${BUTTON} bg-blue-600 hover:bg-blue-700 text-white`}>
        {saving ? 'در حال ذخیره...' : 'ذخیره'}
      </button>
      <button type="button" onClick={onCancel} disabled={saving} className={DETAIL_ROW_BUTTON}>انصراف</button>
    </>
  );
}
