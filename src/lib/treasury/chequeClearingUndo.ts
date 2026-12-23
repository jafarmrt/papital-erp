import type { ChequeStatus, ChequeStatusHistory } from '../../types/accounting.types';
import { chequeNextStatuses, chequeStatusLabel } from './chequeTransitions.js';

/**
 * v12 (full review fixes, package 7): «لغو وصول» — a cheque that was marked cleared by mistake goes back to the step it
 * was in. It has its own permission and needs a reason; one rule for the server and the cheque book.
 */
export const CHEQUE_UNDO_CLEARING_PERMISSION = 'accounting.cheque_undo_clearing';

/** the reason of an undo, as long as the reason of a treasury void */
export const CHEQUE_UNDO_REASON_MIN = 3;

type Step = Partial<ChequeStatusHistory> | null | undefined;

const stepsOf = (history: unknown): Step[] => (Array.isArray(history) ? (history as Step[]) : []);

/** a step that took a clearing back */
export function isUndoStep(step: Step): boolean {
  return Boolean(step && typeof step === 'object' && step.undone && typeof step.undone === 'object');
}

/**
 * The steps that still stand: a clearing that was taken back and the step that took it back leave the history, so the
 * cheque continues from where it was, and its next step may be dated on the real day of the clearing.
 */
export function standingChequeSteps(history: unknown): Partial<ChequeStatusHistory>[] {
  const standing: Partial<ChequeStatusHistory>[] = [];
  for (const step of stepsOf(history)) {
    if (!step || typeof step !== 'object') continue;
    if (!isUndoStep(step)) {
      standing.push(step);
      continue;
    }
    const cleared = standing.map(s => s.status).lastIndexOf('passed');
    if (cleared >= 0) standing.splice(cleared);
  }
  return standing;
}

/** the clearing that an undo would take back, and the step before it; null when the history does not say it */
export function clearingToUndo(history: unknown, type?: string | null): { clearing: Partial<ChequeStatusHistory>; previous: ChequeStatus } | null {
  const standing = standingChequeSteps(history);
  const clearing = standing[standing.length - 1];
  const previous = standing[standing.length - 2]?.status;
  if (clearing?.status !== 'passed' || !previous || !chequeNextStatuses(previous, type).includes('passed')) return null;
  return { clearing, previous };
}

/** the title of a step in the history window and in messages */
export function chequeStepLabel(step: Pick<ChequeStatusHistory, 'status' | 'undone'>): string {
  return isUndoStep(step) ? `لغو وصول و بازگشت به «${chequeStatusLabel(step.status)}»` : chequeStatusLabel(step.status);
}
