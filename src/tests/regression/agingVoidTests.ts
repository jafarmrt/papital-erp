import type { Harness } from '../security/workflowTestHarness.js';
import { cashLedger, daysBefore, expectAmounts, expectEqual, ledgerAccounts, report, voucher, type Line } from './agingTestKit.js';
import { brief, fixture } from './documentEntryTests.js';

/**
 * v12: a reversal is no settlement. A voided invoice, a voided receipt and a returned cheque leave the debts they had
 * touched where they were, with their own age. The documents, the receipt and the cheques go through the real services;
 * only their vouchers are approved in SQL, since a draft voucher of a voided source is deleted and has no reversal.
 */
export async function agingVoidedCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const { BankAccountService } = await import('../../services/accounting/treasury/bankAccount.service.js');
  const { ChequeLifecycleService } = await import('../../services/accounting/treasury/chequeLifecycle.service.js');
  const acc = await ledgerAccounts(h);
  const d = (days: number) => daysBefore(f.today, days);
  const party = async (label: string, partyType = 'customer') => {
    const row = await createTestCustomer({ name: `V12 aging ${label} ${h.tag}`, partyType } as never);
    return { id: Number(row.id), name: String(row.name) };
  };
  const approve = (column: 'source_document_id' | 'source_cheque_id' | 'id', id: number) => (
    h.q(`UPDATE journal_vouchers SET status = 'approved' WHERE ${column} = $1 AND is_deleted = 0 AND status = 'draft'`, [id]));
  const sale = async (p: { id: number; name: string }, days: number, amount: number): Promise<number> => {
    const res = await h.post('/api/documents', f.doc('invoice', 'final', [{ itemId: await f.item(5), quantity: 1, unit_price: amount, location: f.wh }], { partyId: p.id, buyer_name: p.name, date: d(days) }));
    const id = Number((res.body as { docId?: unknown })?.docId);
    if (res.status !== 200 || !id) throw new Error(`setup: invoice of ${p.name} ${brief(res)}`);
    await approve('source_document_id', id);
    return id;
  };
  const oneRow = async (p: { id: number }, query = '') => (await report(h, `partyId=${p.id}${query}`)).rows[0];

  // 1) a voided invoice: the only live debt is the old one; a report dated before the void still counts both
  const a = await party('A');
  await sale(a, 100, 1_000_000);
  const recent = await sale(a, 10, 2_000_000);
  const voided = await h.del(`/api/documents/${recent}`);
  if (voided.status !== 200) throw new Error(`setup: voiding the invoice ${brief(voided)}`);
  expectAmounts(wrong, 'A after the void', await oneRow(a), { balance: 1_000_000, upTo180: 1_000_000, draft: 0 });
  expectAmounts(wrong, 'A before the void', await oneRow(a, `&asOf=${d(5)}`), { balance: 3_000_000, upTo30: 2_000_000, upTo180: 1_000_000 });

  // 2) a voided receipt: it had settled the old invoice, which is open again at its own age
  const c = await party('C');
  await sale(c, 100, 1_000_000);
  await sale(c, 40, 500_000);
  const bank = await BankAccountService.createBankAccount({ title: `ERP-TEST-MARKER V12 bank ${h.tag}`, type: 'bank', accountId: await cashLedger(h), initialBalance: 5_000_000, openingDate: d(120), currency: 'IRR' } as never);
  const receipt = await h.post('/api/accounting/treasury', { type: 'receipt', method: 'bank_transfer', amount: 1_000_000, bankAccountId: bank.id, date: d(8), partyType: 'customer', partyId: c.id, partyName: c.name });
  if (receipt.status !== 201) throw new Error(`setup: receipt ${brief(receipt)}`);
  const receiptRow = receipt.body as { id?: unknown; voucherId?: unknown };
  await approve('id', Number(receiptRow.voucherId));
  expectAmounts(wrong, 'C with the receipt', await oneRow(c), { balance: 500_000, upTo60: 500_000 });
  const undone = await h.post(`/api/accounting/treasury/${Number(receiptRow.id)}/void`, { reason: 'آزمون' });
  if (undone.status !== 200) throw new Error(`setup: voiding the receipt ${brief(undone)}`);
  expectAmounts(wrong, 'C after the void', await oneRow(c), { balance: 1_500_000, upTo60: 500_000, upTo180: 1_000_000 });

  // 3) a cheque that bounced and went back: the debt is as old as its invoice; its last voucher waits for approval
  const b = await party('B');
  await sale(b, 100, 1_000_000);
  const received = await ChequeLifecycleService.createCheque({
    type: 'received', chequeNumber: `V12R-${h.tag}`, bankName: 'ملی', issueDate: d(40), dueDate: d(20), amount: 1_000_000,
    partyType: 'customer', partyId: b.id, partyName: b.name, username: 'v12',
  });
  await ChequeLifecycleService.updateChequeStatus(received.id, { status: 'bounced', actionDate: d(20), username: 'v12' });
  await approve('source_cheque_id', received.id);
  await ChequeLifecycleService.updateChequeStatus(received.id, { status: 'returned', actionDate: d(5), username: 'v12' });
  expectAmounts(wrong, 'B after the return', await oneRow(b), { balance: 1_000_000, upTo180: 1_000_000, draft: 1_000_000, pendingCheques: 0, bouncedCheques: 0 });
  expectEqual(wrong, 'B with approved vouchers only', (await oneRow(b, '&approvedOnly=true'))?.balance ?? '0', 0);
  await approve('source_cheque_id', received.id);
  expectAmounts(wrong, 'B approved', await oneRow(b, '&approvedOnly=true'), { balance: 1_000_000, upTo180: 1_000_000, draft: null });

  // the cheque deleted afterwards: its vouchers and their reversals leave the old invoice as it was
  await sale(b, 60, 300_000);
  await ChequeLifecycleService.deleteCheque(received.id, { username: 'v12' });
  expectEqual(wrong, 'reversals of the deleted cheque', (await h.q(
    `SELECT count(*)::int AS n FROM journal_vouchers r JOIN journal_vouchers v ON v.id = r.reference_id
      WHERE v.source_cheque_id = $1 AND r.reference_number LIKE 'REV-V%' AND r.is_deleted = 0`, [received.id]))[0]?.n, 3);
  expectAmounts(wrong, 'B after deleting the cheque', await oneRow(b), { balance: 1_300_000, upTo60: 300_000, upTo180: 1_000_000 });
  expectAmounts(wrong, 'B before the return', await oneRow(b, `&asOf=${d(10)}`), { balance: 300_000, upTo60: 300_000 });

  // 4) the payables side: a cheque of ours that bounced gives the supplier's old claim back at its own age
  const s = await party('S', 'supplier');
  await voucher(h, d(100), 'approved', [
    { account: acc.payable, credit: 800_000, detail: { type: 'supplier', id: s.id, name: s.name } },
    { account: acc.counter, debit: 800_000 },
  ]);
  const paid = await ChequeLifecycleService.createCheque({
    type: 'paid', chequeNumber: `V12P-${h.tag}`, bankName: 'ملی', issueDate: d(50), dueDate: d(6), amount: 800_000, bankAccountId: bank.id,
    partyType: 'supplier', partyId: s.id, partyName: s.name, username: 'v12',
  });
  await ChequeLifecycleService.updateChequeStatus(paid.id, { status: 'bounced', actionDate: d(6), username: 'v12' });
  expectAmounts(wrong, 'S after the bounce', await oneRow(s, '&kind=payable'), { balance: 800_000, upTo180: 800_000, pendingCheques: 0 });

  // 5) a reversal that was itself reversed leaves the first voucher, at its own age
  const twice = await party('twice');
  const lines = (debit: number, credit: number): Line[] => [
    { account: acc.receivable, debit, credit, detail: { type: 'customer', id: twice.id, name: twice.name } },
    { account: acc.counter, debit: credit, credit: debit },
  ];
  const refer = async (id: number, to: number, prefix: string) => {
    await h.q(`UPDATE journal_vouchers SET reference_id = $2, reference_number = $3 || (SELECT voucher_number FROM journal_vouchers WHERE id = $2) WHERE id = $1`, [id, to, prefix]);
  };
  const first = await voucher(h, d(100), 'approved', lines(700_000, 0));
  const back = await voucher(h, d(50), 'approved', lines(0, 700_000));
  await refer(back, first, 'REV-V');
  expectEqual(wrong, 'reversed once', (await oneRow(twice))?.balance ?? '0', 0);
  const again = await voucher(h, d(3), 'approved', lines(700_000, 0));
  await refer(again, back, 'RE-REV-V');
  expectAmounts(wrong, 'reversed twice', await oneRow(twice), { balance: 700_000, upTo180: 700_000 });

  // 6) an old reversal of another amount is no full cancellation: the rows stay and the buckets still sum to the balance
  const partial = await party('partial');
  const onPartial = (debit: number, credit: number): Line[] => lines(debit, credit).map(l => (l.detail ? { ...l, detail: { type: 'customer', id: partial.id, name: partial.name } } : l));
  const whole = await voucher(h, d(100), 'approved', onPartial(500_000, 0));
  await refer(await voucher(h, d(5), 'approved', onPartial(0, 400_000)), whole, 'VOID-REPOST-V');
  expectAmounts(wrong, 'reversed in part', await oneRow(partial), { balance: 100_000, upTo180: 100_000 });

  // 7) an ordinary voucher with both sides on the party is no reversal: its credit settles the oldest debt first (t7 A)
  const both = await party('both sides');
  const onBoth = (debit: number, credit: number): Line => ({ account: acc.receivable, debit, credit, detail: { type: 'customer', id: both.id, name: both.name } });
  await voucher(h, d(100), 'approved', [onBoth(500_000, 0), { account: acc.counter, credit: 500_000 }]);
  await voucher(h, d(10), 'approved', [onBoth(500_000, 0), onBoth(0, 500_000)]);
  expectAmounts(wrong, 'both sides of one voucher', await oneRow(both), { balance: 500_000, upTo30: 500_000 });

  // 8) a voucher voided by a repost goes with its reversal, whatever the prefix
  const swap = await party('repost');
  const onSwap = (debit: number, credit: number): Line => ({ account: acc.receivable, debit, credit, detail: { type: 'customer', id: swap.id, name: swap.name } });
  await voucher(h, d(100), 'approved', [onSwap(500_000, 0), { account: acc.counter, credit: 500_000 }]);
  const moved = await voucher(h, d(40), 'approved', [onSwap(200_000, 0), { account: acc.counter, credit: 200_000 }]);
  const reposted = await voucher(h, d(4), 'approved', [onSwap(0, 200_000), { account: acc.counter, debit: 200_000 }]);
  await refer(reposted, moved, 'VOID-REPOST-V');
  expectAmounts(wrong, 'voided by a repost', await oneRow(swap), { balance: 500_000, upTo180: 500_000 });

  // 9) an old cheque known only by the voucher on its own row: its return still leaves the debt at its own age
  const old = await party('old cheque');
  const onOld = (debit: number, credit: number): Line[] => [
    { account: acc.receivable, debit, credit, detail: { type: 'customer', id: old.id, name: old.name } },
    { account: acc.counter, debit: credit, credit: debit },
  ];
  await voucher(h, d(100), 'approved', onOld(600_000, 0));
  const registered = await voucher(h, d(50), 'approved', onOld(0, 600_000));
  const givenBack = await voucher(h, d(5), 'approved', onOld(600_000, 0));
  const [oldCheque] = await h.q(
    `INSERT INTO cheques (type, cheque_number, bank_name, issue_date, due_date, amount, status, party_name, voucher_id)
     VALUES ('received', $1, 'ملی', $2, $3, 600000, 'returned', $4, $5) RETURNING id`, [`V12O-${h.tag}`, d(50), d(20), old.name, registered]);
  await h.q(`UPDATE journal_vouchers SET source_cheque_id = $2 WHERE id = $1`, [givenBack, oldCheque?.id]);
  expectAmounts(wrong, 'old cheque given back', await oneRow(old), { balance: 600_000, upTo180: 600_000 });

  // 10) for every party the buckets sum to its balance when it owes, and to zero when it paid ahead
  const { fin } = await import('../../lib/financialDecimal.js');
  for (const kind of ['receivable', 'payable']) {
    for (const row of (await report(h, `kind=${kind}&export=true`)).rows) {
      const aged = Object.values(row.buckets).reduce((acc2, v) => acc2.add(v), fin(0));
      const owed = fin(row.balance).isNegative() ? fin(0) : fin(row.balance);
      if (!aged.equals(owed)) wrong.push(`${kind} ${row.key}: buckets ${aged.toString()}, balance ${row.balance}`);
    }
  }
  return 'void, returned cheque and reversal of a reversal keep the age of the debt';
}
