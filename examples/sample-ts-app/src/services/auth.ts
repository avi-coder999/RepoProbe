import { getBillingTier } from '@/services/billing.js';

export interface Session {
  token: string;
  tier: string;
}

export function getActiveSession(userId: string): Session {
  return {
    token: `tok_${userId}`,
    tier: getBillingTier(userId),
  };
}
