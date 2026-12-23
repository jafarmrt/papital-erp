import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { StorefrontSettingsView, StorefrontTreasuryAccount } from '../../lib/storefront/storefrontContracts';

/** Full review, package 1: the money destination and the key of the site in «کالاها و تنظیمات سایت», and the bank warning */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...args), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});
const permissions = vi.hoisted(() => ({ current: [] as string[] }));
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useHasPermission: (key: string) => permissions.current.includes(key) };
});

const { bankCodeOfAccount, siteBankWarning } = await import('../../lib/storefront/siteBankWarning');
const { SHEBA_BANKS_CODE } = await import('../../utils/cardValidation');
const { permissionDefinition } = await import('../../lib/permissions/permissionCatalog');
const { ROLE_TEMPLATES } = await import('../../lib/permissions/roleTemplates');
const { StorefrontSettingsSections } = await import('../../components/storefront/StorefrontSettingsSections');

const MELLI_CARD = '6037991234567893';
const MELLAT_CARD = '6104337000000008';
const MELLI_IBAN = 'IR050170000000123456789012';
const account = (id: number, bankName: string, own: { shebaNumber?: string; cardNumber?: string } = {}): StorefrontTreasuryAccount =>
  ({ id, title: `حساب ${id}`, bankName, bankCode: bankCodeOfAccount({ bankName, ...own }) });
const ACCOUNTS = [account(1, 'بانک ملت شعبه شهر ری'), account(2, 'ملي'), account(3, 'صندوق شرکت'), account(4, 'نامشخص', { shebaNumber: MELLI_IBAN })];
const view = (over: Partial<StorefrontSettingsView> = {}): StorefrontSettingsView => ({
  cardNumber: MELLI_CARD, cardHolder: 'گالری', bankName: 'ملی', iban: '', freeShippingThreshold: '', reservationHours: 24, retailPriceList: '', wholesalePriceList: '',
  lowStockThreshold: 2, stockDisplay: 'status', warehouseCode: '', whatsappNumber: '', whatsappEnabled: false, enabled: false, ordersEnabled: false, treasuryAccountId: 2,
  openOrdersPerPhone: 3, approvalHours: 24, lateReceiptDays: 2, receiptReminderDays: 2, receiptEndDays: 2, refundDays: 2, version: 7, priceLists: [], warehouses: [], treasuryAccounts: ACCOUNTS, effectiveWarehouseCode: '',
  apiKey: { configured: true, hint: 'abcd', createdAt: null }, brand: { logo: '', favicon: '', usesCompanyLogo: true, version: 0 }, ...over,
});

afterEach(() => { cleanup(); fetchJson.mockReset(); permissions.current = []; });

async function open(section: 'settings' | 'key', data: StorefrontSettingsView) {
  fetchJson.mockImplementation((_url: string, init?: { method?: string }) => Promise.resolve(init?.method ? { success: true, data } : { data }));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <StorefrontSettingsSections canManage={permissions.current.includes('storefront.manage')} section={section} onSection={() => undefined} />
    </QueryClientProvider>,
  );
  await screen.findByRole('region', { name: section === 'key' ? 'کلید برنامه سایت' : 'پرداخت کارت به کارت' });
}
const isLocked = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).matches(':disabled');

