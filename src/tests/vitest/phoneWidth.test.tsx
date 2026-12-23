/** Full review, package 9: places that did not fit a 390 pixel wide phone. jsdom has no layout, so the classes that make them fit are checked. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';

vi.mock('../../api', () => ({ fetchJson: () => Promise.resolve({ data: [] }) }));
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: () => true, useHasAnyPermission: () => false }));
vi.mock('../../components/workflow/WorkflowStepperWidget', () => ({ WorkflowStepperWidget: () => null }));

import { InvoiceDetailsModal } from '../../components/invoices/list/InvoiceDetailsModal';
import { Modal } from '../../components/common/Modal';
import { ProjectStepsBar } from '../../components/project/workspace/ProjectStepsBar';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import type { ProjectStep } from '../../lib/projects/projectSteps';

afterEach(cleanup);

it('the buttons of the document details window go to a new line, so print stays on the screen', () => {
  const invoice = { id: 9, version: 3, type: 'invoice', status: 'final', ref_number: '1001', date: '2026-11-22', currency: 'IRR', buyer_name: 'گالری' } as InvoiceListDocument;
  renderWithQuery(<InvoiceDetailsModal selectedDocDetails={invoice} setSelectedDocDetails={() => undefined} setSettlementDoc={() => undefined}
    printFromDetails={() => undefined} loadData={() => undefined} reload={() => undefined} canSettle={false} />);
  const buttons = screen.getByRole('button', { name: 'چاپ فاکتور رسمی' }).parentElement!;
  expect(buttons.className).toContain('flex-wrap');
  expect(buttons.parentElement!.className).toContain('flex-wrap');
});

it('the hidden labels of the project steps are placed inside their own step, so they do not widen the page', () => {
  const step: ProjectStep = { key: 'purchase', label: 'خرید', state: 'todo', note: 'هنوز نه', tab: 'overview' };
  renderWithQuery(<ProjectStepsBar steps={[step]} onOpenTab={() => undefined} />);
  const hidden = document.querySelectorAll('.sr-only');
  expect(hidden.length).toBeGreaterThan(0);
  for (const label of hidden) expect(label.closest('button')?.className.split(' ')).toContain('relative');
});

it('a long window title takes a second line on a phone and is cut only on a wider screen', () => {
  renderWithQuery(<Modal isOpen onClose={() => undefined} title="برگشت به تأمین‌کننده از سند ۱۴۰۵-۱۲۳۴">متن</Modal>);
  const title = screen.getByRole('heading').className.split(' ');
  expect(title).toContain('sm:truncate');
  expect(title).not.toContain('truncate');
});
