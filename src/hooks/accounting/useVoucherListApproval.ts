import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { VOUCHER_APPROVAL_PART, type VoucherApprovalPreview } from '../../lib/accounting/voucherApproval';
import { approvalPreviewUrl } from '../../lib/accounting/voucherApprovalFilters';
import type { BatchApproveResult } from '../../lib/accounting/voucherBatch';
import type { VoucherListFilters } from '../../lib/accounting/voucherList';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { getErrorMessage } from '../../utils';
import { invalidateAfterVoucherChange } from './accountingInvalidation';

export interface ApprovalRun {
  state: 'running' | 'finished';
  total: number;
  /** vouchers the server has answered about */
  asked: number;
  approvedCount: number;
  refused: BatchApproveResult['refused'];
  /** the user stopped it before the end */
  stopped?: boolean;
  /** a part that got no answer; whether it was done shows in a new preview */
  error?: string;
}

/**
 * v12: the preview of approving every draft of a voucher list, read when the window opens, and the approval of exactly the vouchers it
 * showed, `VOUCHER_APPROVAL_PART` a request. The lists and reports are read again once, at the end.
 */
export function useVoucherListApproval(filters: VoucherListFilters) {
  const queryClient = useQueryClient();
  const preview = useQuery<VoucherApprovalPreview>({
    // not under `vouchers()`: a refresh of the lists must not change what the user is reading
    queryKey: [...QUERY_KEYS.accounting.all, 'voucher-approval-preview', filters],
    queryFn: ({ signal }) => fetchJson<VoucherApprovalPreview>(approvalPreviewUrl(filters), { signal }),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const [run, setRun] = useState<ApprovalRun | null>(null);
  const stopAsked = useRef(false);
  const running = useRef(false);
  // leaving the page stops it after the part under way, as «توقف» does: nobody is there to see or stop the rest
  useEffect(() => () => { stopAsked.current = true; }, []);

  const approve = async ({ vouchers }: VoucherApprovalPreview) => {
    if (running.current) return;
    running.current = true;
    stopAsked.current = false;
    let now: ApprovalRun = { state: 'running', total: vouchers.length, asked: 0, approvedCount: 0, refused: [] };
    setRun(now);
    try {
      while (now.asked < vouchers.length && !stopAsked.current) {
        const part = vouchers.slice(now.asked, now.asked + VOUCHER_APPROVAL_PART);
        const answer = await fetchJson<BatchApproveResult>('/accounting/vouchers/batch-approve', {
          method: 'POST', body: JSON.stringify({ ids: part.map(v => v.id), versions: part.map(v => v.version) }),
        });
        now = { ...now, asked: now.asked + part.length, approvedCount: now.approvedCount + answer.approvedCount, refused: [...now.refused, ...answer.refused] };
        setRun(now);
      }
    } catch (err) {
      now = { ...now, error: getErrorMessage(err) };
    } finally {
      running.current = false;
    }
    setRun({ ...now, state: 'finished', stopped: !now.error && now.asked < now.total });
    void invalidateAfterVoucherChange(queryClient);
  };

  const readAgain = () => { setRun(null); void preview.refetch(); };
  const stop = () => { stopAsked.current = true; };
  return { preview, run, approve, stop, readAgain };
}
