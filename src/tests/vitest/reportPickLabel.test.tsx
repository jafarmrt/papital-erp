import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ReportPickField, pickLabelWithCode, printedMeta } from '../../components/reports/ReportPickField';
import { codeInText } from '../../utils';

vi.mock('../../api', () => ({ fetchJson: () => Promise.resolve([]) }));
afterEach(cleanup);

/** Full review, package 9: the picked record is shown with its code in its own direction; the report and its Excel keep the raw label. */
it('shows the code as every screen does and keeps the label it hands on free of marks', () => {
  const label = pickLabelWithCode('گردنبند', '1405-N-060-01');
  expect(label).toBe('گردنبند (1405-N-060-01)');
  render(<ReportPickField label="کالا" url="/items" value={3} valueLabel={label} mapRow={row => ({ value: Number(row.id), label })} onPick={() => undefined} />);
  expect(screen.getByText(`گردنبند (${codeInText('1405-N-060-01')})`)).toBeTruthy();
});

it('the printed heading of a report shows the picked record as the picker does', () => {
  expect(printedMeta([['کالا', pickLabelWithCode('گردنبند', '1405-N-060-01')]])).toEqual([['کالا', `گردنبند (${codeInText('1405-N-060-01')})`]]);
  for (const tab of ['sales/SalesReportTab', 'purchases/PurchaseReportTab', 'aging/AgingReportTab']) {
    expect(readFileSync(`src/components/reports/${tab}.tsx`, 'utf8')).toMatch(/<ReportPrintHeader wide title=.* meta=\{printedMeta\(/);
  }
});
