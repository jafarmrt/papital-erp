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