describe('the bank of the site card against the receiving account', () => {
  it('reads the bank of an account from its Sheba, its card or its typed name', () => {
    expect(ACCOUNTS.map(a => a.bankCode)).toEqual(['012', '017', '', '017']);
    expect(bankCodeOfAccount({ bankName: 'ملت', cardNumber: MELLI_CARD })).toBe('017');
    expect(bankCodeOfAccount({})).toBe('');
    // every bank of the table is known by its own name, long or short; «توسعه» and «توسعه صادرات» stay apart
    for (const [code, bank] of Object.entries(SHEBA_BANKS_CODE)) {
      // «توسعه» alone can be short for two other banks
      const short = code === '051' ? ['موسسه توسعه'] : [bank.shortName, `بانک ${bank.shortName}`];
      for (const bankName of [...short, bank.name, `${bank.name} شعبه شهر ری`]) expect(bankCodeOfAccount({ bankName }), bankName).toBe(code);
    }
  });

  it('a bank name that is also an ordinary word counts only when it is said to be the bank', () => {
    const read = (bankName: string) => bankCodeOfAccount({ bankName });
    expect(read('شعبه شهر ری بانک ملت')).toBe('012');
    expect(read('شعبه توسعه بانک صادرات')).toBe('019');
    expect(read('شهر کرد - بانک صادرات')).toBe('019');
    expect(read('توسعه و تعاون')).toBe('022');
    expect(read('بانک ایران و ونزوئلا')).toBe('095');
    expect(read('مؤسسه اعتباری ملل')).toBe('075');
    expect(read('موسسه اعتباری کوثر')).toBe('073');
    expect(read('ملت شعبه مرکزی')).toBe('012');
    // not sure is not said
    for (const name of ['شهر کرد صادرات', 'شعبه شهر ری', 'حساب دی', 'بانک توسعه', 'بانک', '']) expect(read(name), name).toBe('');
  });

  it('warns only when both banks are known and differ', () => {
    const warn = (cardNumber: string, iban: string, treasuryAccountId: number) => siteBankWarning({ cardNumber, iban, treasuryAccountId }, ACCOUNTS);
    expect(warn(MELLI_CARD, '', 2)).toBeNull();
    expect(warn(MELLI_CARD, MELLI_IBAN, 4)).toBeNull();
    expect(warn(MELLI_CARD, '', 0)).toBeNull();
    expect(warn(MELLI_CARD, '', 3)).toBeNull();
    expect(warn('', '', 1)).toBeNull();
    expect(warn('1234567890123456', '', 1)).toBeNull();
    expect(warn(MELLI_CARD, '', 1)).toMatch(/^کارت سایت از «بانک ملی ایران» است، ولی این حساب از «بانک ملت»/);
    expect(warn(MELLI_CARD, MELLI_IBAN, 1)).toMatch(/^کارت و شبای سایت از «بانک ملی ایران» است/);
    expect(warn(MELLAT_CARD, MELLI_IBAN, 1)).toMatch(/^شبای سایت از «بانک ملی ایران» است/);
    expect(warn(MELLAT_CARD, 'IR430560000000000000000001', 2)).toMatch(/^کارت سایت از «بانک ملت» است و شبای سایت از «بانک سامان» است/);
  });

  it('takes a merged bank for the bank that holds its accounts now', () => {
    const sepah = [account(1, 'سپه')];
    expect(siteBankWarning({ cardNumber: '6273810000000000', iban: '', treasuryAccountId: 1 }, sepah)).toBeNull();
    expect(siteBankWarning({ cardNumber: '', iban: 'IR000630000000000000000001', treasuryAccountId: 1 }, sepah)).toBeNull();
    expect(siteBankWarning({ cardNumber: '6362140000000000', iban: '', treasuryAccountId: 2 }, ACCOUNTS)).toBeNull();
    expect(siteBankWarning({ cardNumber: '6395990000000000', iban: 'IR000520000000000000000001', treasuryAccountId: 1 }, sepah)).toBeNull();
    // a code this version of the form does not know says nothing
    expect(siteBankWarning({ cardNumber: MELLI_CARD, iban: '', treasuryAccountId: 1 }, [{ ...sepah[0], bankCode: '999' }])).toBeNull();
  });
});

