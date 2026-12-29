import { createInvoice } from '@/services/billing.js';
import { formatCurrency } from '@/utils/index.js';
import type { User } from '@/models/user.js';

/** Handle a checkout request for a given user and line items. */
export function runCheckout(user: User, amounts: number[]): string {
  const invoice = createInvoice(user, amounts);
  return `${invoice.id}: ${formatCurrency(invoice.total)}`;
}
