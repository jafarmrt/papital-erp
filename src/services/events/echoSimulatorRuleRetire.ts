import { and, eq, inArray, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { deadLetterEvents, eventActionRules } from '../../db/schema.js';
import { logActivity } from '../../lib/auditLogger.js';
import { isEchoSimulatorEnvironment, isEchoSimulatorUrl } from '../../lib/ssrfGuard.js';
import { logger } from '../../middleware/logger.js';
import { errorMessageOf } from '../../utils/index.js';
import { lockIdleDeadLetterRows } from './deadLetterRowLock.js';
import { DeadLetterQueueService, unresolvedDeadLetterCondition } from './deadLetterQueueService.js';

/**
 * Site review fix 4ج (the 2026-12-05 plan «طرح رفع هشدار نادرست صف خطا», owner's decision 2026-12-13). A webhook rule
 * whose address is this server's echo simulator (`isEchoSimulatorUrl`; seeded before v9.0.357, or on a first boot in
 * test or development) can never deliver in production: the SSRF guard refuses it, each matching event lands in «صف خطا»
 * after five tries and the monitor's Telegram alert counts it. Outside test and development the boot switches every such
 * active rule off (never deletes it, never touches its name, condition or address: the second owner-approved exception
 * to AGENTS §9.2 after `repairSeededHighValueTreasuryRule`) and dismisses the unresolved dead-letter rows of every such
 * rule, active or not, in one transaction under the rule rows' lock and the dead-letter rows' replay lock, with one audit
 * row per rule. A second run changes nothing and writes nothing. The delivery jobs stay as they are: «شکست‌خورده» is true.
 */
export const ECHO_RULE_DISMISS_NOTE = 'قانون آزمایشی شبیه‌ساز یکپارچگی در سرور اصلی غیرفعال شد؛ این رویداد گیرندهٔ واقعی نداشت.';

export interface EchoRuleRetireResult {
  /** rules switched off in this run */
  rules: number;
  /** dead-letter rows dismissed in this run */
  deadLetters: number;
}

/** the counts of this run; a failure is logged and never stops the boot, like the treasury rule repair */
export async function retireEchoSimulatorRules(env: NodeJS.ProcessEnv = process.env): Promise<EchoRuleRetireResult> {
  if (isEchoSimulatorEnvironment(env)) return { rules: 0, deadLetters: 0 };
  try {
    const result = await retire();
    if (result.rules || result.deadLetters) {
      logger.warn(`[EventActionEngine] Echo simulator rules retired on boot: ${result.rules} rule(s) switched off, ${result.deadLetters} dead letter row(s) dismissed`);
    }
    return result;
  } catch (err: unknown) {
    logger.error(`[EventActionEngine] Echo simulator rule retirement failed: ${errorMessageOf(err)}`);
    return { rules: 0, deadLetters: 0 };
  }
}

const urlOf = (config: unknown): unknown =>
  config && typeof config === 'object' && !Array.isArray(config) ? (config as Record<string, unknown>).url : undefined;

async function retire(): Promise<EchoRuleRetireResult> {
  return orm.transaction(async (tx) => {
    const webhookRules = await tx.select().from(eventActionRules).where(eq(eventActionRules.actionType, 'webhook')).for('update');
    const echoRules = webhookRules.filter(rule => isEchoSimulatorUrl(urlOf(rule.actionConfigJson)));
    if (echoRules.length === 0) return { rules: 0, deadLetters: 0 };

    const quarantined = await tx.select({ id: deadLetterEvents.id, targetId: sql<string>`${deadLetterEvents.metadata}->>'deliveryTargetId'` })
      .from(deadLetterEvents)
      .where(and(
        unresolvedDeadLetterCondition(),
        eq(deadLetterEvents.source, 'action_engine'),
        sql`${deadLetterEvents.metadata}->>'deliveryKind' = 'rule_action'`,
        inArray(sql`${deadLetterEvents.metadata}->>'deliveryTargetId'`, echoRules.map(rule => String(rule.id))),
      ))
      .orderBy(deadLetterEvents.id)
      .for('update');
    // a row being replayed by hand this moment keeps its own outcome
    const idle = await lockIdleDeadLetterRows(tx, quarantined);
    if (idle.length > 0) {
      await tx.update(deadLetterEvents)
        .set(DeadLetterQueueService.resolutionFields('dismissed', undefined, ECHO_RULE_DISMISS_NOTE))
        .where(inArray(deadLetterEvents.id, idle.map(row => row.id)));
    }

    let switchedOff = 0;
    const nowIso = new Date().toISOString();
    for (const rule of echoRules) {
      const active = rule.isActive === 1;
      const dismissed = idle.filter(row => row.targetId === String(rule.id)).map(row => row.id);
      if (!active && dismissed.length === 0) continue;
      if (active) {
        await tx.update(eventActionRules).set({ isActive: 0, updatedAt: nowIso }).where(eq(eventActionRules.id, rule.id));
        switchedOff += 1;
      }
      await logActivity({
        tx,
        action: 'UPDATE',
        entity: `قانون واکنش خودکار #${rule.id}`,
        entityId: rule.id,
        description: active
          ? `قانون آزمایشی شبیه‌ساز «${rule.name}» در سرور اصلی غیرفعال شد، چون نشانی‌اش فقط در محیط آزمون پاسخ می‌دهد`
          : `ردیف‌های صف خطای قانون آزمایشی شبیه‌ساز «${rule.name}» کنار گذاشته شد، چون نشانی‌اش فقط در محیط آزمون پاسخ می‌دهد`,
        details: {
          url: urlOf(rule.actionConfigJson),
          before: { isActive: rule.isActive },
          after: { isActive: 0 },
          dismissedDeadLetterIds: dismissed,
        },
      });
    }
    return { rules: switchedOff, deadLetters: idle.length };
  });
}
