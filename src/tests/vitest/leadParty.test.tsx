import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LeadPartyDialog } from '../../components/crm/LeadPartyDialog';
import { useLeadPartyQuestion } from '../../hooks/crm/useLeadPartyQuestion';
import { isPartyPersonWithPhone, LEAD_PARTY_QUESTION_CODE, leadPartyDifferences, type LeadPartyDecision } from '../../lib/customers/leadParty';
import { partyFieldsOfContacts, partyFormContacts } from '../../lib/customers/partyContacts';
import { partyNumbersOf, PartyIndex } from '../../lib/customers/partyMatch';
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

describe('the people and numbers of a party', () => {
  const office = { name: 'دفتر', phone: '02144444444, 09121111111', contacts: [{ name: 'علی', phone: '09121111111' }, { name: 'رضا', role: 'فروش', phone: '09123333333' }, { name: 'سارا', phone: '12' }] };
  it('a person counts with their own number or one of the field that is nobody else\'s', () => {
    expect(isPartyPersonWithPhone(office, 'رضا', '+989123333333')).toBe(true);
    expect(isPartyPersonWithPhone(office, 'علی', '02144444444')).toBe(true);
    expect(isPartyPersonWithPhone(office, 'علی', '09123333333')).toBe(false);
    expect(isPartyPersonWithPhone(office, 'رضا', '09121111111')).toBe(false);
    // a line without a name is nobody else
    expect(isPartyPersonWithPhone({ ...office, contacts: [office.contacts[0], { name: '', phone: '02144444444' }] }, 'علی', '02144444444')).toBe(true);
    expect(isPartyPersonWithPhone(office, 'مینا', '02144444444')).toBe(false);
  });
  it('every number is listed once, an extension kept alone is not a number', () => {
    expect(partyNumbersOf(office)).toEqual(['02144444444', '09121111111', '09123333333']);
  });
});

describe('the contact lines of the party form', () => {
  it('shows a contact name that only its field holds, and an extension kept as a phone is not a second number', () => {
    expect(partyFormContacts({ contactName: 'علی', contacts: [{ id: '1', name: '', phone: '09121111111', isPrimary: true }] }).map(c => c.name)).toEqual(['علی']);
    expect(partyFormContacts({ contactName: 'علی', contacts: [{ id: '1', name: 'رضا', isPrimary: true }] }).map(c => c.name)).toEqual(['رضا']);
    // the field may hold the name before a rename or another role: the people are the current ones
    expect(partyFormContacts({ contactName: 'علی (خرید)', contacts: [{ id: '1', name: 'علی', role: 'مدیر', phone: '1234567' }, { id: '2', phone: '7654321' }] }).map(c => c.name)).toEqual(['علی', undefined]);
    expect(partyFormContacts({ contactName: '(خرید)', contacts: [{ id: '1', name: '', role: 'خرید' }] })).toHaveLength(1);
    const line = { phone: '02144444444, 12', contacts: [{ id: '1', name: 'الف', phone: '02144444444' }, { id: '2', name: 'ب', phone: '12' }] };
    expect(partyFormContacts(line)).toHaveLength(2);
    expect(partyFieldsOfContacts(partyFormContacts(line)).phone).toBe('02144444444, 12');
  });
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
        {partyQuestion && <LeadPartyDialog key={partyQuestion.id} {...partyQuestion} />}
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

  it('a second question of the same save keeps what was said to the first', async () => {
    const second = Object.assign(new Error('ask'), { ...refused, details: { ...question, candidates: [{ id: 8, name: 'شرکت الف', contactName: '', phone: '09121111111, +390212345', by: 'phone' as const }] } });
    const send = vi.fn().mockRejectedValueOnce(refused).mockRejectedValueOnce(second).mockResolvedValueOnce('saved');
    const onDone = open(send);
    fireEvent.click(await screen.findByLabelText(/مشتری تازه است/));
    fireEvent.click(screen.getByRole('button', { name: 'ادامه' }));
    const option = await screen.findByLabelText(/همان «شرکت الف» است/);
    // each number is read apart
    expect(option.closest('label')?.textContent).toMatch(/۰۹۱۲۱۱۱۱۱۱۱\u2069، \u2066\+۳۹۰۲۱۲۳۴۵/);
    fireEvent.click(screen.getByLabelText(/مشتری تازه است/));
    fireEvent.click(screen.getByRole('button', { name: 'ادامه' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('saved'));
    expect(send.mock.calls[2]).toEqual([{ choice: 'separate', seenPartyIds: [5, 8] }]);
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
