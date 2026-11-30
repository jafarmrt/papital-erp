import { shippingQuote } from '@erp/storefront/storefrontRules';
import type { StorefrontPublicSettings } from '@erp/storefront/storefrontContracts';
import type { SiteShop } from './shopInfo';

/**
 * v12 phase 10 (launch pack, start plan §7.4 «سئو پیش از سوئیچ»): the shipping and return terms a product's schema.org
 * `Offer` carries, so a search engine can show them beside the product. Only what the shop's own settings say for
 * certain is told:
 *
 * - shipping: a method keeps no region, and the shop's other methods are for Tehran alone (Snapp, the courier) or no
 *   delivery at all (pickup at the gallery), so only the post («پست پیشتاز», code `post`, the method that reaches every
 *   city) is told for all of Iran, while it is active and its cost for this one item is the same to every province (flat,
 *   or by weight with no row for a single province), as the checkout would reckon it for the item alone (the
 *   free-shipping threshold included). Paid on delivery, or by province, or by weight for an item with no weight: nothing.
 * - returns: «بازگشت کالا» of «اطلاعات فروشگاه», nothing while the shop has said nothing.
 */
const IRAN = 'IR';
/** the methods that reach every city of Iran (the seeded post) */
const NATIONWIDE = new Set(['post']);

type ShippingMethods = StorefrontPublicSettings['shippingMethods'];

export function offerShipping(item: { retailPrice: string; weightGrams: number | null }, methods: ShippingMethods, freeThreshold: string) {
  if (!/^\d+$/.test(item.retailPrice)) return [];
  const threshold = /^\d+$/.test(freeThreshold) ? freeThreshold : '';
  return methods.flatMap((method) => {
    if (!NATIONWIDE.has(method.code) || method.pricing === 'on_delivery') return [];
    if (method.pricing === 'table' && (item.weightGrams === null || method.rates.some(r => r.province !== ''))) return [];
    if (method.pricing === 'flat' && !/^\d+$/.test(method.flatRate)) return [];
    const quote = shippingQuote(method, { province: '', weightGrams: item.weightGrams ?? 0, subtotal: item.retailPrice }, threshold);
    if (quote.kind !== 'cost' || !/^\d+$/.test(quote.amount)) return [];
    return [{
      '@type': 'OfferShippingDetails',
      shippingRate: { '@type': 'MonetaryAmount', value: quote.amount, currency: 'IRR' },
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: IRAN },
    }];
  });
}

export function offerReturns(returns: SiteShop['returns']) {
  if (!returns) return null;
  if (returns.days === 0) {
    return { '@type': 'MerchantReturnPolicy', applicableCountry: IRAN, returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted' };
  }
  return {
    '@type': 'MerchantReturnPolicy',
    applicableCountry: IRAN,
    returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
    merchantReturnDays: returns.days,
    returnMethod: 'https://schema.org/ReturnByMail',
    returnFees: returns.fees === 'free' ? 'https://schema.org/FreeReturn' : 'https://schema.org/ReturnFeesCustomerResponsibility',
  };
}
