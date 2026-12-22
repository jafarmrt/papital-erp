import { toLatinDigits } from '../numericInput.js';
import { LISTED_PASSWORDS, LISTED_WORDS, words } from './commonPasswordList.js';

/**
 * Passwords in everyday use, refused for a new password of a staff member (`passwordPolicy.ts`) or a site buyer
 * (`storefrontBuyerRules.ts`). Nothing is asked from another service. Refused are: the top of the published lists
 * (`commonPasswordList.ts`) and the words below, each with only digits and signs around or signs inside it; keyboard, alphabet and
 * number runs, one after another or one letter of each in turn, with at most two more characters; a short piece typed
 * again and again; a date in eight digits; a mobile number; and nothing but spaces. A list never holds every weak password: the lock after
 * wrong passwords stays the guard behind it.
 */

/** Given names in everyday use, in Latin letters */
const IRANIAN_NAMES = words(`
  ali alireza mohammad mohamad muhammad mohammadreza mohamadreza hossein hosein hussein hasan hassan reza amir amirali amirhossein
  amirhosein mehdi mahdi saeed saeid hamid hamidreza majid milad farhad omid arash javad abolfazl ahmad ahmadreza akbar asghar abbas
  mahmoud mahmood mostafa morteza mojtaba masoud masood vahid navid behnam behzad babak kamran kaveh siavash soheil sina pouya
  peyman payam ehsan iman erfan arman armin aria arya ramin shahin yaser younes yousef davood ebrahim esmaeil jafar karim rahim rasoul
  fateme fatemeh zahra maryam sara sahar parisa mahsa nazanin narges elham leila leyla samira mahdieh mahnaz mina mona nasrin nasim
  neda negar niloofar niloufar parvin pegah roya samaneh setareh shabnam shima shirin simin somayeh sepideh tahereh yasaman zeinab
  zeynab azadeh atefeh bahar bahareh hanieh hoda marzieh masoumeh mohaddeseh`);

/** The same in Persian letters */
const PERSIAN_NAMES = words(`
  علی علیرضا محمد محمدرضا حسین حسن رضا امیر مهدی سعید احمد اکبر اصغر عباس محمود مصطفی مرتضی مجتبی مسعود حمید مجید میلاد فرهاد امید آرش جواد
  ابوالفضل فاطمه زهرا مریم سارا سحر پریسا مهسا نازنین نرگس الهام لیلا سمیرا زینب معصومه مینا نسرین ندا نگار`);
const GIVEN_NAMES = [...IRANIAN_NAMES, ...PERSIAN_NAMES];

