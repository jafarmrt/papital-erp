import type { Account, AccountType } from '../../types';

/** A posting account the server offers, as the account search of the forms takes it */
export const postingAccountOption = (o: { id: number; code: string; name: string; accountType: string }): Account =>
  ({ id: o.id, code: o.code, name: o.name, level: 'subsidiary', accountType: o.accountType as AccountType, nature: 'both' });

/** v12 request 20: whether a project may be named beside this account; a fixed asset carries none, as the server says */
export const takesProject = (account: { accountType: string } | undefined): boolean => account?.accountType !== 'asset';
