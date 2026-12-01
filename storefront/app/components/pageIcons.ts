import { Building2, Clock, Gift, Hand, Handshake, Heart, Leaf, Mail, MapPin, Phone, ShieldCheck, Sparkles, Star, Truck, type LucideIcon } from 'lucide-react';
import type { PageIcon } from '@erp/storefront/storefrontPageParts';

/** The page builder's icons as the site draws them (a page's cards, the home page's «چرا ما», a campaign's «کارت خبر») */
export const PAGE_ICON_SHAPES: Readonly<Record<PageIcon, LucideIcon>> = {
  leaf: Leaf, handshake: Handshake, truck: Truck, gift: Gift, heart: Heart, sparkles: Sparkles, clock: Clock, map: MapPin, phone: Phone, mail: Mail,
  shield: ShieldCheck, star: Star, hand: Hand, building: Building2,
};
