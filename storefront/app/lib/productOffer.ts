import { shippingQuote } from '@erp/storefront/storefrontRules';
import type { StorefrontPublicSettings } from '@erp/storefront/storefrontContracts';
import type { SiteShop } from './shopInfo';

/**
 * v12 phase 10 (launch pack, start plan §7.4 «سئو پیش از سوئیچ»): the shipping and return terms a product's schema.org
 * `Offer` carries, so a search engine can show them beside the product. Only what the shop's own settings say for
 * certain is told:
 *
 * - shipping: one `OfferShippingDetails` per active method whose cost for this one item is the same to every province
 *   (a flat or free method, or a weight-priced one with no row for a single province), as the checkout would reckon it
 *   for the item alone (the free-shipping threshold included). A method paid on delivery, or whose cost depends on the
 *   province, is left out, and so is a weight-priced one for an item with no weight.
 * - returns: «بازگشت کالا» of «اطلاعات فروشگاه», nothing while the shop has said nothing.
 */
const IRAN = 'IR';

type ShippingMethods = StorefrontPublicSettings['shippingMethods'];

export function offerShipping(item: { retailPrice: string; weightGrams: number | null }, methods: ShippingMethods, freeThreshold: string) {
  if (!/^\d+$/.test(item.retailPrice)) return [];
  const threshold = /^\d+$/.test(freeThreshold) ? freeThreshold : '';
  return methods.flatMap((method) => {
    if (method.pricing === 'on_delivery') return [];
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
