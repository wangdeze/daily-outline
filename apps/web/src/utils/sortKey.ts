import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import type { BlockRecord } from '../types';

/**
 * Strict ASCII code-point comparison required by fractional-indexing.
 * Never use localeCompare for sortKey!
 */
export function compareSortKeys(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Deterministic sibling ordering: sortKey ascending, tie-broken by ULID id.
 */
export function compareRecords(a: BlockRecord, b: BlockRecord): number {
  const cmp = compareSortKeys(a.sortKey, b.sortKey);
  if (cmp !== 0) return cmp;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/**
 * Safe wrapper around generateKeyBetween.
 * Returns null if a >= b (collision caused by offline concurrent insert at same spot),
 * signaling the caller to rebalance that sibling group.
 */
export function tryKeyBetween(a: string | null, b: string | null): string | null {
  if (a !== null && b !== null && compareSortKeys(a, b) >= 0) {
    return null;
  }
  try {
    return generateKeyBetween(a, b);
  } catch {
    return null;
  }
}

export function tryNKeysBetween(
  a: string | null,
  b: string | null,
  count: number
): string[] | null {
  if (count <= 0) return [];
  if (a !== null && b !== null && compareSortKeys(a, b) >= 0) {
    return null;
  }
  try {
    return generateNKeysBetween(a, b, count);
  } catch {
    return null;
  }
}

export function generateFreshKeys(count: number): string[] {
  if (count <= 0) return [];
  return generateNKeysBetween(null, null, count);
}
