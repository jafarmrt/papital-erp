/** Full review, package 9: a day chosen in the details window of a document and not saved yet is unsaved work */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';

vi.mock('../../api', () => ({ fetchJson: () => Promise.resolve({ data: [] }) }));
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: (key: string) => key === 'documents.edit', useHasAnyPermission: () => false }));
vi.mock('../../components/workflow/WorkflowStepperWidget', () => ({ WorkflowStepperWidget: () => null }));

import { ConfirmDialogHost } from '../../components/ConfirmDialogHost';
import { InvoiceDetailsModal } from '../../components/invoices/list/InvoiceDetailsModal';
import { UNSAVED_FORM_STAY } from '../../hooks/useAskBeforeClose';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';

afterEach(cleanup);

const invoice = {
  id: 9, version: 3, type: 'invoice', status: 'final', ref_number: '1001', date: '2026-11-22', currency: 'IRR', buyer_name: 'گالری',
  payableAmount: 2_000, remainingAmount: 1_500, settlementStatus: 'partially_paid', dueDate: null, projectId: null, projectCode: null, projectTitle: null,
} as InvoiceListDocument;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('is asked about before the window closes or goes to the print, and not after the choice was taken back', async () => {
  const close = vi.fn();
  const print = vi.fn();
  renderWithQuery(<>
    <InvoiceDetailsModal selectedDocDetails={invoice} setSelectedDocDetails={close} setSettlementDoc={() => undefined}
      printFromDetails={print} loadData={() => undefined} reload={() => undefined} canSettle={false} />
    <ConfirmDialogHost />
  </>);
  press('ثبت مهلت پرداخت');
  const day = screen.getByLabelText('مهلت پرداخت:');
  fireEvent.change(day, { target: { value: '1405/10/11' } });
  fireEvent.blur(day);
  for (const exit of ['چاپ فاکتور رسمی', 'بستن']) {
    press(exit);
    fireEvent.click(await screen.findByText(UNSAVED_FORM_STAY));
    await waitFor(() => expect(screen.queryByText(UNSAVED_FORM_STAY)).toBeNull());
  }
  expect([close.mock.calls.length, print.mock.calls.length]).toEqual([0, 0]);
  press('انصراف');
  press('چاپ فاکتور رسمی');
  expect(print).toHaveBeenCalledTimes(1);
});
