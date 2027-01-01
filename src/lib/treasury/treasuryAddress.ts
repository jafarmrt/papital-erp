/** v12: a link into the treasury page brings its search or its account; `treasuryFiltersFromAddress` reads it back */
export interface TreasuryAddressFilters {
  search: string;
  /** a treasury account's id, or `all` */
  account: string;
}

export function treasuryAddress({ search, accountId }: { search?: string; accountId?: number }): string {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (accountId) params.set('account', String(accountId));
  const query = params.toString();
  return query ? `/accounting/treasury?${query}` : '/accounting/treasury';
}

export function treasuryFiltersFromAddress(params: URLSearchParams): TreasuryAddressFilters {
  const account = params.get('account') ?? '';
  return { search: params.get('search') ?? '', account: /^[1-9]\d{0,9}$/.test(account) ? account : 'all' };
}
