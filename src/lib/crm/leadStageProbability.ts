import { normalizeLeadStage, type CrmLeadStage } from './leadFields.js';

/**
 * v12 evaluation: the chance of a sales file comes from its stage. Before, every file began at 50 percent and kept it, a won
 * and a lost one too, unless someone typed another number. A number the seller typed stays while the file is open.
 */
export const STAGE_PROBABILITY: Record<CrmLeadStage, number> = { lead: 10, qualified: 30, proposal: 60, won: 100, lost: 0 };

/** What every file was given before, whatever its stage: no number of the seller's own */
const FIXED_BEFORE = 50;

export function probabilityOfStage(stage: string | null | undefined): number {
  return STAGE_PROBABILITY[normalizeLeadStage(stage) as CrmLeadStage] ?? STAGE_PROBABILITY.lead;
}

const isClosedStage = (stage: string | null | undefined) => stage === 'won' || stage === 'lost';

/** The chance as shown: a closed file is certain, older closed files too, whose stored number still says 50 */
export function leadProbability(lead: { stage?: string | null; probability?: number | null }): number {
  return isClosedStage(lead.stage) ? probabilityOfStage(lead.stage) : lead.probability ?? probabilityOfStage(lead.stage);
}

/** The chance after a move to `to`: the stage's own, unless the seller typed one and the file is still open */
export function probabilityAfterMove(from: string | null | undefined, to: string, current: number | null | undefined): number {
  const untouched = current === null || current === undefined || current === FIXED_BEFORE || current === probabilityOfStage(from);
  return isClosedStage(to) || isClosedStage(from) || untouched ? probabilityOfStage(to) : current;
}
