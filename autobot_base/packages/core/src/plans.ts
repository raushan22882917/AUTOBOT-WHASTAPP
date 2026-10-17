export const PLANS = ["free", "standard", "pro", "enterprise"] as const;
export type Plan = (typeof PLANS)[number];

export interface PlanLimits {
  agents: number; sources: number; chars: number; crawlPages: number; seats: number;
  /** Credits per calendar month (1 credit ≈ 1 standard-tier message). */
  credits: number; apiAccess: boolean;
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: { agents: 2, sources: 10, chars: 500_000, crawlPages: 25, seats: 2, credits: 100, apiAccess: true },
  standard: { agents: 5, sources: 50, chars: 5_000_000, crawlPages: 200, seats: 5, credits: 2_000, apiAccess: true },
  pro: { agents: 25, sources: 250, chars: 25_000_000, crawlPages: 1_000, seats: 25, credits: 20_000, apiAccess: true },
  enterprise: { agents: 1_000, sources: 5_000, chars: 500_000_000, crawlPages: 10_000, seats: 1_000, credits: 1_000_000, apiAccess: true },
};

/** A workspace may serve agents publicly only on a paid, non-cancelled plan (or an explicitly complimentary workspace). */
export function canPublishPublicly(w: { plan: string; planStatus: string; slug: string }, complimentarySlugs: readonly string[] = []): boolean {
  if (complimentarySlugs.includes(w.slug)) return true;
  return w.plan !== "free" && w.planStatus !== "canceled";
}
