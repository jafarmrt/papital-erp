import { useCallback, useState } from 'react';
import { leadPartyQuestionOf, type LeadPartyDecision, type LeadPartyDifference, type LeadPartyQuestion } from '../../lib/customers/leadParty';

export interface OpenLeadPartyQuestion {
  question: LeadPartyQuestion;
  /** how a file already linked to a party differs from it; empty when the file is not linked yet */
  differences: LeadPartyDifference[];
  onAnswer: (decision: LeadPartyDecision | null) => void;
}

/**
 * Full review fixes, package 8: «is this the same customer or a new one?» A save of a sales file the server answers with
 * the question (409) waits for the seller and is sent again with their answer.
 */
export function useLeadPartyQuestion() {
  const [partyQuestion, setPartyQuestion] = useState<OpenLeadPartyQuestion | null>(null);

  const askParty = useCallback((question: LeadPartyQuestion, differences: LeadPartyDifference[] = []) => new Promise<LeadPartyDecision | null>((resolve) => {
    setPartyQuestion({ question, differences, onAnswer: (decision) => { setPartyQuestion(null); resolve(decision); } });
  }), []);

  /** the answer of `send`, or null when the seller closed the question without answering */
  const sendWithPartyAnswer = useCallback(async <T>(send: (decision?: LeadPartyDecision) => Promise<T>, answer?: LeadPartyDecision): Promise<T | null> => {
    let decision = answer;
    for (;;) {
      try {
        return await send(decision);
      } catch (err) {
        const question = leadPartyQuestionOf(err);
        if (!question) throw err;
        const next = await askParty(question);
        if (!next) return null;
        decision = next;
      }
    }
  }, [askParty]);

  return { partyQuestion, askParty, sendWithPartyAnswer };
}
