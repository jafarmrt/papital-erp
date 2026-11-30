// v12 phase 10 (launch pack, «آمار فروش»): the three sale events told to GA4, «افزودن به سبد», «آغاز تسویه» and
// «خرید», with the products and sums only, once each.
import { describe, expect, it } from 'vitest';
import { eventPage, ga4SaleEvent, purchaseEvent, sendSaleEvent, tellOnce, type SaleEvent } from '../app/components/SaleEvents';
import { addSale, purchaseIdOf } from '../app/lib/saleEvents.server';

const page = { page_location: 'https://shop.example/cart', page_title: 'سبد خرید', page_referrer: '' };

const necklace = { id: 'SAMPLE-1', name: 'گردنبند کاشی نمونه', price: '14500000', quantity: 2 };

const order = {
  number: '1405-000123',
  lines: [
    { slug: 'tile-necklace-sample', sku: 'SAMPLE-1', name: 'گردنبند کاشی نمونه', quantity: 2, unitPrice: '14500000', lineAmount: '29000000' },
    { slug: 'no-code-sample', sku: '', name: 'کاسهٔ نمونه', quantity: 1, unitPrice: '3000000', lineAmount: '3000000' },
  ],
  itemsAmount: '32000000',
  discount: { code: 'YALDA', title: 'جشنوارهٔ یلدا', amount: '2000000', amountToman: '200000' },
  shipping: { code: 'post', title: 'پست', kind: 'cost' as const, amount: '700000' },
  recipient: { name: 'گیرندهٔ آزمون', phone: '09121234567', province: 'تهران', city: 'تهران', address: 'خیابان آزمون', postalCode: '1234567890' },
  orderedBy: { name: 'خریدار آزمون', phone: '09351234567', email: 'buyer@example.com' },
};

const memory = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
};

describe('the GA4 sale events', () => {
  it('names the three GA4 e-commerce events, in toman under the dollar\'s code (GA4 has no rial), with the items\' code, name, price and count', () => {
    expect(ga4SaleEvent({ kind: 'add_to_cart', items: [necklace] })).toEqual(['add_to_cart', {
      currency: 'USD', value: 2900000, items: [{ item_id: 'SAMPLE-1', item_name: 'گردنبند کاشی نمونه', price: 1450000, quantity: 2 }],
    }]);
    // the checkout page does not know a group buyer's prices, so it sends none and no value
    expect(ga4SaleEvent({ kind: 'begin_checkout', items: [{ ...necklace, price: '' }] })).toEqual(['begin_checkout', {
      currency: 'USD', items: [{ item_id: 'SAMPLE-1', item_name: 'گردنبند کاشی نمونه', quantity: 2 }],
    }]);
  });

  it('tells a purchase with the items after the discount and the shipping apart, and nothing of the buyer or the order\'s number', () => {
    const event = purchaseEvent(order, 'tx-1');
    const [name, params] = ga4SaleEvent(event);
    expect(name).toBe('purchase');
    expect(params).toMatchObject({ currency: 'USD', value: 3000000, shipping: 70000 });
    expect(params.items).toEqual([
      { item_id: 'SAMPLE-1', item_name: 'گردنبند کاشی نمونه', price: 1450000, quantity: 2 },
      { item_id: 'no-code-sample', item_name: 'کاسهٔ نمونه', price: 300000, quantity: 1 },
    ]);
    expect(params.transaction_id).toBe('tx-1');
    const sent = JSON.stringify(params);
    for (const secret of ['000123', 'گیرندهٔ آزمون', 'خریدار آزمون', '0912', '0935', 'buyer@example.com', 'خیابان آزمون', '1234567890', 'YALDA', 'یلدا']) {
      expect(sent).not.toContain(secret);
    }
    // a shipping paid on delivery has no amount to tell
    expect(ga4SaleEvent(purchaseEvent({ ...order, shipping: { ...order.shipping, kind: 'on_delivery', amount: '0' } }, 'tx-1'))[1]).not.toHaveProperty('shipping');
    expect(ga4SaleEvent(purchaseEvent({ ...order, discount: null }, 'tx-1'))[1].value).toBe(3200000);
  });

  it('sends only where GA4\'s setup script made gtag', () => {
    const calls: unknown[][] = [];
    expect(sendSaleEvent((...args: unknown[]) => { calls.push(args); }, { kind: 'add_to_cart', items: [necklace] }, page)).toBe(true);
    expect(calls).toEqual([['event', 'add_to_cart', { ...ga4SaleEvent({ kind: 'add_to_cart', items: [necklace] })[1], ...page }]]);
    for (const none of [undefined, null, {}, 'gtag']) expect(sendSaleEvent(none, { kind: 'add_to_cart', items: [necklace] }, page)).toBe(false);
  });

  it('tells an event once a key, and an order once in this browser even when its page is opened again', () => {
    const calls: unknown[][] = [];
    const gtag = (...args: unknown[]) => { calls.push(args); };
    const add: SaleEvent = { kind: 'add_to_cart', items: [necklace] };
    expect(tellOnce(add, 'add-1', false, gtag, null, page)).toBe(true);
    expect(tellOnce(add, 'add-1', false, gtag, null, page)).toBe(false);
    expect(tellOnce(add, '', false, gtag, null, page)).toBe(false);
    // no gtag: nothing told, and the key stays free for when it is there
    expect(tellOnce(add, 'add-2', false, undefined, null, page)).toBe(false);
    expect(tellOnce(add, 'add-2', false, gtag, null, page)).toBe(true);

    const store = memory();
    const placed = purchaseEvent(order, 'tx-1');
    expect(tellOnce(placed, 'order:1405-000123', true, gtag, store, page)).toBe(true);
    expect(store.getItem('sf_sale_events')).toBe('["order:1405-000123"]');
    // a new document (a reload) starts with nothing told, but the browser still has the order
    const kept = memory();
    kept.setItem('sf_sale_events', '["order:1405-000200"]');
    expect(tellOnce(placed, 'order:1405-000200', true, gtag, kept, page)).toBe(false);
    expect(calls.filter(c => c[1] === 'purchase')).toHaveLength(1);
    // a storage that throws never breaks the page
    const broken = { getItem: () => { throw new Error('storage off'); }, setItem: () => { throw new Error('storage off'); } };
    expect(tellOnce(placed, 'order:1405-000124', true, gtag, broken, page)).toBe(true);
  });

  it('tells an event from an order\'s page as «an order\'s page», since gtag adds the page\'s address, title and referrer, which hold the number', () => {
    expect(eventPage('https://shop.example/orders/1405-000123?placed=1', 'سفارش ۱۴۰۵-۰۰۰۱۲۳ | گالری پاپیتال', ''))
      .toEqual({ page_location: 'https://shop.example/orders', page_title: 'سفارش', page_referrer: '' });
    // the routes match without regard to case
    expect(eventPage('https://shop.example/Orders/1405-000123', 'سفارش ۱۴۰۵-۰۰۰۱۲۳', '').page_location).toBe('https://shop.example/orders');
    // «پیگیری سفارش» keeps its title (no number in it) but not its query
    expect(eventPage('https://shop.example/orders/track?number=1405-000123', 'پیگیری سفارش', ''))
      .toEqual({ page_location: 'https://shop.example/orders/track', page_title: 'پیگیری سفارش', page_referrer: '' });
    // a page reached from an order's page: the referrer says only «an order's page»
    expect(eventPage('https://shop.example/checkout', 'ثبت سفارش', 'https://shop.example/orders/1405-000123?placed=1'))
      .toEqual({ page_location: 'https://shop.example/checkout', page_title: 'ثبت سفارش', page_referrer: 'https://shop.example/orders' });
    expect(eventPage('https://shop.example/cart?x=1', 'سبد خرید', 'https://other.example/a?b=1'))
      .toEqual({ page_location: 'https://shop.example/cart?x=1', page_title: 'سبد خرید', page_referrer: 'https://other.example/a?b=1' });
    // the part after # is never told (on «تعیین رمز» it is the link's one-time key)
    expect(eventPage('https://shop.example/account/set-password#pw_SECRET', 'تعیین رمز', 'https://shop.example/account/set-password#pw_SECRET'))
      .toEqual({ page_location: 'https://shop.example/account/set-password', page_title: 'تعیین رمز', page_referrer: 'https://shop.example/account/set-password' });
    expect(eventPage('not an address', 'x', 'also not').page_location).toBe('');
    for (const track of ['https://shop.example/orders/track/', 'https://shop.example/ORDERS/TRACK?number=1405-000123']) {
      expect(eventPage(track, 'پیگیری سفارش', '').page_location).toBe('https://shop.example/orders/track');
    }
    expect(eventPage('https://shop.example/cart', 'سبد خرید', 'https://shop.example/orders/track?number=1405-000123').page_referrer).toBe('https://shop.example/orders/track');
  });
});

