import { describe, expect, it } from 'vitest';
import { relatedTitleOf } from '../app/lib/catalog';

describe('site review fix 4a: the title of the related row', () => {
  it('names the category plainly, so a category of several words reads', () => {
    expect(relatedTitleOf({ category: 'گوشواره آویز', collections: [] })).toBe('محصولات دیگر دستهٔ گوشواره آویز');
  });

  it('still names the first collection when there is one', () => {
    expect(relatedTitleOf({ category: 'گوشواره', collections: ['نمونه‌الف', 'دوم'] })).toBe('دیگر قطعه‌های کالکشن نمونه‌الف');
  });
});
