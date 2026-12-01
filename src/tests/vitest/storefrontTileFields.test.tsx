import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TileFields } from '../../components/storefront/pages/TileFields';
import { STEPS_MAX, TILES_MAX, emptySection, type TileSection } from '../../lib/storefront/storefrontPageRules';

/** Site design piece 12: the builder's fields of «کاشی‌های عکس‌دار» and «گام‌ها» */
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useHasPermission: () => true };
});
afterEach(cleanup);

const assets = { titleOf: () => '', unusable: () => false, remember: () => undefined };
let last: TileSection | null = null;
function Harness({ kind }: { kind: 'tiles' | 'steps' }) {
  const [section, setSection] = useState(emptySection(kind) as TileSection);
  const options = { pages: [], content: [], categories: [], collections: [], campaigns: [], products: [], news: [] } as never;
  return <TileFields section={section} name="بخش ۱" assets={assets} options={options} onChange={(next) => { last = next; setSection(next); }} />;
}

describe('the fields of the tiles and steps parts', () => {
  it('writes, moves and removes tiles, each with its photo, words and a link chosen as in the menus', () => {
    render(<Harness kind="tiles" />);
    expect(screen.getAllByText(/ایستاده، ۱۰۸۰ در ۱۳۵۰/)).toHaveLength(2);
    expect(screen.getAllByText(/«نشانی درون سایت».*\/products\?max=1000000/)).toHaveLength(1);
    fireEvent.change(screen.getAllByLabelText('نام کاشی')[0], { target: { value: 'گوشواره' } });
    fireEvent.change(screen.getAllByLabelText('نام کاشی')[1], { target: { value: 'گردنبند' } });
    fireEvent.change(screen.getAllByLabelText('متن کوتاه (اختیاری)')[1], { target: { value: '۴ قطعه' } });
    fireEvent.click(screen.getByRole('button', { name: 'کاشی ۲ بالاتر' }));
    expect(last?.kind === 'tiles' && last.tiles.map(t => [t.title, t.text])).toEqual([['گردنبند', '۴ قطعه'], ['گوشواره', '']]);
    fireEvent.click(screen.getByRole('button', { name: 'حذف کاشی ۱' }));
    expect(last?.kind === 'tiles' && last.tiles.map(t => t.title)).toEqual(['گوشواره']);
    const add = screen.getByRole('button', { name: 'کاشی تازه' }) as HTMLButtonElement;
    for (let i = 1; i < TILES_MAX; i++) fireEvent.click(add);
    expect(screen.getAllByLabelText('نام کاشی')).toHaveLength(TILES_MAX);
    expect(add.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('نوشتهٔ دکمهٔ پایین بخش (اختیاری)'), { target: { value: 'همهٔ محصولات' } });
    expect(last?.buttonLabel).toBe('همهٔ محصولات');
  });

  it('asks a step for a title and words, its photo optional, and no link', () => {
    render(<Harness kind="steps" />);
    expect(screen.getAllByLabelText('عنوان گام')).toHaveLength(3);
    expect(screen.getAllByText(/«سازنده» ننامید/)).toHaveLength(3);
    expect(screen.queryByText(/\/products\?max=/)).toBeNull();
    fireEvent.change(screen.getAllByLabelText('متن گام (اختیاری)')[2], { target: { value: 'آمادهٔ هدیه' } });
    expect(last?.kind === 'steps' && last.steps[2].text).toBe('آمادهٔ هدیه');
    const add = screen.getByRole('button', { name: 'گام تازه' }) as HTMLButtonElement;
    fireEvent.click(add);
    expect(screen.getAllByLabelText('عنوان گام')).toHaveLength(STEPS_MAX);
    expect(add.disabled).toBe(true);
  });
});
