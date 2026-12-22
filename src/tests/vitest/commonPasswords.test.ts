// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isCommonPassword } from '../../lib/auth/commonPasswords';

const COMMON: Array<[string, string[]]> = [
  ['number runs', ['12345678', '1234567890', '87654321', '123123123', '147258369', '11223344', '00000000', '۱۲۳۴۵۶۷۸', '٠٩٨٧٦٥٤٣']],
  ['keyboard and alphabet runs', ['qwertyui', 'qwerty123', 'Qwerty12', '1qaz2wsx', '1234qwer', 'abcd1234', 'abcd12345678', 'asdfghjk', 'zxcvbnm1', 'ضصثقفغعه', 'شسیبلاتن']],
  ['runs with a little more', ['x12345678', '123456ab', '1234567a', '1234qwer!']],
  ['two runs in turn', ['1q2w3e4r', 'q1w2e3r4', '1q2w3e4r5t6y', 'a1b2c3d4', 'a1s2d3f4', '10203040', '1122334455', 'Aa112233', 'Aa102030', '11223344a', 'aabb1122', '1q2w3e4r12', '13579246', '24681012', '24681012!']],
  ['runs with signs in them or typed with Shift', ['!QAZ2wsx', '1qaz@WSX', '!@#$%^&*', 'Aa@123456', 'Aa@12345', '12345@Aa', '1234@123', '1234@1234', 'Abc123!@#', '1 2 3 4 5 6 7 8']],
  ['published lists', ['michelle', 'Samantha1', 'corvette', 'midnight', 'starwars77', 'ncc1701d', '4815162342']],
  ['dates and mobile numbers', ['13650512', '12051365', '19900101', '۱۳۷۰/۰۵/۱۲', '09121234567', '+98 912 123 4567']],
  ['nothing but spaces', ['        ', '\u200c'.repeat(8), ' \u200c\u200f\u00a0    ']],
  ['repeated pieces', ['aaaaaaaa', 'abababab', '12341234', 'aliali12', 'adminadmin']],
  ['common words', ['password', 'Password1', 'P@ssw0rd', 'P@ssw0rd!2024', 'pa$$1234', 'Admin@123', '@dmin123', 'welcome1', 'iloveyou', 'trustno1', 'changeme', 'admin@admin', 'Admin@Admin1', 'test@test1']],
  ['common words in Iran', ['ali12345', 'reza1365', 'Mohammad123', 'iran1234', 'perspolis', 'papital1405', 'رمزعبور', 'رمز عبور ۱', 'رمز\u200cعبور۱', 'علی۱۳۶۵۰', 'سلام۱۲۳۴', 'كاربر۱۲۳', 'hosseini', 'mohammadali', 'ahmad1234', 'amir.reza', 'Reza-Ali_88', 'محمدعلی۱۳۷۰', 'محمد رضا ۷۷']],
];

/** The passwords everybody uses, whatever their digits, letter case or decoration; and ordinary good ones, which must pass */
describe('common_passwords', () => {
  it.each(COMMON)('refuses %s', (_kind, passwords) => {
    expect(passwords.filter(password => !isCommonPassword(password))).toEqual([]);
  });

  it('takes ordinary passwords', () => {
    const good = [
      'kaveh-river-88', 'gol.anar.3baran', 'three-blue-cups', 'sib talaei 40', 'xK9$mP2v', 'm7Rt!q2z', 'Tempor4ry!', 'Pw-Admin-Pass-2026', 'Tehran-Khane-7', 'رمز-آزمون-1405', 'گل‌سرخ کنار دریا', '8f$K!2pQ', '57+L:#KJ', 'nNnT!KA&', 'm$7&&123!', 'K9;xyz;#', 'Zx+131!=', 'Zz9!Zz8!q', 'blue horse river', 'dariush.b.71', '13650512-kaveh-r', '20461399',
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
