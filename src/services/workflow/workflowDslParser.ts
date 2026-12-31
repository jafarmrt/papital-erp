import { orm, DbExecutor } from '../../db/drizzle';
import { 
  documents, 
  productionProjects, 
  pendingMaterials, 
  items, 
  customers, 
  crmLeads, 
  journalVouchers,
  purchaseRequisitions,
  bankAccounts
} from '../../db/schema';
import { eq } from 'drizzle-orm';
import { workflowDocumentAmount } from './workflowDocumentAmount.js';
import { RuleEngineService, RuleExpression, EvaluationTraceResult, EvaluationTraceItem } from '../ruleEngine.service.js';

export interface WorkflowConditionRule {
  field: string;
  operator: string;
  value: unknown;
}

export interface WorkflowRuleGroup {
  matchType?: 'AND' | 'OR';
  logic?: 'AND' | 'OR' | 'NOT';
  rules?: (WorkflowConditionRule | WorkflowRuleGroup)[];
  conditions?: (WorkflowConditionRule | WorkflowRuleGroup)[];
}

export interface RuleEvaluationResult {
  rule: WorkflowConditionRule;
  passed: boolean;
  actualValue: unknown;
}

export class WorkflowRuleEngine {
  /**
   * Validate syntax of condition rules array or group using central RuleEngineService
   */
  static validateRuleSyntax(ruleGroup: RuleExpression): { valid: boolean; error?: string } {
    return RuleEngineService.validateExpression(ruleGroup);
  }

  /**
   * Evaluate conditions and return detailed breakdown for each rule
   */
  static evaluateRuleBreakdown(rulesInput: RuleExpression, context: Record<string, unknown>): {
    passed: boolean;
    matchType: 'AND' | 'OR';
    breakdown: RuleEvaluationResult[];
    trace?: EvaluationTraceResult;
  } {
    const trace = RuleEngineService.evaluateWithTrace(rulesInput, context);

    let matchType: 'AND' | 'OR' = 'AND';
    if (rulesInput && !Array.isArray(rulesInput) && typeof rulesInput === 'object') {
      const groupInput = rulesInput as WorkflowRuleGroup;
      const m = (groupInput.matchType || groupInput.logic || 'AND').toString().toUpperCase();
      matchType = m === 'OR' ? 'OR' : 'AND';
    }

    const breakdown: RuleEvaluationResult[] = [];
    
    // Extract flat breakdown items from trace
    if (trace.traceTree) {
      const extractRules = (node: EvaluationTraceItem | undefined) => {
        if (!node) return;
        if (node.type === 'rule') {
          breakdown.push({
            rule: {
              field: node.field || '',
              operator: node.operator || 'eq',
              value: node.expectedValue
            },
            passed: node.passed,
            actualValue: node.actualValue
          });
        }
        if (node.children && Array.isArray(node.children)) {
          node.children.forEach(extractRules);
        }
      };
      extractRules(trace.traceTree);
    }

    return {
      passed: trace.passed,
      matchType,
      breakdown,
      trace
    };
  }

  /**
   * Evaluate JSON condition rules against entity context data
   */
  static evaluateConditions(rulesInput: RuleExpression, context: Record<string, unknown>): boolean {
    return RuleEngineService.evaluate(rulesInput, context);
  }
}

/**
 * Fetch context data for an entity to evaluate JSON conditions
 *
 * OBS-R2-67: a database error reaches the caller. It was logged and an empty context returned, so a transition's rules
 * were evaluated on nothing and the step either opened or closed on missing data; inside a transaction the aborted
 * statement also failed every later one with an unrelated message. A bank account and a purchase requisition carry the
 * fields their records hold (amount, currency, status …), so a rule on them compares real values.
 */
