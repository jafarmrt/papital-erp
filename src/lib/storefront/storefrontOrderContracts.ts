import type { CancelReason, OrderStatus, PaymentMethod, ReceiptStatus, ReceiptTransferKind } from './storefrontOrderRules.js';
import type { AppliedDiscount } from './storefrontDiscountContracts.js';
import type { FollowUpKind, ReceiptWarning, RefundStatus } from './storefrontOrderFollowUp.js';

/**
 * v11 phase 8.2a: the answers of the order routes, one contract for the server, the ERP orders screen and the storefront
 * app (`AGENTS.md` §6.5). Amounts are whole rials as digit strings; `…Toman` is the same amount in tomans for the buyer.
 * A buyer's answer carries only that order and that buyer's own address; no cost, no other customer, no accounting row.
 */

/** `POST /api/storefront/v1/shipping/quote` */
export interface ShippingQuoteRequest {
  province: string;
  lines: Array<{ slug: string; quantity: number }>;
  /** v11 phase 8.2c: a discount code to try on this cart; a code that does not apply is a 422 on the field `discountCode` */
  discountCode?: string;
}

export interface ShippingOption {
  code: string;
  title: string;
  description: string;
  /** 'cost': the amount is added to the order; 'on_delivery': the buyer pays the courier, the order adds nothing */
  kind: 'cost' | 'on_delivery';
  amount: string;
  amountToman: string;
  free: boolean;
}

/** v12 phase 8a review: one cart line at the price this buyer pays (the group's price for a wholesale account) */
export interface QuotedLine {
  slug: string;
  quantity: number;
  /** what the line costs this buyer (after a sale on it) */
  amount: string;
  /** v12 phase 11b: the line at its base price, before a sale (`amount` when none), to strike through */
  listAmount: string;
  /** v12 phase 11b: the last day of the sale on the line (a Tehran day `YYYY-MM-DD`), null when none */
  saleEndsOn: string | null;
}

export interface ShippingQuoteAnswer {
  /** what the items cost this buyer, after the sales on them; a code comes off this */
  itemsAmount: string;
  /** v12 phase 11b: what the sales took off the items ('0' when none); the items before the sales are itemsAmount + saleAmount */
  saleAmount: string;
  /** v12 phase 8a review: the cart's lines with their amounts, for the order summary (their sum is `itemsAmount`) */
  lines: QuotedLine[];
  /** v11 phase 8.2c: the code that applied (free shipping is reckoned on the items after it), or null */
  discount: AppliedDiscount | null;
  /** the methods this cart and province can use, in the site's order (a weight-priced method needs every item's weight) */
  options: ShippingOption[];
}

/** `POST /api/storefront/v1/orders` */
export interface PlaceOrderRequest {
  /** a random key the app makes once per checkout (16 to 80 of A-Z a-z 0-9 _ -, e.g. a UUID); the same key and body answer the same order and its tracking key again, so it must not be guessable */
  requestKey: string;
  recipientName: string;
  /**
   * the buyer's mobile: the ERP's customer is found or made by it, the order's texts and a guest's phone proof are for it,
   * and its open orders are counted. v12 phase 8c: the recipient's own phone, when another person, is `recipientPhone`.
   */
  phone: string;
  /** v12 phase 8c (site review 2.5): the buyer's name, whom the ERP's customer is named after; absent or '' = the recipient */
  buyerName?: string;
  /** v12 phase 8c: the recipient's mobile, a contact for the courier only (no code, no texts); absent or '' = the buyer's */
  recipientPhone?: string;
  /** v12 phase 8c (owner's decision 13): a gift, free, with an optional message for its card (`GIFT_MESSAGE_MAX`) */
  gift?: boolean;
  giftMessage?: string;
  /** v12 phase 8c: a signed-in buyer keeps the address in the account's address book (ignored for a guest, or a full book) */
  saveAddress?: boolean;
  province: string;
  city: string;
  address: string;
  postalCode: string;
  note: string;
  shippingMethod: string;
  lines: Array<{ slug: string; quantity: number }>;
  /** v11 phase 8.2b part 2: 'card' (the default) or, for a signed-in account of a group that allows it, 'on_account' */
  paymentMethod?: PaymentMethod;
  /** v11 phase 8.2c: a discount code; the order is refused (422 on `discountCode`) when it no longer applies */
  discountCode?: string;
  /**
   * v12 phase 7: while the site signs in by SMS (`smsLogin` of the public settings), a guest's order presents the phone
   * proof of `POST /auth/otp/verify` for `phone`; without it, or with a used, expired or another phone's proof, the order
   * is 422 `STOREFRONT_PHONE_PROOF_REQUIRED` and nothing is made. A signed-in account sends none. Not part of the request:
   * a repeat with the same key and body replays the order without it.
   */
  phoneProof?: string;
  /**
   * v12 phase 8e (start plan §5, owner's decision of 21 Aban 1405): the buyer's email and its proof
   * (`POST /auth/email-code/verify`), the guest's proof while `smsLogin` is off and `emailLogin` on («حالت بی پیامک»);
   * a signed-in account whose email is proven needs no proof for its own email. Such an order goes on the customer with
   * that email (never one found by the phone, which nobody proved), and no text goes to its phone. The email enters the
   * request hash only when given; the proof never does.
   */
  email?: string;
  emailProof?: string;
}

