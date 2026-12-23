interface StockDocumentFields {
  docItems: readonly unknown[];
  attachments: readonly unknown[];
  notes: string;
  buyerName: string;
  receiverPersonnelId: number | null;
  selectedProjectId: string;
  selectedItem: string;
  returnInvoiceRef: string;
  dueDate: string;
  returnVatPercent: number | '';
  currency: string;
}

/**
 * Whether the receipt or issue form holds anything the user would have to enter again (full review fixes, package 9): not
 * its day, number or warehouse, which it fills in by itself. A saved document leaves the form empty.
 */
export function hasStockDocumentWork(form: StockDocumentFields): boolean {
  return form.docItems.length > 0 || form.attachments.length > 0 || form.receiverPersonnelId !== null || form.currency !== 'IRR' || form.returnVatPercent !== ''
    || [form.notes, form.buyerName, form.selectedProjectId, form.selectedItem, form.returnInvoiceRef, form.dueDate].some(text => text.trim() !== '');
}
