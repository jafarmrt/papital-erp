import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { InvoiceListKpiCards } from '../../components/invoices/list/InvoiceListKpiCards';
import { NO_DOCUMENTS_SUMMARY } from '../../lib/documents/documentListSummary';
import { UNKNOWN_NUMBER, type ReadState } from '../../lib/readState';
import { formatPersianNumber } from '../../utils';
import { READ_OK } from './helpers/readStates';

// v9.0.343 (TD-798): the cards add up the payable amounts of the rows. v12: the server adds them for the whole filter
// (`reg_document_list_summary`); the cards show what it says
afterEach(cleanup);

const WHOLE_LIST = 'جمع همهٔ سندهای این فهرست';

describe('invoice list KPI cards', () => {
  it('show the totals of the server and say that they are not of this page only', () => {
    render(<InvoiceListKpiCards read={READ_OK} summaryMetrics={{ ...NO_DOCUMENTS_SUMMARY, salesTotals: { IRR: 1_100_000 }, salesCount: 51 }} />);
    expect(screen.getByText(new RegExp(formatPersianNumber(1_100_000)))).toBeTruthy();
    const cards = screen.getByRole('region', { name: WHOLE_LIST }).textContent ?? '';
    expect(cards).toContain('۵۱ فاکتور فروش نهایی');
    expect(cards).toContain('نه فقط همین صفحه');
  });

  it('show «—» and a way to read again when the totals were not read, never a zero', () => {
    const failed: ReadState = { loading: false, error: new Error('refused'), known: false, retry: () => undefined };
    render(<InvoiceListKpiCards read={failed} summaryMetrics={NO_DOCUMENTS_SUMMARY} />);
    expect(screen.getAllByText(new RegExp(UNKNOWN_NUMBER)).length).toBeGreaterThanOrEqual(4);
    expect(screen.getByRole('alert').textContent).toContain('جمع‌های بالای فهرست از سرور خوانده نشد');
    expect(screen.queryByText(/۰/)).toBeNull();
  });
});
