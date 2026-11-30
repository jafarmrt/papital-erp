// v12 phase 10 (launch pack, «سئو پیش از سوئیچ»): the shipping and return terms of a product's structured data, only as
// far as the shop's own settings say them for certain.
import { describe, expect, it } from 'vitest';
import { offerReturns, offerShipping } from '../app/lib/productOffer';
import { siteShop } from '../app/lib/shopInfo';

const method = (over: Record<string, unknown>) => ({
  code: 'post', title: 'پست', description: '', pricing: 'flat', flatRate: '700000', isFreeShippingEligible: true, rates: [], ...over,
}) as Parameters<typeof offerShipping>[1][number];

const necklace = { retailPrice: '14500000', weightGrams: 25 };
const rate = (value: string) => ({
  '@type': 'OfferShippingDetails',
  shippingRate: { '@type': 'MonetaryAmount', value, currency: 'IRR' },
  shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IR' },
});

describe('the shipping of a product\'s offer', () => {
  it('tells the post\'s cost for the item alone, free once the item reaches the threshold', () => {
    expect(offerShipping(necklace, [method({})], '')).toEqual([rate('700000')]);
    expect(offerShipping(necklace, [method({ pricing: 'free', flatRate: '0' })], '')).toEqual([rate('0')]);
    expect(offerShipping(necklace, [method({})], '14500000')).toEqual([rate('0')]);
    expect(offerShipping(necklace, [method({ isFreeShippingEligible: false })], '10000000')).toEqual([rate('700000')]);
    expect(offerShipping(necklace, [method({})], '20000000')).toEqual([rate('700000')]);
  });

  it('leaves out what it cannot say for all of Iran: a method that is not the post, paid on delivery, a cost by province, by weight with no weight', () => {
    // review: pickup at the gallery is no delivery, and a flat courier may be for Tehran alone; a method keeps no region
    expect(offerShipping(necklace, [method({ code: 'pickup', pricing: 'free', flatRate: '0' }), method({ code: 'courier' }), method({ code: 'Post' })], '')).toEqual([]);
    expect(offerShipping(necklace, [method({ pricing: 'on_delivery' })], '')).toEqual([]);
    const byWeight = method({ pricing: 'table', rates: [{ province: '', maxWeightGrams: 1000, rate: '900000' }] });
    expect(offerShipping(necklace, [byWeight], '')).toEqual([rate('900000')]);
    expect(offerShipping({ ...necklace, weightGrams: null }, [byWeight], '')).toEqual([]);
    expect(offerShipping({ ...necklace, weightGrams: 2000 }, [byWeight], '')).toEqual([]);
    const byProvince = method({ pricing: 'table', rates: [{ province: '', maxWeightGrams: null, rate: '900000' }, { province: 'تهران', maxWeightGrams: null, rate: '500000' }] });
    expect(offerShipping(necklace, [byProvince], '')).toEqual([]);
    // a price or a rate that is not whole rial tells nothing
    expect(offerShipping({ ...necklace, retailPrice: '' }, [method({})], '')).toEqual([]);
    expect(offerShipping(necklace, [method({ flatRate: '' })], '')).toEqual([]);
  });
});

describe('the return terms of a product\'s offer', () => {
  it('tells nothing while the shop has said nothing, «not taken back» for 0 days, and the window and its payer otherwise', () => {
    expect(offerReturns(null)).toBeNull();
    expect(offerReturns({ days: 0, fees: '' })).toEqual({
      '@type': 'MerchantReturnPolicy', applicableCountry: 'IR', returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted',
    });
    expect(offerReturns({ days: 7, fees: 'free' })).toMatchObject({
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow', merchantReturnDays: 7, returnFees: 'https://schema.org/FreeReturn',
    });
  });

  it('takes the ERP\'s answer only as a whole number of days in range, with a known payer for a window', () => {
    expect(siteShop({}).returns).toBeNull();
    expect(siteShop({ returns: { days: null, fees: '' } }).returns).toBeNull();
    expect(siteShop({ returns: { days: 0, fees: 'buyer' } }).returns).toEqual({ days: 0, fees: '' });
    expect(siteShop({ returns: { days: 14, fees: 'buyer' } }).returns).toEqual({ days: 14, fees: 'buyer' });
    for (const returns of [{ days: 14, fees: '' }, { days: 14, fees: 'shop' }, { days: 400, fees: 'free' }, { days: 1.5, fees: 'free' }, { days: '14', fees: 'free' }, { days: -1, fees: 'free' }, 'x']) {
      expect(siteShop({ returns }).returns).toBeNull();
    }
  });
});
