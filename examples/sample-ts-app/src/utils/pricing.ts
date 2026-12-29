import moment from 'moment';
import _ from 'lodash';

export function sumAmounts(amounts: number[]): number {
  return _.sum(amounts);
}

export function applyTax(subtotal: number, rate: number): number {
  return Number((subtotal * (1 + rate)).toFixed(2));
}

export function formatCurrency(amount: number): string {
  const stamp = moment().format('YYYY-MM-DD');
  return `$${amount.toFixed(2)} (${stamp})`;
}

/** Intentionally unused export for RepoProbe demonstration. */
export function calculateLegacyDiscount(amount: number): number {
  return amount * 0.15;
}
