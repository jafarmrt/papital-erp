import { useCallback, useRef, useState } from 'react';
import { leadPartyQuestionOf, type LeadPartyDecision, type LeadPartyDifference, type LeadPartyQuestion } from '../../lib/customers/leadParty';

export interface OpenLeadPartyQuestion {
  /** the window's `key`: nothing chosen for one question carries over to the next */
  id: number;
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

  const lastId = useRef(0);
  const openQuestion = useRef<((decision: LeadPartyDecision | null) => void) | null>(null);

  const askParty = useCallback((question: LeadPartyQuestion, differences: LeadPartyDifference[] = []) => new Promise<LeadPartyDecision | null>((resolve) => {
    // a question that another one takes the place of ends as closed, so its save does not wait forever
    openQuestion.current?.(null);
    openQuestion.current = resolve;
    setPartyQuestion({ id: ++lastId.current, question, differences, onAnswer: (decision) => { openQuestion.current = null; setPartyQuestion(null); resolve(decision); } });
  }), []);

  /** the answer of `send`, or null when the seller closed the question without answering */
  const sendWithPartyAnswer = useCallback(async <T>(send: (decision?: LeadPartyDecision) => Promise<T>, answer?: LeadPartyDecision): Promise<T | null> => {
    let decision = answer;
    // every party the seller has said it is not, over all the questions of this save
    const seen = new Set(answer?.choice === 'separate' ? answer.seenPartyIds : []);
    for (;;) {
      try {
        return await send(decision);
      } catch (err) {
        const question = leadPartyQuestionOf(err);
        if (!question) throw err;
        const next = await askParty(question);
        if (!next) return null;
        if (next.choice === 'separate') next.seenPartyIds.forEach(id => seen.add(id));
        decision = next.choice === 'separate' ? { choice: 'separate', seenPartyIds: [...seen] } : next;
      }
    }
  }, [askParty]);

  return { partyQuestion, askParty, sendWithPartyAnswer };
}
