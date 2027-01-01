import { describe, expect, it } from 'vitest';
import { paleTextGapsOfSource, readableTextClass, repositoryPaleTextGaps } from '../../../scripts/pale-text';

const gaps = (jsx: string) => paleTextGapsOfSource(`export const A = () => ${jsx};`, 'A.tsx').map(g => `${g.pale} ${g.readable}`);

describe('v12 evaluation: no text is paler than it can be read', () => {
  it('a pale text on a light card is found with its readable step', () => {
    expect(gaps('<p className="text-xs text-slate-400">مانده</p>')).toEqual(['text-slate-400 text-slate-500']);
    expect(gaps('<div className="bg-slate-100"><span className="text-slate-500">{label}</span></div>')).toEqual(['text-slate-500 text-slate-600']);
    expect(gaps('<b className={ok ? "text-emerald-600" : "text-slate-900"}>{sum}</b>')).toEqual(['text-emerald-600 text-emerald-700']);
  });

  it('a child without a colour of its own shows its words in the colour around it', () => {
    expect(gaps('<div className="text-slate-400"><span className="flex">پایگاه‌داده</span></div>')).toEqual(['text-slate-400 text-slate-500']);
    expect(gaps('<div className="text-slate-400"><Icon /><span className="text-slate-700">پایگاه‌داده</span></div>')).toEqual([]);
  });

  it('a child in braces, in a list or in a fragment counts as words of the element around it', () => {
    for (const inside of ['{city && <span>{city}</span>}', '{rows.map(r => <i key={r.id}>{r.name}</i>)}', '<>{city}</>', '<CodeText value={code} />', '<b className={on ? "text-slate-700" : ""}>{city}</b>', '<b className="text-inherit">{city}</b>']) {
      expect(gaps(`<div className="text-slate-400">${inside}</div>`), inside).toEqual(['text-slate-400 text-slate-500']);
    }
    for (const inside of ['{on && <Star />}', '{rows.map(r => <Star key={r.id} />)}', '<Badge>{city}</Badge>', '<b className={tone}>{city}</b>', '<span className="sr-only">{city}</span>', '<b className={on ? "text-slate-700" : "text-slate-500"}>{city}</b>']) {
      expect(gaps(`<div className="text-slate-400">${inside}</div>`), inside).toEqual([]);
    }
  });

  it('a child without a colour is judged on its own background', () => {
    expect(gaps('<div className="text-slate-300"><span className="bg-slate-900">نسخه</span></div>')).toEqual([]);
    expect(gaps('<div className="text-slate-300"><span className={on ? "bg-slate-900" : ""}>نسخه</span></div>')).toEqual([]);
    expect(gaps('<p className="text-slate-500">مقدار <code className="bg-slate-100">{name}</code></p>')).toEqual(['text-slate-500 text-slate-600']);
  });

  it('a red needs its 700 on a tinted or grey surface, a blue or purple its 600', () => {
    expect(gaps('<p className="text-rose-500">{error}</p>')).toEqual(['text-rose-500 text-rose-600']);
    expect(gaps('<p className="bg-white text-rose-600">{error}</p>')).toEqual([]);
    expect(gaps('<p className="bg-rose-50 text-rose-600">{error}</p>')).toEqual(['text-rose-600 text-rose-700']);
    expect(gaps('<div className="bg-slate-50"><b className="text-red-600">{sum}</b></div>')).toEqual(['text-red-600 text-red-700']);
    expect(gaps('<a className="text-indigo-500">{name}</a>')).toEqual(['text-indigo-500 text-indigo-600']);
    expect(gaps('<a className="bg-indigo-50 text-indigo-600">{name}</a>')).toEqual([]);
  });

  it('the paler steps of a colour count too, and a row that is tinted at times is a tinted surface', () => {
    expect(gaps('<p className="text-rose-400">{error}</p>')).toEqual(['text-rose-400 text-rose-600']);
    expect(gaps('<p className="text-amber-300">{note}</p>')).toEqual(['text-amber-300 text-amber-700']);
    expect(gaps('<li className={on ? "bg-indigo-50" : "hover:bg-slate-50"}><b className="text-slate-500">{city}</b></li>')).toEqual(['text-slate-500 text-slate-600']);
    expect(gaps('<li className={`bg-white ${on ? "bg-indigo-50" : ""}`}><b className="text-slate-500">{city}</b></li>')).toEqual([]);
    expect(gaps('<div className="bg-slate-900"><div className="bg-white/10"><b className="text-slate-300">{city}</b></div></div>')).toEqual([]);
  });

  it('a faint dark tint and a light gradient are not dark, a strong conditional tint is a tint', () => {
    expect(gaps('<pre className="bg-rose-950/20 text-rose-300">{trace}</pre>')).toEqual(['text-rose-300 text-rose-600']);
    expect(gaps('<div className="bg-slate-900"><pre className="bg-rose-950/20 text-rose-300">{trace}</pre></div>')).toEqual([]);
    expect(gaps('<div className="bg-gradient-to-l from-indigo-50 to-white"><p className="text-slate-500">{hint}</p></div>')).toEqual(['text-slate-500 text-slate-600']);
    expect(gaps('<div className="bg-gradient-to-l from-indigo-700 to-slate-500"><p className="text-indigo-300">{hint}</p></div>')).toEqual([]);
    expect(gaps('<li className={on ? "bg-emerald-100/70" : ""}><p className="text-slate-500">{hint}</p></li>')).toEqual(['text-slate-500 text-slate-600']);
  });

  it('an icon keeps its tint and a text on a dark surface stays light', () => {
    expect(gaps('<span className="text-amber-500"><Star /></span>')).toEqual([]);
    expect(gaps('<div className="bg-slate-900"><p className="text-slate-400">نسخه</p></div>')).toEqual([]);
    expect(readableTextClass('slate', '400', 'dark')).toBeUndefined();
    expect(readableTextClass('slate', '500')).toBeUndefined();
  });

  it('no text of the pages and components is too pale', () => {
    expect(repositoryPaleTextGaps()).toEqual([]);
  });
});