export interface OrderPaymentInfo {
  cardNumber: string;
  cardHolder: string;
  bankName: string;
  iban: string;
}

export interface BuyerOrderLine {
  slug: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: string;
  lineAmount: string;
}

export interface BuyerReceipt {
  reference: string;
  paidAt: string;
  /** v12 phase 10 (launch pack part 6): card to card, or PAYA or SATNA to the Sheba number ('' card digits then) */
  transferKind: ReceiptTransferKind;
  transferKindTitle: string;
  cardLast4: string;
  amount: string;
  status: ReceiptStatus;
  statusTitle: string;
  rejectReason: string;
  createdAt: string;
}

export interface BuyerOrder {
  number: string;
  status: OrderStatus;
  statusTitle: string;
  createdAt: string;
  /** until when the stock is held for an unpaid order (null once a receipt waits or the order is past payment) */
  payBefore: string | null;
  recipient: { name: string; phone: string; province: string; city: string; address: string; postalCode: string };
  /** v12 phase 8c (site review 2.5): who placed the order (the ERP's customer), apart from the recipient */
  orderedBy: { name: string; phone: string; /** v12 phase 8e: the proven email of an order placed with one, else '' */ email: string };
  /** v12 phase 8c: a gift, with its card's message ('' = none); null = not a gift */
  gift: { message: string } | null;
  note: string;
  shipping: { code: string; title: string; kind: 'cost' | 'on_delivery'; amount: string };
  lines: BuyerOrderLine[];
  /** what the items cost after the sales on them (v12 phase 11b); a code comes off this */
  itemsAmount: string;
  /** v12 phase 11b: what the sales took off the items when the order was placed ('0' when none) */
  saleAmount: string;
  payableAmount: string;
  payableToman: string;
  /** where to pay; only while the order waits for payment */
  payment: OrderPaymentInfo | null;
  /** whether the buyer may send a receipt now; v12: also for a while after the order ended by itself (a late payment) */
  canSendReceipt: boolean;
  /** v12: the money of this cancelled order that arrived and goes back to the buyer; null = none (an older ERP sends none) */
  refund?: { amount: string; returned: boolean } | null;
  /**
   * v12 phase 10 (launch pack part 6): what the receipts waiting for review add up to, and what is still to be sent
   * (payable less that sum, '0' once they cover it), in whole rial; with up to three receipts confirmed by their sum
   */
  pendingAmount: string;
  remainingAmount: string;
  remainingToman: string;
  receipts: BuyerReceipt[];
  trackingCode: string;
  cancelReason: CancelReason | null;
  cancelReasonTitle: string;
  /** v11 phase 8.2b part 2: how the order is paid, and whether it was placed with a buyer group's prices */
  paymentMethod: PaymentMethod;
  paymentMethodTitle: string;
  wholesale: boolean;
  /** v11 phase 8.2c: the code the order used and its amount (taken off the lines), or null */
  discount: AppliedDiscount | null;
}

/** The answer of placing an order: the order, and its tracking key (also answered again to a repeat of the same request) */
export interface PlacedOrder {
  order: BuyerOrder;
  accessKey: string;
}

/** `POST /api/storefront/v1/orders/:number/receipts` */
export interface ReceiptRequest {
  reference: string;
  /** ISO time of the transfer as the buyer gives it */
  paidAt: string;
  /** card to card when left out; for 'sheba' the card digits are not asked and may be '' or left out */
  transferKind?: ReceiptTransferKind;
  cardLast4?: string;
  amount: string;
  /** optional: the receipt's photo or screenshot as a data URL (JPEG, PNG or WEBP, at most 3 MB; shrink it on the phone first) */
  image?: string;
}

