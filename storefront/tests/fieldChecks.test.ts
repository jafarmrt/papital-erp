import { describe, expect, it } from 'vitest';
import { FIELD_WORDS, invalidMessage } from '../app/lib/fieldChecks';

const state = (kind: string, valueMissing = true, typeMismatch = false) => ({ kind, valueMissing, typeMismatch });

describe('site review fix 3b: the words for a field the browser would not send', () => {
  it('asks to write an empty text, phone, email or long text', () => {
    for (const kind of ['text', 'tel', 'email', 'textarea', 'password']) expect(invalidMessage(state(kind))).toBe(FIELD_WORDS.write);
  });

  it('asks to pick a choice, to tick a tick and to choose a file', () => {
    expect(invalidMessage(state('radio'))).toBe(FIELD_WORDS.pick);
    expect(invalidMessage(state('select'))).toBe(FIELD_WORDS.pick);
    expect(invalidMessage(state('checkbox'))).toBe(FIELD_WORDS.tick);
    expect(invalidMessage(state('file'))).toBe(FIELD_WORDS.file);
  });

  it('says an email that is no email in the words of the server', () => {
    expect(invalidMessage(state('email', false, true))).toBe('نشانی ایمیل را درست بنویسید (مانند name@example.com).');
  });

  it('falls back to a plain ask to correct', () => {
    expect(invalidMessage(state('text', false, false))).toBe(FIELD_WORDS.fix);
  });

  it('writes Persian only', () => {
    for (const words of Object.values(FIELD_WORDS)) expect(words.replace(/name@example\.com/, '')).not.toMatch(/[A-Za-z0-9]/);
  });
});