describe('the server side of the sale events', () => {
  it('makes the add\'s event from the cart\'s own row and the count that went in, and none for a product not in the cart', () => {
    const rows = [{ slug: 'tile-necklace-sample', sku: 'SAMPLE-1', name: 'گردنبند کاشی نمونه', unit: '14500000', gone: false, quantity: 5 },
      { slug: 'old-sample', sku: '', name: '', unit: '', gone: true, quantity: 1 }];
    const sale = addSale({ slug: 'tile-necklace-sample', quantity: 2 }, rows);
    expect(sale?.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(sale?.event).toEqual({ kind: 'add_to_cart', items: [{ id: 'SAMPLE-1', name: 'گردنبند کاشی نمونه', price: '14500000', quantity: 2 }] });
    expect(addSale({ slug: 'old-sample', quantity: 1 }, rows)).toBeNull();
    expect(addSale({ slug: 'gift-set-sample', quantity: 1 }, rows)).toBeNull();
    expect(addSale(null, rows)).toBeNull();
  });

  it('gives an order one purchase id on every phone, which does not hold its number and differs under another key', () => {
    const before = process.env.STOREFRONT_API_KEY;
    process.env.STOREFRONT_API_KEY = 'key-one-not-a-secret';
    const id = purchaseIdOf('1405-000123');
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(purchaseIdOf('1405-000123')).toBe(id);
    expect(purchaseIdOf('1405-000124')).not.toBe(id);
    expect(id).not.toContain('000123');
    process.env.STOREFRONT_API_KEY = 'key-two-not-a-secret';
    expect(purchaseIdOf('1405-000123')).not.toBe(id);
    // with no key anyone could make it, so there is none
    process.env.STOREFRONT_API_KEY = '';
    expect(purchaseIdOf('1405-000123')).toBe('');
    if (before === undefined) delete process.env.STOREFRONT_API_KEY;
    else process.env.STOREFRONT_API_KEY = before;
  });
});