/** Common even with digits and signs around them, with spaces or signs inside, or typed twice */
const COMMON_WORDS = new Set([
  ...LISTED_WORDS,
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
    yahossein yahosein yazahra yamahdi eshgh eshghe eshgham asheghetam dooset doosetdaram azizam khodaya parvardegar`),
  // given names in Iran; two of them together are one word too (`isCommonWord`)
  ...GIVEN_NAMES,
  ...words(`
    hosseini hoseini mohammadi mohamadi ahmadi rezaei rezaee karimi moradi jafari akbari rahimi hashemi mousavi`),
  // this shop
  ...words(`
    papital papitalgallery papitalerp gallery erp shop store jewelry`),
  // Persian letters
  ...words(`
    رمز رمزعبور رمزمن پسورد گذرواژه مدیر ادمین کاربر سلام ایران تهران خدا الله یاعلی یاحسین عشق عشقم عزیزم دوستتدارم پرسپولیس استقلال
    پاپیتال گالری گالریپاپیتال فروشگاه جواهر`),
]);

/** Runs a hand types without thinking; each also counts backwards */
const RUNS = [
  '01234567890123456789', '1357924680', '24681012141618', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'qwertz', 'azerty',
  '1qaz', '2wsx', '3edc', '4rfv', '5tgb', '6yhn', '7ujm', 'qazwsxedcrfvtgbyhnujm', '147', '258', '369', '159', '357',
  'ضصثقفغعهخحجچ', 'شسیبلاتنمکگ', 'ظطزرذدپو', 'ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی',
];
const ALL_RUNS = [...RUNS, ...RUNS.map(run => [...run].reverse().join(''))];
const MIN_PIECE = 3;
/** a longer password is not looked at */
const SHAPE_MAX = 64;
/** a shape is looked for in the letters and digits alone when at least this many are left: `Aa@12345` is common, `K9;xyz;#` is not */
const BARE_MIN = 7;
/** no common word, even typed twice, is longer */
const WORD_MAX = 32;

/** signs and digits people put in place of a letter */
const LOOKALIKES: Readonly<Record<string, string>> = { '@': 'a', '4': 'a', '0': 'o', '3': 'e', '$': 's', '5': 's', '1': 'i', '!': 'i', '7': 't' };

/** the digit under each sign of the number row: `!QAZ@WSX` is `1qaz2wsx` typed with Shift */
const SHIFTED_DIGITS: Readonly<Record<string, string>> = { '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0' };

/** One form for comparing: small letters, Latin digits, Persian «ی» and «ک», no half-space or other unseen mark, no space around */
export function foldPassword(text: string): string {
  return toLatinDigits(String(text ?? '')).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').trim().toLowerCase();
}

/** a short piece again and again, or every letter typed twice: `abababab`, `aliali12`, `aabb1122` */
const isRepeatedPiece = (text: string): boolean => /^(.{1,4})\1+$/su.test(text) || /^(.{1,4})\1{2,}.{0,3}$/su.test(text) || /^(?:(.)\1){3,}$/su.test(text);

const isRun = (text: string): boolean => ALL_RUNS.some(run => run.includes(text)) || /^(.)\1+$/su.test(text);

/** the whole text is runs of three or more, one after another: `1234qwer`, `abcd1234`, `aaa111` */
function isMadeOfRuns(text: string): boolean {
  const reachable = new Array<boolean>(text.length + 1).fill(false);
  reachable[0] = true;
  for (let start = 0; start < text.length; start++) {
    if (!reachable[start]) continue;
    for (let end = start + MIN_PIECE; end <= text.length && isRun(text.slice(start, end)); end++) reachable[end] = true;
  }
  return reachable[text.length];
}

/** one letter of each of two runs in turn: `1q2w3e4r`, `a1b2c3d4`, `11223344` */
function isTwoRunsInTurn(text: string): boolean {
  const letters = [...text];
  return letters.length >= 2 * MIN_PIECE && [0, 1].every(turn => isRun(letters.filter((_, at) => at % 2 === turn).join('')));
}

/** runs with at most two more characters at the ends: `qwerty12`, `x12345678`, `Aa112233` */
const isRunsWithEnds = (text: string): boolean => [[0, 0], [0, 1], [1, 0], [0, 2], [1, 1], [2, 0]].some(([before, after]) => {
  const middle = text.slice(before, text.length - after);
  return isMadeOfRuns(middle) || isTwoRunsInTurn(middle);
});

/** a day in eight digits, in either order and either calendar: `13650512`, `12051365`, `19900101` */
const DATE = /^(?:(?:13|14|19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?:13|14|19|20)\d\d)$/;

/** a mobile number of Iran, with or without its country code */
const MOBILE = /^(?:0|98|0098)?9\d{9}$/;

const hasCommonShape = (text: string): boolean => isRepeatedPiece(text) || isRunsWithEnds(text) || DATE.test(text) || MOBILE.test(text);

/** the shapes in the text as typed, in its letters and digits alone, and with the signs of the number row read as digits */
function isCommonShape(text: string): boolean {
  const bare = (typed: string) => typed.replace(/[^\p{L}\p{N}]/gu, '');
  const unshifted = bare([...text].map(ch => SHIFTED_DIGITS[ch] ?? ch).join(''));
  return hasCommonShape(text) || [bare(text), unshifted].some(form => form.length >= BARE_MIN && hasCommonShape(form));
}

/** `mohammadali`, `amir.reza`, `محمدعلی` */
const isTwoNames = (text: string): boolean => GIVEN_NAMES.some(name => text.startsWith(name) && GIVEN_NAMES.includes(text.slice(name.length)));

const isCommonWord = (text: string): boolean => {
  if (text.length > WORD_MAX) return false;
  const typed = text.replace(/[\s._-]+/g, '');
  const read = [...typed].map(ch => LOOKALIKES[ch] ?? ch).join('');
  const bare = text.replace(/[^\p{L}\p{N}]+/gu, '');
  return [typed, read, bare].some(form => COMMON_WORDS.has(form.replace(/^(.+?)\1+$/su, '$1')) || COMMON_WORDS.has(form) || isTwoNames(form));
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
  if (!text) return password.length > 0;
  if (text.length > SHAPE_MAX) return false;
  return LISTED_PASSWORDS.has(text) || isCommonShape(text) || isCommonWordWithSigns(text);
}
