import type { EnteredUnitInput } from '../units/secondUnit.js';

/**
 * v12 (request 10): the contract of a transfer between warehouses («حواله انتقال»), one document with one or more goods.
 * Shared by the window, the server and the Excel import.
 */

/** The most goods one transfer written in the window takes; the window reads their stock by id in one request (`PICK_LIST_IDS_MAX`) */
export const TRANSFER_MAX_LINES = 200;

export interface TransferLineInput extends EnteredUnitInput {
  itemId: number;
  quantity: number | string;
}

export interface TransferInput {
  fromLocation: string;
  toLocation: string;
  lines: TransferLineInput[];
  date?: string;
  refNumber?: string;
  notes?: string;
}

export interface RecordedTransfer {
  success: true;
  /** `documents.id` of the transfer */
  transferDocId: number;
  refNumber: string;
  fromLocation: string;
  toLocation: string;
  /** what moved, in the main unit of each item */
  lines: Array<{ itemId: number; quantity: number }>;
}

/** An item a warehouse holds, as «همهٔ مانده» puts it on a transfer */
export interface WarehouseGoods {
  id: number;
  name: string;
  code: string;
  unit: string;
  secondUnit: string | null;
  secondUnitRatio: number | null;
  /** what the warehouse holds */
  stock: number;
  /** what the open sales proformas that take from this warehouse hold of it */
  reserved: number;
  /** stock less the reservations: what a transfer may take */
  movable: number;
}

export interface WarehouseGoodsAnswer {
  data: WarehouseGoods[];
  /** how many goods the warehouse holds; more than `data` when it holds more than one transfer takes */
  total: number;
}

export const warehouseGoodsUrl = (warehouse: string): string => `/inventory/transfer/goods?warehouse=${encodeURIComponent(warehouse)}`;
