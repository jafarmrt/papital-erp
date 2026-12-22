// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isCommonPassword } from '../../lib/auth/commonPasswords';

const COMMON: Array<[string, string[]]> = [
  ['number runs', ['12345678', '1234567890', '87654321', '123123123', '147258369', '11223344', '00000000', '۱۲۳۴۵۶۷۸', '٠٩٨٧٦٥٤٣']],
  ['keyboard and alphabet runs', ['qwertyui', 'qwerty123', 'Qwerty12', '1qaz2wsx', '1234qwer', 'abcd1234', 'abcd12345678', 'asdfghjk', 'zxcvbnm1', 'ضصثقفغعه', 'شسیبلاتن']],
  ['runs with a little more', ['x12345678', '123456ab', '1234567a', '1234qwer!']],
  ['known mixes', ['1q2w3e4r', 'q1w2e3r4', '!QAZ2wsx', 'a1b2c3d4']],
  ['repeated pieces', ['aaaaaaaa', 'abababab', '12341234', 'aliali12', 'adminadmin']],
  ['common words', ['password', 'Password1', 'P@ssw0rd', 'P@ssw0rd!2024', 'pa$$1234', 'Admin@123', '@dmin123', 'welcome1', 'iloveyou', 'trustno1', 'changeme']],
  ['common words in Iran', ['ali12345', 'reza1365', 'Mohammad123', 'iran1234', 'perspolis', 'papital1405', 'رمزعبور', 'رمز عبور ۱', 'رمز\u200cعبور۱', 'علی۱۳۶۵۰', 'سلام۱۲۳۴', 'كاربر۱۲۳']],
];

/** The passwords everybody uses, whatever their digits, letter case or decoration; and ordinary good ones, which must pass */
describe('common_passwords', () => {
  it.each(COMMON)('refuses %s', (_kind, passwords) => {
    expect(passwords.filter(password => !isCommonPassword(password))).toEqual([]);
  });

  it('takes ordinary passwords', () => {
    const good = [
      'kaveh-river-88', 'gol.anar.3baran', 'three-blue-cups', 'sib talaei 40', 'xK9$mP2v', 'm7Rt!q2z', 'Tempor4ry!', 'Pw-Admin-Pass-2026', 'Tehran-Khane-7', 'رمز-آزمون-1405', 'گل‌سرخ کنار دریا',
    ];
    expect(good.filter(isCommonPassword)).toEqual([]);
  });

  it('answers at once for a very long text', () => {
    const start = performance.now();
    for (const text of ['a'.repeat(60_000), '1'.repeat(33) + 'a' + '!'.repeat(30), 'abc'.repeat(21)]) isCommonPassword(text);
    expect(performance.now() - start).toBeLessThan(500);
    expect(isCommonPassword('')).toBe(false);
  });
});