describe('the site settings by permission', () => {
  it('a holder of the treasury key sees the warning as soon as the account is chosen, and may save', async () => {
    permissions.current = ['storefront.view', 'storefront.manage', 'accounting.treasury'];
    await open('settings', view());
    expect(screen.getByRole('status').textContent).toBe('');
    fireEvent.change(screen.getByLabelText('حساب دریافت کارت‌به‌کارت'), { target: { value: '1' } });
    expect(screen.getByRole('status').textContent).toContain('ولی این حساب از «بانک ملت»');
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره تنظیمات' }));
    await waitFor(() => expect(fetchJson.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true));
    const [, init] = fetchJson.mock.calls.find(([, i]) => i?.method === 'PUT') as [string, { body: string }];
    expect(JSON.parse(init.body)).toMatchObject({ treasuryAccountId: 1, cardNumber: MELLI_CARD });
  });

  it('the site manager alone finds the money fields closed and says why, and the rest open', async () => {
    permissions.current = ['storefront.view', 'storefront.manage'];
    await open('settings', view({ treasuryAccountId: 9 }));
    for (const label of ['شماره کارت', 'شماره شبا', 'نام صاحب حساب', 'نام بانک', 'حساب دریافت کارت‌به‌کارت']) expect(isLocked(label)).toBe(true);
    for (const label of ['مهلت پرداخت و رزرو (ساعت)', 'شماره واتس‌اپ فروشگاه', 'سایت سفارش می‌گیرد']) expect(isLocked(label)).toBe(false);
    expect(document.getElementById(screen.getByLabelText('حساب دریافت کارت‌به‌کارت').getAttribute('aria-describedby') ?? '')?.textContent).toContain('مجوز «عملیات خزانه‌داری»');
    // an account that was closed since is named, not shown as «انتخاب نشده»
    expect((screen.getByLabelText('حساب دریافت کارت‌به‌کارت') as HTMLSelectElement).selectedOptions[0].textContent).toBe('حساب پیشین (دیگر قابل استفاده نیست)');
    // with orders on it stops the save, so the form says what is left to do
    expect(screen.getByRole('status').textContent).toBe('');
    fireEvent.click(screen.getByLabelText('سایت سفارش می‌گیرد'));
    expect(screen.getByRole('status').textContent).toContain('حساب دیگری انتخاب نکند');
  });

  it('the key of the site is made only by its own permission, which no role template gives', async () => {
    permissions.current = ['storefront.view', 'storefront.manage', 'accounting.treasury'];
    await open('key', view());
    expect(screen.queryByRole('button', { name: 'ساخت کلید تازه' })).toBeNull();
    expect(screen.getByText(/مجوز «ساخت کلید برنامه سایت»/)).toBeTruthy();
    cleanup();
    permissions.current = ['storefront.view', 'storefront.key'];
    await open('key', view());
    expect(screen.getByRole('button', { name: 'ساخت کلید تازه' })).toBeTruthy();
    expect(permissionDefinition('storefront.key')?.requires).toEqual(['storefront.view']);
    expect(ROLE_TEMPLATES.filter(t => t.permissions.includes('storefront.key')).map(t => t.code)).toEqual([]);
  });

  // v12: the four waiting periods of a site order's money (docs/rules/treasury.md)
  it('saves the waiting periods of receipts and refunds with the rest of the form', async () => {
    permissions.current = ['storefront.view', 'storefront.manage'];
    await open('settings', view({ receiptEndDays: 5 }));
    const end = screen.getByLabelText('پایان سفارشی که رسیدش بی‌جواب مانده (روز)') as HTMLInputElement;
    expect(end.value).toBe('۵');
    fireEvent.change(end, { target: { value: '۰' } });
    expect(screen.getByText(/هرگز خودبه‌خود لغو نمی‌شود/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('یادآوری برگشت پول (روز)'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره تنظیمات' }));
    await waitFor(() => expect(fetchJson).toHaveBeenCalledWith('/storefront/settings', expect.objectContaining({ method: 'PUT' })));
    const sent = JSON.parse(String((fetchJson.mock.calls.find(c => (c[1] as { method?: string } | undefined)?.method === 'PUT')?.[1] as { body: string }).body));
    expect(sent).toMatchObject({ lateReceiptDays: 2, receiptReminderDays: 2, receiptEndDays: 0, refundDays: 7 });
  });
});
