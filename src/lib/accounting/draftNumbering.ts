/**
 * v12: «مرتب کردن شماره پیش‌نویس‌ها»: automatic vouchers take their number when they are issued, so drafts of an older month that
 * were entered later have larger numbers. Before their approval the drafts share out their own numbers again by date
 * (`draftNumbering.service.ts`); the numbers of approved and permanent vouchers never move.
 */
export interface DraftNumberChange {
  id: number;
  from: number;
  to: number;
  date: string;
  description: string;
}

export interface DraftNumberingPreview {
  /** the drafts that share out their numbers */
  drafts: number;
  /** how many of them get another number */
  moved: number;
  /** the first of those, oldest day first */
  sample: DraftNumberChange[];
  /** approved and permanent vouchers, which keep their number */
  confirmed: number;
  /** drafts that keep theirs: on a locked day or in a closed year, or named by the number in another voucher or a notice */
  kept: { closedDay: number; named: number };
  /** of the whole plan; the run is refused when the plan has changed since */
  fingerprint: string;
}

export const DRAFT_NUMBERING_CHANGED = 'DRAFT_NUMBERING_CHANGED';
export const DRAFT_NUMBERING_SAMPLE = 10;
