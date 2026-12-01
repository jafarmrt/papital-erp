// v12 phase 7 (site review 1.4): the per-visitor search limit of the site app, on its own (the page-level check is in
// account.test.ts, which runs with STOREFRONT_TRUST_PROXY=1)
import { beforeEach, describe, expect, it } from 'vitest';
import { SEARCHES_PER_MINUTE, allowSearch, resetVisitorLimits, searchRetryAfter } from '../app/lib/visitorLimit.server';

describe('allowSearch', () => {
  beforeEach(() => resetVisitorLimits());

  it('lets one visitor search SEARCHES_PER_MINUTE times a minute, then refuses until the minute is over', () => {
    const t = 1_000_000;
    for (let i = 0; i < SEARCHES_PER_MINUTE; i++) expect(allowSearch('203.0.113.7', t + i)).toBe(true);
    expect(allowSearch('203.0.113.7', t + 100)).toBe(false);
    expect(searchRetryAfter('203.0.113.7', t + 30_000)).toBe(30);
    expect(allowSearch('203.0.113.7', t + 60_000)).toBe(true);
  });

  it('counts each visitor apart, and never limits a visitor without an address (one shared counter would block everyone)', () => {
    for (let i = 0; i <= SEARCHES_PER_MINUTE; i++) allowSearch('203.0.113.8', 5_000);
    expect(allowSearch('203.0.113.8', 5_000)).toBe(false);
    expect(allowSearch('198.51.100.1', 5_000)).toBe(true);
    for (let i = 0; i < SEARCHES_PER_MINUTE * 3; i++) expect(allowSearch('', 5_000)).toBe(true);
  });

  it('counts an IPv6 visitor by its /64, so one line\'s many addresses share one count (v12 phase 12a)', () => {
    // red before: each address of the line was a visitor of its own, so one host could send every filtered read to the ERP
    for (let i = 0; i < SEARCHES_PER_MINUTE; i++) expect(allowSearch(`2001:db8:1:2::${(i + 1).toString(16)}`, 7_000)).toBe(true);
    expect(allowSearch('2001:db8:1:2:abcd::99', 7_000)).toBe(false);
    expect(searchRetryAfter('2001:db8:1:2::ffff', 7_000)).toBe(60);
    expect(allowSearch('2001:db8:1:3::1', 7_000)).toBe(true);
  });
});