export async function getEntityContext(entityType: string, entityId: string, txExecutor: DbExecutor = orm): Promise<Record<string, unknown>> {
  const context: Record<string, unknown> = { entityType, entityId };
  const numericId = Number(entityId) || 0;
  if (entityType === 'document' || entityType === 'doc' || entityType === 'invoice' || entityType === 'proforma') {
    let doc: typeof documents.$inferSelect | undefined = undefined;
    if (numericId > 0) {
      [doc] = await txExecutor.select().from(documents).where(eq(documents.id, numericId));
    }
    if (!doc) {
      [doc] = await txExecutor.select().from(documents).where(eq(documents.refNumber, String(entityId)));
    }
    if (doc) {
      // v8.0.123 (TD-404): مبلغ قابل پرداخت ریالی (با مالیات، هزینه خدمات و تسعیر)؛ سند ارزی بی نرخ NaN
      const docAmount = await workflowDocumentAmount(txExecutor, doc);
      context.amount = docAmount.amountIrr;
      context.finalAmount = docAmount.amountIrr;
      context.totalAmount = docAmount.amountIrr;
      context.amountInCurrency = docAmount.amountInCurrency;
      context.exchangeRate = docAmount.exchangeRate;
      context.itemCount = docAmount.lineCount;
      context.docType = doc.type;
      context.type = doc.type;
      context.status = doc.status;
      context.buyerName = doc.buyerName || '';
      context.buyer_name = doc.buyerName || '';
      context.buyerCity = doc.buyerCity || '';
      context.buyer_city = doc.buyerCity || '';
      context.currency = doc.currency || 'IRR';
      context.refNumber = doc.refNumber || '';
      context.ref_number = doc.refNumber || '';
      context.createdById = (doc as any).createdById;
      context.notes = doc.notes || '';
    }
  } else if (entityType === 'project') {
    const [proj] = await txExecutor.select().from(productionProjects).where(eq(productionProjects.id, numericId));
    if (proj) {
      context.priority = proj.priority || 'medium';
      context.quantity = Number(proj.quantity) || 1;
      context.status = proj.status;
      context.title = proj.title;
      context.projectCode = proj.projectCode || '';
    }
  } else if (entityType === 'pending_material') {
    const [mat] = await txExecutor.select().from(pendingMaterials).where(eq(pendingMaterials.id, numericId));
    if (mat) {
      context.weight = Number(mat.weight) || 0;
      context.unit = mat.unit;
      context.category = mat.category || '';
      context.status = mat.status;
      context.title = mat.name || '';
    }
  } else if (entityType === 'item') {
    const [item] = await txExecutor.select().from(items).where(eq(items.id, numericId));
    if (item) {
      const itemRecord = item as unknown as Record<string, unknown>;
      context.code = item.code;
      context.name = item.name;
      context.category = item.category;
      context.currentStock = Number(item.currentStock) || 0;
      context.purchasePrice = Number(itemRecord.purchasePrice) || Number(item.weightedAverageCost) || 0;
      context.salesPrice = Number(itemRecord.salesPrice) || 0;
    }
  } else if (entityType === 'customer') {
    const [cust] = await txExecutor.select().from(customers).where(eq(customers.id, numericId));
    if (cust) {
      const custRecord = cust as unknown as Record<string, unknown>;
      context.code = String(custRecord.code || cust.id);
      context.name = cust.name;
      context.type = cust.partyType;
      context.balance = Number(custRecord.balance) || 0;
    }
  } else if (entityType === 'crm_lead') {
    const [lead] = await txExecutor.select().from(crmLeads).where(eq(crmLeads.id, numericId));
    if (lead) {
      context.title = lead.title;
      context.status = lead.status;
      context.value = Number(lead.estimatedValue) || 0;
      context.estimatedValue = Number(lead.estimatedValue) || 0;
      context.source = lead.source || '';
    }
  } else if (entityType === 'purchase_requisition') {
    // v10.0.149 (TD-1178): the inbox card shows the requisition's own code and priority, never its row id
    const [req] = await txExecutor.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.id, numericId));
    if (req) {
      const lines = Array.isArray(req.items) ? req.items : [];
      context.code = req.code;
      context.title = req.title;
      context.priority = req.priority;
      context.status = req.status;
      context.amount = Number(req.totalEstimatedAmount) || 0;
      context.totalAmount = Number(req.totalEstimatedAmount) || 0;
      context.totalEstimatedAmount = Number(req.totalEstimatedAmount) || 0;
      context.itemCount = lines.length;
      context.projectCode = req.projectCode || '';
      context.requiredDate = req.requiredDate || '';
      context.requestedById = req.requestedById;
    }
  } else if (entityType === 'bank_account') {
    // OBS-R2-67: the bank account approval compares its opening balance, type and currency
    const [bank] = await txExecutor.select().from(bankAccounts).where(eq(bankAccounts.id, numericId));
    if (bank) {
      context.code = bank.code;
      context.title = bank.title;
      context.type = bank.type;
      context.bankName = bank.bankName || '';
      context.currency = bank.currency || 'IRR';
      context.amount = Number(bank.initialBalance) || 0;
      context.initialBalance = Number(bank.initialBalance) || 0;
      context.currentBalance = Number(bank.currentBalance) || 0;
      context.isActive = Number(bank.isActive ?? 1);
    }
  } else if (entityType === 'journal_voucher') {
    const [jv] = await txExecutor.select().from(journalVouchers).where(eq(journalVouchers.id, numericId));
    if (jv) {
      context.voucherNumber = jv.voucherNumber;
      context.status = jv.status;
      context.currency = jv.currency || 'IRR';
      context.totalDebit = Number(jv.totalDebit) || 0;
      context.totalCredit = Number(jv.totalCredit) || 0;
      context.amount = Number(jv.totalDebit) || 0;
    }
  }
  return context;
}
