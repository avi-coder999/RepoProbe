import axios from 'axios';
import { getActiveSession } from '@/services/auth.js';
import { applyTax, sumAmounts } from '@/utils/index.js';
import type { User } from '@/models/user.js';

export interface Invoice {
  id: string;
  userId: string;
  total: number;
}

export function createInvoice(user: User, amounts: number[]): Invoice {
  const session = getActiveSession(user.id);
  const subtotal = sumAmounts(amounts);
  return {
    id: `inv_${session.token}`,
    userId: user.id,
    total: applyTax(subtotal, 0.08),
  };
}

export function getBillingTier(userId: string): string {
  return userId.startsWith('ent_') ? 'enterprise' : 'standard';
}

export async function syncExternalLedger(invoice: Invoice): Promise<void> {
  await axios.post('https://billing.example.invalid/ledger', invoice);
}
