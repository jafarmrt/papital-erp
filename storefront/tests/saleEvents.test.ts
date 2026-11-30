// v12 phase 10 (launch pack, «آمار فروش»): the three sale events told to GA4, «افزودن به سبد», «آغاز تسویه» and
// «خرید», with the products and sums only, once each.
import { describe, expect, it } from 'vitest';
import { ga4SaleEvent, purchaseEvent, sendSaleEvent, tellOnce, type SaleEvent } from '../app/components/SaleEvents';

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
    const event = purchaseEvent(order);
    const [name, params] = ga4SaleEvent(event);
    expect(name).toBe('purchase');
    expect(params).toMatchObject({ currency: 'USD', value: 3000000, shipping: 70000 });
    expect(params.items).toEqual([
      { item_id: 'SAMPLE-1', item_name: 'گردنبند کاشی نمونه', price: 1450000, quantity: 2 },
      { item_id: 'no-code-sample', item_name: 'کاسهٔ نمونه', price: 300000, quantity: 1 },
    ]);
    expect(typeof params.transaction_id).toBe('string');
    expect(params.transaction_id).not.toContain('000123');
    const sent = JSON.stringify(params);
    for (const secret of ['000123', 'گیرندهٔ آزمون', 'خریدار آزمون', '0912', '0935', 'buyer@example.com', 'خیابان آزمون', '1234567890', 'YALDA', 'یلدا']) {
      expect(sent).not.toContain(secret);
    }
    // a shipping paid on delivery has no amount to tell
    expect(ga4SaleEvent(purchaseEvent({ ...order, shipping: { ...order.shipping, kind: 'on_delivery', amount: '0' } }))[1]).not.toHaveProperty('shipping');
    expect(ga4SaleEvent(purchaseEvent({ ...order, discount: null }))[1].value).toBe(3200000);
  });

  it('sends only where GA4\'s setup script made gtag', () => {
    const calls: unknown[][] = [];
    expect(sendSaleEvent((...args: unknown[]) => { calls.push(args); }, { kind: 'add_to_cart', items: [necklace] })).toBe(true);
    expect(calls).toEqual([['event', 'add_to_cart', ga4SaleEvent({ kind: 'add_to_cart', items: [necklace] })[1]]]);
    for (const none of [undefined, null, {}, 'gtag']) expect(sendSaleEvent(none, { kind: 'add_to_cart', items: [necklace] })).toBe(false);
  });

  it('tells an event once a key, and an order once in this browser even when its page is opened again', () => {
    const calls: unknown[][] = [];
    const gtag = (...args: unknown[]) => { calls.push(args); };
    const add: SaleEvent = { kind: 'add_to_cart', items: [necklace] };
    expect(tellOnce(add, 'add-1', false, gtag, null)).toBe(true);
    expect(tellOnce(add, 'add-1', false, gtag, null)).toBe(false);
    expect(tellOnce(add, '', false, gtag, null)).toBe(false);
    // no gtag: nothing told, and the key stays free for when it is there
    expect(tellOnce(add, 'add-2', false, undefined, null)).toBe(false);
    expect(tellOnce(add, 'add-2', false, gtag, null)).toBe(true);

    const store = memory();
    const placed = purchaseEvent(order);
    expect(tellOnce(placed, 'order:1405-000123', true, gtag, store)).toBe(true);
    expect(store.getItem('sf_sale_events')).toBe('["order:1405-000123"]');
    // a new document (a reload) starts with nothing told, but the browser still has the order
    const kept = memory();
    kept.setItem('sf_sale_events', '["order:1405-000200"]');
    expect(tellOnce(placed, 'order:1405-000200', true, gtag, kept)).toBe(false);
    expect(calls.filter(c => c[1] === 'purchase')).toHaveLength(1);
    // a storage that throws never breaks the page
    const broken = { getItem: () => { throw new Error('storage off'); }, setItem: () => { throw new Error('storage off'); } };
    expect(tellOnce(placed, 'order:1405-000124', true, gtag, broken)).toBe(true);
  });
});
