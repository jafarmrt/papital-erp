import { toLatinDigits } from '../numericInput.js';

/**
 * Passwords in everyday use, refused for a new password of a staff member (`passwordPolicy.ts`) or a site buyer
 * (`storefrontBuyerRules.ts`). No list is downloaded: a short list of words and three shapes cover the ones at the top of
 * every published list, in Latin and in Persian letters: a common word with only digits and signs around it, keyboard,
 * alphabet or number runs with at most two more characters, and a short piece typed again and again.
 */

/** Common passwords in none of the shapes, as `foldPassword` gives them */
const WHOLE_PASSWORDS = new Set([
  '1q2w3e4r', '1q2w3e4r5t', '1q2w3e4r5t6y', 'q1w2e3r4', 'q1w2e3r4t5', 'a1b2c3d4', 'a1b2c3d4e5', '1a2b3c4d', 'zaq12wsx', '!qaz2wsx', '!qaz@wsx',
  '00112233', '11223344', '1122334455', '112233445566', '44332211', '12345678910', '1234567891011', '10203040', '1020304050', '13579246', '1357924680',
  '24681012', '31415926',
]);

const words = (text: string): string[] => text.trim().split(/\s+/);

/** Common even with digits and signs around them, with a space inside, or typed twice */
const COMMON_WORDS = new Set([
  // the top of the published lists
  ...words(`
    password passwords passwd passw pass mypassword mypass newpassword newpass secret letmein welcome login logmein changeme default
    admin administrator root superuser user username guest test demo temp master manager server system support access computer
    internet windows google facebook instagram telegram samsung iphone android iloveyou loveyou lovely love forever whatever trustno
    nothing freedom hello sunshine princess monkey dragon shadow killer hunter football baseball basketball soccer superman batman
    spiderman pokemon starwars matrix michael jordan jennifer jessica daniel charlie andrew thomas ashley summer winter flower
    chocolate cookie diamond mercedes ferrari barcelona realmadrid liverpool chelsea arsenal ronaldo messi abc abcd xyz qwe qwer
    qwerty qaz qazwsx asd asdf zxc zxcv`),
  // the same in Iran
  ...words(`
    iran irani tehran persian persia perspolis persepolis esteghlal shiraz esfahan isfahan mashhad tabriz salam khoda allah yaali
    yahossein yahosein yazahra yamahdi eshgh eshghe eshgham asheghetam dooset doosetdaram azizam ali alireza mohammad mohamad muhammad
    mohammadreza mohamadreza hossein hosein hussein hasan hassan reza amir amirali amirhossein amirhosein mehdi mahdi saeed saeid
    hamid majid milad farhad omid arash javad abolfazl fateme fatemeh zahra maryam sara sahar parisa mahsa nazanin narges elham leila
    leyla samira mahdieh`),
  // this shop
  ...words(`
    papital papitalgallery papitalerp gallery erp shop store jewelry`),
  // Persian letters
  ...words(`
    رمز رمزعبور رمزمن پسورد گذرواژه مدیر ادمین کاربر سلام ایران تهران خدا الله یاعلی یاحسین عشق عشقم عزیزم دوستتدارم پرسپولیس استقلال
    علی علیرضا محمد محمدرضا حسین حسن رضا امیر مهدی سعید فاطمه زهرا مریم سارا پاپیتال گالری گالریپاپیتال فروشگاه جواهر`),
]);

/** Runs a hand types without thinking; each also counts backwards */
const RUNS = [
  '01234567890123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'qwertz', 'azerty',
  '1qaz', '2wsx', '3edc', '4rfv', '5tgb', '6yhn', '7ujm', 'qazwsxedcrfvtgbyhnujm', '147', '258', '369', '159', '357',
  'ضصثقفغعهخحجچ', 'شسیبلاتنمکگ', 'ظطزرذدپو', 'ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی',
];
const ALL_RUNS = [...RUNS, ...RUNS.map(run => [...run].reverse().join(''))];
const MIN_PIECE = 3;
/** a longer password is not looked at */
const SHAPE_MAX = 64;
/** no common word, even typed twice, is longer */
const WORD_MAX = 32;

/** signs and digits people put in place of a letter */
const LOOKALIKES: Readonly<Record<string, string>> = { '@': 'a', '4': 'a', '0': 'o', '3': 'e', '$': 's', '5': 's', '1': 'i', '!': 'i', '7': 't' };

/** One form for comparing: small letters, Latin digits, Persian «ی» and «ک», no half-space, no space around */
export function foldPassword(text: string): string {
  return toLatinDigits(String(text ?? '')).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\u200c/g, '').trim().toLowerCase();
}

const isRepeatedPiece = (text: string): boolean => /^(.{1,4})\1+$/su.test(text) || /^(.{1,4})\1{2,}.{0,3}$/su.test(text);

/** the whole text is runs of three or more, one after another: `1234qwer`, `abcd1234`, `aaa111` */
function isMadeOfRuns(text: string): boolean {
  const reachable = new Array<boolean>(text.length + 1).fill(false);
  reachable[0] = true;
  for (let start = 0; start < text.length; start++) {
    if (!reachable[start]) continue;
    for (let end = start + MIN_PIECE; end <= text.length; end++) {
      const piece = text.slice(start, end);
      if (!ALL_RUNS.some(run => run.includes(piece)) && !/^(.)\1+$/su.test(piece)) break;
      reachable[end] = true;
    }
  }
  return reachable[text.length];
}

/** runs with at most two more characters at the ends: `qwerty12`, `x12345678` */
const isRunsWithEnds = (text: string): boolean => [[0, 0], [0, 1], [1, 0], [0, 2], [1, 1], [2, 0]]
  .some(([before, after]) => isMadeOfRuns(text.slice(before, text.length - after)));

const isCommonWord = (text: string): boolean => {
  if (text.length > WORD_MAX) return false;
  const typed = text.replace(/\s+/g, '');
  const read = [...typed].map(ch => LOOKALIKES[ch] ?? ch).join('');
  return [typed, read].some(form => COMMON_WORDS.has(form.replace(/^(.+?)\1+$/su, '$1')) || COMMON_WORDS.has(form));
};

/** `P@ssw0rd!2024`, `@dmin123`: a common word with only digits and signs around it, some of which may stand for a letter */
function isCommonWordWithSigns(text: string): boolean {
  const lead = text.search(/\p{L}/u);
  if (lead < 0) return false;
  const tail = text.length - (/[^\p{L}]*$/u.exec(text)?.[0].length ?? 0);
  for (let start = 0; start <= lead; start++) {
    for (let end = tail; end <= text.length; end++) if (isCommonWord(text.slice(start, end))) return true;
  }
  return false;
}

export function isCommonPassword(password: string): boolean {
  const text = foldPassword(password);
  if (!text || text.length > SHAPE_MAX) return false;
  return WHOLE_PASSWORDS.has(text) || isRepeatedPiece(text) || isRunsWithEnds(text) || isCommonWordWithSigns(text);
}
