/**
 * v12: whose follow-ups a number, a list or a text is about. «mine» is the reader's own; «all» is everyone's and only a holder
 * of `crm.manage` gets it (the server answers others with their own). A link to the follow-up list of the sales page names both
 * the scope and whether only those due today or before are meant, so the number beside a link and its list hold the same rows.
 */
export type FollowupScope = 'mine' | 'all';

export interface FollowupListStart {
  dueOnly: boolean;
  scope: FollowupScope;
}

export function followupListAddress({ dueOnly, scope }: FollowupListStart): string {
  return `/crm?tab=followups${dueOnly ? '&due=due' : ''}${scope === 'all' ? '&scope=all' : ''}`;
}

/** Null when the address does not name the follow-up list */
export function followupListFromAddress(search: string): FollowupListStart | null {
  const params = new URLSearchParams(search);
  if (params.get('tab') !== 'followups') return null;
  return { dueOnly: params.get('due') === 'due', scope: params.get('scope') === 'all' ? 'all' : 'mine' };
}
