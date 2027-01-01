import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { Tag } from 'lucide-react';
import { PageActions, PageActionsSlot, PageHeader } from '../../components/common/PageHeader';
import { getMenuGroups } from '../../components/layout/menuConfig';

afterEach(cleanup);

const root = path.resolve(__dirname, '../..');
const files = (dir: string): string[] => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? files(`${dir}/${entry.name}`) : entry.name.endsWith('.tsx') ? [`${dir}/${entry.name}`] : []);
const source = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const screens = [...files('pages'), ...files('components')];

/** reached from a project and from the seller's own pages, so the full menu has no such name */
const NOT_IN_THE_MENU = ['برنامه‌ریزی مواد و خرید پروژه', 'پورسانت فروش من'];
/** a record's own page takes the record's name, a sheet of paper and the pages before sign-in have no side menu */
const OWN_H1 = [
  'pages/LoginPage.tsx', 'pages/SetupPage.tsx', 'components/common/PageHeader.tsx', 'components/dashboard/PersonalBanner.tsx',
  'components/project/workspace/ProjectWorkspaceHeader.tsx', 'components/project/phone/ProjectPhoneHeader.tsx',
  'components/media/MediaProductInfoCard.tsx', 'components/audit/AuditPrintModal.tsx',
  'components/accounting/VoucherPrintModal.tsx', 'components/reports/ReportPrintHeader.tsx',
];

describe('v12 evaluation: one header on every page', () => {
  it('the title of a page is its name in the side menu', () => {
    const names = new Set(getMenuGroups(null, { isAdmin: true, permissions: [] }).flatMap(g => g.items.map(i => i.name)));
    const titles = screens.flatMap(file => [...source(file).matchAll(/<PageHeader\b[^>]*?\btitle="([^"]+)"/g)].map(m => m[1]));
    expect(titles.length).toBeGreaterThan(40);
    expect(titles.filter(title => !names.has(title) && !NOT_IN_THE_MENU.includes(title))).toEqual([]);

    const headings = /const TAB_HEADINGS = \{([\s\S]*?)\n\} as const/.exec(source('pages/AccountingPage.tsx'))?.[1] ?? '';
    const tabs = [...headings.matchAll(/^ {2}'?([\w-]+)'?: \{ title: '([^']+)'/gm)].filter(([, tab]) => tab !== 'coa');
    expect(tabs).toHaveLength(8);
    expect(tabs.filter(([, , title]) => !names.has(title))).toEqual([]);
  });

  it('no screen writes a page title of its own', () => {
    expect(screens.filter(file => source(file).includes('<h1') && !OWN_H1.includes(file))).toEqual([]);
  });

  it('the buttons of a tab stand in the header of the page', () => {
    function Page() {
      const [slot, setSlot] = useState<HTMLElement | null>(null);
      return (
        <PageActionsSlot.Provider value={slot}>
          <PageHeader icon={Tag} title="اسناد حسابداری" actionsRef={setSlot} />
          <main><PageActions><button>ثبت سند</button></PageActions></main>
        </PageActionsSlot.Provider>
      );
    }
    render(<Page />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'ثبت سند' })).toBeTruthy();
    expect(within(screen.getByRole('main')).queryByRole('button')).toBeNull();
  });
});

describe('v12 evaluation: one light look and buttons a finger can press', () => {
  const css = source('index.css');

  it('a device set to dark shows the same light screens', () => {
    expect(css).toContain('@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));');
    expect(css).toContain('color-scheme: light;');
    expect(screens.filter(file => /prefers-color-scheme|data-theme/.test(source(file)))).toEqual([]);
  });

  it('on a phone a button, a list and a field are at least 40 px', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 767px)'));
    expect(phone).toMatch(/:where\(button, \[role="tab"\], select, textarea, input:not\([^{]+\{\s*min-height: 2\.5rem;/);
    expect(phone).toMatch(/has\(> svg:only-child\)[^{]+\{\s*min-width: 2\.5rem;/);
  });
});
