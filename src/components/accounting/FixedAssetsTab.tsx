import { useState } from 'react';
import { useFixedAssetSetup } from '../../hooks/accounting/useFixedAssetQueries';
import { readStateOf } from '../../lib/readState';
import { cn } from '../../utils';
import { ReadNotice } from '../common/ListState';
import { DepreciationPanel } from './fixedAssets/DepreciationPanel';
import { FixedAssetGroupsPanel } from './fixedAssets/FixedAssetGroupsPanel';
import { FixedAssetList } from './fixedAssets/FixedAssetList';

const SECTIONS = [
  { key: 'assets', label: 'دارایی‌ها' },
  { key: 'depreciation', label: 'استهلاک ماهانه' },
  { key: 'groups', label: 'گروه‌ها و عمر مفید' },
] as const;

/** v12 evaluation: «دارایی‌های ثابت» of the accounting page */
export function FixedAssetsTab() {
  const [section, setSection] = useState<typeof SECTIONS[number]['key']>('assets');
  const setup = useFixedAssetSetup();
  const read = readStateOf(setup);
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="بخش‌های دارایی ثابت" className="flex gap-1 overflow-x-auto bg-slate-100 dark:bg-slate-800 rounded-xl p-1 w-full sm:w-fit">
        {SECTIONS.map(s => (
          <button key={s.key} type="button" role="tab" id={`assets-tab-${s.key}`} aria-selected={section === s.key} aria-controls="assets-panel" onClick={() => setSection(s.key)}
            className={cn('px-4 py-2 text-xs font-bold rounded-lg whitespace-nowrap', section === s.key ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500 dark:text-slate-400')}>
            {s.label}
          </button>
        ))}
      </div>
      <ReadNotice read={read} title="گروه‌ها و حساب‌های دارایی ثابت از سرور خوانده نشد" />
      <div role="tabpanel" id="assets-panel" aria-labelledby={`assets-tab-${section}`}>
        {section === 'assets' && <FixedAssetList setup={setup.data} />}
        {section === 'depreciation' && <DepreciationPanel setup={setup.data} />}
        {section === 'groups' && <FixedAssetGroupsPanel setup={setup.data} read={read} />}
      </div>
    </div>
  );
}
