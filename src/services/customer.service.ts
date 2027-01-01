import { eq, and, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../db/drizzle.js';
import { resolvePartyRunningAccount, type PartyRunningAccountLink } from './customers/customerRunningAccount.js';
import { customers } from '../db/schema.js';
import { systemNowUtcIso } from '../lib/businessClock.js';
import { checkOccVersion, nextVersion, OptimisticLockError } from '../lib/occHelper.js';
import { NotFoundError, ValidationError } from '../errors/customErrors.js';
import { contactChannelErrors, emailError, normalizeContactChannels, normalizeEmail, type ContactChannelsInput } from '../lib/customers/contactChannels.js';
import { partyContactFieldsAfter, partyFieldsOfContacts } from '../lib/customers/partyContacts.js';
import {
  assertCustomerNameAvailable, assertPartyNumbersAvailable, customerNameKey, guardCustomerName,
} from './customers/customerIdentity.js';
import { resolvePartyGroup } from './customers/customerGroups.service.js';
import { assertCustomerDeletable } from './customers/customerDeleteGuard.js';

export interface ContactPerson {
  id?: string;
  name?: string;
  role?: string;
  phone?: string;
  /** v10.1.15 (N-02، ت۲): ایمیل هر فرد رابط */
  email?: string;
  isPrimary?: boolean;
}

export interface BankInfo {
  bankName?: string;
  accountNumber?: string;
  shaba?: string;
  cardNumber?: string;
}

export interface CreateCustomerInput {
  name: string;
  contactName?: string;
  country?: string;
  province?: string;
  city?: string;
  phone?: string;
  address?: string;
  notes?: string;
  partyType?: 'customer' | 'supplier' | 'both';
  supplierCategory?: string;
  bankInfo?: BankInfo;
  contacts?: ContactPerson[];
  /** v10.1.15 (N-02 بخش ۱): راه‌های ارتباط طرف حساب */
  website?: string;
  email?: string;
  instagram?: string;
  /** v12 colleague sales: the colleague or partner this party stands for, and the running account its invoices go to */
  personnelId?: number | null;
  runningAccount?: string | null;
  /** v12: after how many days its sales invoices are to be paid; null for none, and a supplier has none */
  paymentDays?: number | null;
  /** v12: the percent discount the invoice form proposes for it; null for none, and a supplier has none */
  discountPercent?: number | null;
  /** v12: the one group of the customer for the reports; null for none, and a supplier has none */
  groupId?: number | null;
}

/**
 * v10.1.15 (N-02 بخش ۱): وب‌سایت، ایمیل و اینستاگرام فرستاده‌شده و ایمیل هر فرد رابط با یک قاعده سنجیده و پاک می‌شوند؛
 * نادرست ۴۲۲ `CUSTOMER_CONTACT_CHANNEL_INVALID` با پیام هر فیلد است، پیش از هر نوشتن.
 */
export function resolveContactChannels(input: ContactChannelsInput, contacts: ContactPerson[] | undefined): {
  channels: ReturnType<typeof normalizeContactChannels>;
  contacts: ContactPerson[] | undefined;
} {
  const errors: string[] = Object.values(contactChannelErrors(input));
  const cleanContacts = contacts?.map((c) => {
    if (c.email === undefined) return c;
    const error = emailError(c.email);
    if (error) errors.push(`${c.name?.trim() || 'فرد رابط'}: ${error}`);
    return { ...c, email: normalizeEmail(c.email) };
  });
  if (errors.length) throw new ValidationError(errors.join(' '), { errors }, 'CUSTOMER_CONTACT_CHANNEL_INVALID');
  return { channels: normalizeContactChannels(input), contacts: cleanContacts };
}

/**
 * v8.0.122 (TD-403): ویرایش همیشه نسخه رکوردی را که از آن ساخته شده همراه دارد (version یا expectedVersion).
 * v10.0.33 (TD-975): هر فیلدی که در بدنه نیست مقدار کنونی‌اش را نگه می‌دارد.
 */
export type UpdateCustomerInput = Partial<CreateCustomerInput> & ({ version: number; expectedVersion?: number } | { version?: number; expectedVersion: number });

export class CustomerService {
  /**
   * Retrieves a customer by ID with soft-delete filter
   */
  static async getById(id: number, executor: DbExecutor = orm): Promise<typeof customers.$inferSelect | null> {
    const [row] = await executor
      .select()
      .from(customers)
      .where(and(eq(customers.id, id), eq(customers.isDeleted, 0)));
    return row || null;
  }

  /**
   * Creates a new customer/supplier with uniqueness validation
   */
  static async createCustomer(
    data: CreateCustomerInput,
    executor: DbExecutor = orm
  ): Promise<typeof customers.$inferSelect> {
    const name = data.name.trim();
    const partyType = data.partyType || 'customer';
    const supplierCategory = data.supplierCategory?.trim() || '';
    const bankInfo = data.bankInfo || {};
    const country = data.country?.trim() || 'ایران';
    const province = data.province?.trim() || '';
    const city = data.city?.trim() || '';
    const address = data.address?.trim() || '';
    const notes = data.notes?.trim() || '';
    const resolved = resolveContactChannels({ website: data.website ?? '', email: data.email ?? '', instagram: data.instagram ?? '' }, data.contacts);
    const contacts = resolved.contacts || [];

    // Auto-derive contactName and phone from contacts if available
    const activeContacts = (contacts as ContactPerson[]).filter((c) => c.name?.trim() || c.phone?.trim() || c.email?.trim());
    const ofContacts = partyFieldsOfContacts(activeContacts);
    const contactName = data.contactName?.trim() || ofContacts.contactName;
    const phone = data.phone?.trim() || ofContacts.phone;

    // v9.0.8 (TD-420): نام با کلید ایندکس یکتای uq_customers_name_active؛ نقض ایندکس در رقابت همان پیام را می‌دهد
    if (name) await assertCustomerNameAvailable(name, executor);

    // v9.0.7 (TD-419): تلفن با کلید تطبیق (همان شماره با نگارش دیگر تکراری است)؛ هر شمارهٔ فیلد و افراد رابط سنجیده می‌شود
    await assertPartyNumbersAvailable({ phone, contacts: activeContacts }, executor);
    // v12 colleague sales: the link to a colleague or partner and their running account
    const link = await resolvePartyRunningAccount(executor, data, null, { partyType });

    const groupId = await resolvePartyGroup(executor, data.groupId, null, partyType);

    const createdAt = systemNowUtcIso();
    const [created] = await guardCustomerName(() => executor
      .insert(customers)
      .values({
        name,
        contactName,
        country,
        province,
        phone,
        city,
        address,
        notes,
        partyType,
        supplierCategory,
        bankInfo,
        contacts: activeContacts,
        ...resolved.channels,
        personnelId: link.personnelId,
        runningAccount: link.runningAccount,
        paymentDays: partyType === 'supplier' ? null : data.paymentDays ?? null,
        discountPercent: partyType === 'supplier' ? null : data.discountPercent ?? null,
        groupId,
        createdAt,
        isDeleted: 0,
        version: 1
      })
      .returning());

    return created;
  }

  /**
   * Updates an existing customer with OCC verification and row-level safety
   */
  static async updateCustomer(
    id: number,
    data: UpdateCustomerInput,
    executor: DbExecutor = orm
  ): Promise<{ previous: typeof customers.$inferSelect; current: typeof customers.$inferSelect }> {
    const customerId = Number(id);
    const [prevCust] = await executor
      .select()
      .from(customers)
      .where(and(eq(customers.id, customerId), eq(customers.isDeleted, 0)));

    if (!prevCust) {
      throw new NotFoundError('طرف حساب مورد نظر یافت نشد.');
    }

    // v8.0.122 (TD-403): قفل خوش‌بینانه همیشه اجرا می‌شود؛ پیش‌تر نسخه در مسیر حذف می‌شد و این بررسی هرگز اجرا نمی‌شد
    const expectedVersion = Number(data.expectedVersion ?? data.version);
    checkOccVersion(prevCust, { entityType: 'Customer', entityId: customerId, expectedVersion });

    // v10.0.33 (TD-975): فیلد نفرستاده مقدار کنونی را نگه می‌دارد (پیش‌تر پیش‌فرض‌های Zod آن را خالی می‌کردند)
    const keep = (sent: string | undefined, current: string | null): string => (sent === undefined ? (current ?? '') : sent.trim());
    const name = data.name === undefined ? prevCust.name : data.name.trim();
    const partyType = data.partyType ?? ((prevCust.partyType as CreateCustomerInput['partyType']) || 'customer');
    const supplierCategory = keep(data.supplierCategory, prevCust.supplierCategory);
    // اطلاعات بانکی فرستاده‌شده روی مقدار کنونی ادغام می‌شود؛ کلید نفرستاده همان می‌ماند
    const bankInfo = data.bankInfo === undefined
      ? (prevCust.bankInfo ?? {})
      : { ...((prevCust.bankInfo as BankInfo | null) ?? {}), ...data.bankInfo };
    const country = keep(data.country, prevCust.country) || 'ایران';
    const province = keep(data.province, prevCust.province);
    const city = keep(data.city, prevCust.city);
    const address = keep(data.address, prevCust.address);
    const notes = keep(data.notes, prevCust.notes);
    // v10.1.15 (N-02 بخش ۱): راه ارتباط نفرستاده مقدار کنونی را نگه می‌دارد (قاعده TD-975)
    const resolved = resolveContactChannels({ website: data.website, email: data.email, instagram: data.instagram }, data.contacts);
    // Full review fixes, package 8: the contact name and the phone field follow the contact people
    const { contactName, phone, contacts: activeContacts } = partyContactFieldsAfter(prevCust, {
      contactName: data.contactName, phone: data.phone,
      contacts: resolved.contacts?.filter((c) => c.name?.trim() || c.phone?.trim() || c.email?.trim()),
    });

    // v9.0.8 (TD-420): فقط نام تازه سنجیده می‌شود (هم‌نام‌های قدیمی ویرایش را نمی‌بندند)
    if (name && customerNameKey(name) !== customerNameKey(prevCust.name)) await assertCustomerNameAvailable(name, executor, customerId);

    // v9.0.7 (TD-419): فقط شماره تازه سنجیده می‌شود؛ نگه داشتن شماره قبلی (با هر نگارشی) ویرایش را رد نمی‌کند
    await assertPartyNumbersAvailable({ phone, contacts: activeContacts }, executor, prevCust);

    // v12 colleague sales: invoices finalized after this follow the new link; issued ones keep their stamp
    const link = await resolvePartyRunningAccount(executor, data,
      { personnelId: prevCust.personnelId, runningAccount: (prevCust.runningAccount || '') as PartyRunningAccountLink['runningAccount'] },
      { partyType: partyType || 'customer', customerId });

    const groupId = await resolvePartyGroup(executor, data.groupId, prevCust.groupId, partyType || 'customer');

    const updatedData: Partial<typeof customers.$inferInsert> = {
      personnelId: link.personnelId,
      runningAccount: link.runningAccount,
      paymentDays: partyType === 'supplier' ? null : data.paymentDays === undefined ? prevCust.paymentDays : data.paymentDays,
      discountPercent: partyType === 'supplier' ? null : data.discountPercent === undefined ? prevCust.discountPercent : data.discountPercent,
      groupId,
      name,
      contactName,
      country,
      province,
      phone,
      city,
      address,
      notes,
      partyType,
      supplierCategory,
      bankInfo,
      contacts: activeContacts,
      ...resolved.channels,
      version: nextVersion(prevCust.version)
    };

    // ویرایش هم‌زمانی که میان خواندن و نوشتن نسخه را جلو برده باشد ردیفی را تغییر نمی‌دهد و تداخل گزارش می‌شود
    const [current] = await guardCustomerName(() => executor
      .update(customers)
      .set(updatedData)
      .where(and(eq(customers.id, customerId), eq(customers.version, prevCust.version), eq(customers.isDeleted, 0)))
      .returning());
    if (!current) {
      throw new OptimisticLockError({ entityType: 'Customer', entityId: customerId, expectedVersion });
    }

    return { previous: prevCust, current };
  }

  /**
   * Soft-deletes a customer (isDeleted = 1)
   */
  static async deleteCustomer(
    id: number,
    executor: DbExecutor = orm
  ): Promise<typeof customers.$inferSelect> {
    const customerId = Number(id);
    // v9.0.10 (TD-431): زیر قفل ردیف طرف حساب؛ مانده، سند پیش‌نویس یا پیش‌فاکتور، پرونده فعال، پروژه یا چک باز حذف را رد می‌کند
    const remove = async (tx: DbExecutor) => {
      const [delCust] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.isDeleted, 0)))
        .for('update');

      if (!delCust) {
        throw new NotFoundError('مشتری یافت نشد.');
      }
      await assertCustomerDeletable(delCust, tx);

      await tx
        .update(customers)
        .set({ isDeleted: 1 })
        .where(sql`${customers.id} = ${customerId}`);

      return delCust;
    };
    return executor === orm ? orm.transaction(remove) : remove(executor);
  }
}
