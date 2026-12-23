import { Unlink } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { errorMessageOf } from '../../../utils';
import { useTreasuryMutations } from '../../../hooks/accounting/useTreasuryQueries';
import { Modal, ModalFooterActions } from '../../common/Modal';

export interface MatchedRow {
  kind: 'treasury' | 'cheque';
  id: number;
  bankAccountId: number;
  /** the row as the user knows it: «تراکنش …» or «چک …» */
  label: string;
}

/**
 * v12 (full review fixes, package 7): takes the match of one row with the bank's statement off, from the treasury table and
 * the cheque book, without the statement's file. The row and its voucher do not change.
 */
export function ReleaseBankMatchModal({ row, onClose }: { row: MatchedRow; onClose: () => void }) {
  const { reconcileTransactions } = useTreasuryMutations();
  const release = async () => {
    try {
      await reconcileTransactions.mutateAsync({
        bankAccountId: row.bankAccountId, txIds: row.kind === 'treasury' ? [row.id] : [], chequeIds: row.kind === 'cheque' ? [row.id] : [], batch: '', reconciled: false,
      });
      toast.success('تطبیق بانک برداشته شد');
      onClose();
    } catch (err) {
      toast.error(errorMessageOf(err) || 'خطا در برداشتن تطبیق بانک');
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="sm"
      icon={<Unlink size={20} />}
      title="برداشتن تطبیق بانک"
      closeDisabled={reconcileTransactions.isPending}
      closeOnEscape={!reconcileTransactions.isPending}
      closeOnBackdropClick={false}
      footer={<ModalFooterActions onCancel={onClose} onConfirm={() => { void release(); }} confirmText="برداشتن تطبیق" confirmVariant="warning" isLoading={reconcileTransactions.isPending} />}
    >
      <p className="text-xs leading-6 text-slate-700 dark:text-slate-200">
        {row.label} دیگر «دیده‌شده در بانک» شمرده نمی‌شود و می‌توان آن را دوباره با صورت‌حساب تطبیق داد. خود آن و سند حسابداری‌اش تغییر نمی‌کند.
      </p>
    </Modal>
  );
}