/** The ERP orders list (`GET /api/storefront/orders`) */
export interface AdminOrderRow {
  id: number;
  number: string;
  createdAt: string;
  recipientName: string;
  phone: string;
  city: string;
  status: OrderStatus;
  payableAmount: string;
  hasPendingReceipt: boolean;
  payBefore: string | null;
  paymentMethod: PaymentMethod;
  /** v12: what is still to be done about the money of a cancelled order; null = nothing */
  followUp: FollowUpKind | null;
}

export interface AdminOrderPage {
  data: AdminOrderRow[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminReceipt extends BuyerReceipt {
  id: number;
  /** whether the buyer sent a photo (`GET /api/storefront/orders/:id/receipts/:receiptId/image`) */
  hasImage: boolean;
  reviewedBy: string;
  reviewedAt: string | null;
  treasuryTransactionId: number | null;
  /** v12: what to look at before taking a waiting receipt (empty for a reviewed one); taking it then needs a reason */
  warnings: ReceiptWarning[];
  /** v12: the reason a receipt with a warning was taken for */
  reviewNote: string;
}

/** v12: the money of a cancelled order owed back to its buyer (one per order) */
export interface AdminRefund {
  amount: string;
  status: RefundStatus;
  statusTitle: string;
  /** when the colleagues are reminded of it, while it is open */
  dueAt: string;
  note: string;
  createdBy: string;
  createdAt: string;
  closedBy: string;
  closedAt: string | null;
  /** the treasury payment it was paid back with; on an open one, a payment that was voided in the treasury since */
  treasuryNumber: string;
}

export interface AdminOrderDetail extends Omit<BuyerOrder, 'payment' | 'canSendReceipt' | 'receipts' | 'refund'> {
  id: number;
  version: number;
  customerId: number;
  documentId: number;
  documentRef: string;
  documentStatus: string;
  receipts: AdminReceipt[];
  updatedBy: string;
  /** v11 phase 8.2b part 2: the buyer account and group the order was placed with (null for a guest or retail order) */
  buyer: { accountId: number; name: string; companyName: string } | null;
  group: { id: number; title: string; creditLimit: string } | null;
  /**
   * what the screen may offer now; approveOnAccount: «تأیید سفارش به حساب»; confirm (launch pack part 6): only while the
   * waiting receipts add up to the payable amount, and then for all of them together; reject: each waiting receipt;
   * v12: latePayment: revive the ended order or send its money back; refund: pay the open refund back or close it
   */
  actions: {
    confirm: boolean; reject: boolean; cancel: boolean; approveOnAccount: boolean; fulfil: 'shipped' | 'delivered' | null;
    latePayment: boolean; refund: boolean;
  };
  refund: AdminRefund | null;
}

/** v11 phase 8.2b part 2: a signed-in buyer's orders (`GET /api/storefront/v1/account/orders`) */
export interface AccountOrderRow {
  number: string;
  createdAt: string;
  status: OrderStatus;
  statusTitle: string;
  payableAmount: string;
  payableToman: string;
  paymentMethod: PaymentMethod;
  itemCount: number;
}

export interface AccountOrderPage {
  data: AccountOrderRow[];
  total: number;
  page: number;
  limit: number;
}

/** `POST /api/storefront/v1/account/orders/claim`: a guest order joins the signed-in account with its tracking key */
export interface ClaimOrderRequest {
  number: string;
  accessKey: string;
}

/**
 * v12 phase 8d (site review 2.2): `POST /api/storefront/v1/orders/:number/access`, a guest order opened on another phone:
 * the buyer's phone and a live proof of it (`/auth/otp/verify`) answer the order's tracking key. A wrong number, a phone
 * that is not the order's buyer and a used or wrong proof all get the same 404.
 */
export type OrderAccessRequest =
  | { phone: string; phoneProof: string }
  /** v12 phase 8e: an order placed with a proven email opens with that email and a new email code */
  | { email: string; emailProof: string };

export interface OrderAccessAnswer {
  accessKey: string;
}

/**
 * v12 phase 8c: one address of a buyer account's address book (`GET /api/storefront/v1/account/addresses`), the
 * account's own only. The checkout fills its recipient from one; «حساب من» lists them.
 */
export interface BuyerAddress {
  id: number;
  recipientName: string;
  /** '' = the account's own phone */
  recipientPhone: string;
  province: string;
  city: string;
  address: string;
  postalCode: string;
  isDefault: boolean;
}

export interface BuyerAddressBook {
  /** the default first, then the newest */
  data: BuyerAddress[];
  /** how many the book holds at most (`BUYER_ADDRESSES_MAX`) */
  max: number;
}
