import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LeadPartyDialog } from '../../components/crm/LeadPartyDialog';
import { useLeadPartyQuestion } from '../../hooks/crm/useLeadPartyQuestion';
import { LEAD_PARTY_QUESTION_CODE, leadPartyDifferences, type LeadPartyDecision } from '../../lib/customers/leadParty';
import { partyFieldsOfContacts, partyFormContacts } from '../../lib/customers/partyContacts';
import { PartyIndex } from '../../lib/customers/partyMatch';
import { separateParty } from '../../lib/customers/separateParty';

/** Full review fixes, package 8, piece 1: who a sales file belongs to, and the numbers the party form shows and saves */
const party = { id: 5, name: 'گالری نور', contactName: 'مریم رضایی (مدیر خرید)', phone: '09121111111, 09122222222', contacts: [{ name: 'مریم رضایی', role: 'مدیر خرید', phone: '09121111111' }] };

describe('leadPartyDifferences', () => {
  const of = (lead: Parameters<typeof leadPartyDifferences>[0], over = {}) => leadPartyDifferences(lead, { ...party, ...over }).map(d => d.label);
  it('says nothing about the party itself, a contact person of it, or any of its numbers', () => {
    expect(of({ company: 'گالری  نور', customerName: 'کسی دیگر', phone: '+989122222222' })).toEqual([]);
    expect(of({ customerName: 'مريم رضایی', phone: '۰۹۱۲۱۱۱۱۱۱۱' })).toEqual([]);
    expect(of({ customerName: '', phone: '' })).toEqual([]);
  });
  it('names another name and another phone', () => {
    expect(leadPartyDifferences({ company: 'شرکت الف', phone: '09350000000' }, party)).toEqual([
      { label: 'نام', lead: 'شرکت الف', party: 'گالری نور' },
      { label: 'تلفن', lead: '۰۹۳۵۰۰۰۰۰۰۰', party: '۰۹۱۲۱۱۱۱۱۱۱, ۰۹۱۲۲۲۲۲۲۲۲' },
    ]);
  });
  it('knows a party made separate: its name carries the phone, or its notes name the shared number', () => {
    const index = new PartyIndex([{ id: 1, name: 'محمد رضایی', phone: '09121111111' }]);
    const namesake = separateParty(index, { name: 'محمد رضایی', phone: '09350000000' });
    expect(namesake.noteLines).toEqual([]);
    expect(leadPartyDifferences({ customerName: 'محمد رضایی', phone: '09350000000' }, namesake)).toEqual([]);
    const shared = separateParty(index, { name: 'شرکت الف', phone: '09121111111' });
    expect([shared.phone, shared.owners]).toEqual(['', ['محمد رضایی']]);
    expect(leadPartyDifferences({ company: 'شرکت الف', phone: '09121111111' }, { ...shared, notes: shared.noteLines.join('\n') })).toEqual([]);
  });
  it('a name that nothing tells apart is reported, not saved twice', () => {
    const index = new PartyIndex([{ id: 1, name: 'محمد رضایی', phone: '09121111111' }]);
    expect(separateParty(index, { name: 'محمد رضایی', phone: '' }).takenName).toBe('محمد رضایی');
  });
});

describe('the contact lines of the party form', () => {
  it('shows a number that only the phone field holds, once', () => {
    expect(partyFormContacts(party).map(c => c.phone)).toEqual(['09121111111', '09122222222']);
    expect(partyFormContacts({ contactName: 'علی', phone: '09121111111, 02144444444' }).map(c => [c.name ?? '', c.phone])).toEqual([['علی', '09121111111'], ['', '02144444444']]);
    expect(partyFormContacts({})).toEqual([{ id: '1', name: '', phone: '', isPrimary: true }]);
  });
  it('gives the fields what the people say, and keeps a name already written', () => {
    expect(partyFieldsOfContacts([{ name: 'علی', role: 'فروش', phone: '09121111111' }, { phone: '+989121111111' }, { phone: '02144444444, 12' }]))
      .toEqual({ contactName: 'علی (فروش)', phone: '09121111111, 02144444444, 12' });
    expect(partyFieldsOfContacts([{ name: 'علی', role: 'فروش' }], 'علی').contactName).toBe('علی');
    expect(partyFieldsOfContacts([{ role: 'فروش', phone: '09121111111' }]).contactName).toBe('');
  });
});

describe('the question window', () => {
  afterEach(cleanup);
  const question = { who: { name: 'محمد رضایی', phone: '09350000000' }, candidates: [{ id: 5, name: 'محمد رضایی', contactName: '', phone: '09121111111', by: 'name' as const }] };
  const refused = Object.assign(new Error('ask'), { code: LEAD_PARTY_QUESTION_CODE, status: 409, details: question });

  function Host({ send, onDone }: { send: (d?: LeadPartyDecision) => Promise<string>; onDone: (r: unknown) => void }) {
    const { partyQuestion, sendWithPartyAnswer } = useLeadPartyQuestion();
    return (
      <>
        <button onClick={() => { void sendWithPartyAnswer(send).then(onDone, onDone); }}>save</button>
        {partyQuestion && <LeadPartyDialog {...partyQuestion} />}
      </>
    );
  }

  const open = (send: (d?: LeadPartyDecision) => Promise<string>) => {
    const onDone = vi.fn();
    render(<Host send={send} onDone={onDone} />);
    fireEvent.click(screen.getByText('save'));
    return onDone;
  };

  it('sends the save again with the seller\'s answer; nothing is chosen beforehand', async () => {
    const send = vi.fn().mockRejectedValueOnce(refused).mockResolvedValueOnce('saved');
    const onDone = open(send);
    const next = await screen.findByRole('button', { name: 'ادامه' });
    expect((next as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/همان «محمد رضایی» است/));
    fireEvent.click(next);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('saved'));
    expect(send.mock.calls).toEqual([[undefined], [{ choice: 'same', partyId: 5 }]]);
  });

  it('a new customer names the parties that were shown', async () => {
    const send = vi.fn().mockRejectedValueOnce(refused).mockResolvedValueOnce('saved');
    const onDone = open(send);
    fireEvent.click(await screen.findByLabelText(/مشتری تازه است/));
    fireEvent.click(screen.getByRole('button', { name: 'ادامه' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('saved'));
    expect(send.mock.calls[1]).toEqual([{ choice: 'separate', seenPartyIds: [5] }]);
  });

  it('closing the question saves nothing, and any other error is passed on', async () => {
    const send = vi.fn().mockRejectedValueOnce(refused);
    const onDone = open(send);
    fireEvent.click(await screen.findByRole('button', { name: 'انصراف' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
    expect(send).toHaveBeenCalledTimes(1);
    cleanup();
    const other = new Error('server');
    const failed = open(vi.fn().mockRejectedValueOnce(other));
    await waitFor(() => expect(failed).toHaveBeenCalledWith(other));
  });
});
