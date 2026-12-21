// Task 1: Stripe subscription revenue widget (TypeScript)
// Fetches subscriptions from api.stripe.com, filters active/trialing plans,
// and computes MRR, ARR, status counts, and per-plan revenue breakdown.

export type SubscriptionItem = {
  readonly price?: {
    readonly unit_amount?: number;
    readonly recurring?: { readonly interval?: string };
  };
};

export type Subscription = {
  readonly id: string;
  readonly status: string;
  readonly plan?: string;
  readonly items?: readonly SubscriptionItem[];
};

export type RevenueWidgetResult =
  | { readonly ok: false; readonly status: number; readonly error: string }
  | {
    readonly ok: true;
    readonly mrrCents: number;
    readonly arrCents: number;
    readonly activeCount: number;
    readonly trialingCount: number;
    readonly canceledCount: number;
    readonly byPlan: Readonly<Record<string, number>>;
  };

const monthlyCents = (sub: Subscription): number =>
  (sub.items ?? []).reduce((sum, item) => {
    const amount = item.price?.unit_amount ?? 0;
    const interval = item.price?.recurring?.interval ?? "month";
    return sum + (interval === "year" ? Math.round(amount / 12) : amount);
  }, 0);

export const subscriptionRevenueWidget = async (
  apiKey: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<RevenueWidgetResult> => {
  const res = await fetchFn(
    "https://api.stripe.com/v1/subscriptions?status=all&limit=100",
    {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(60_000),
    },
  ).catch((err: unknown) => ({
    ok: false as const,
    status: 0,
    error: err instanceof Error ? err.message : String(err),
    text: () => Promise.resolve(""),
  }));

  if (!res.ok || res.status !== 200) {
    const error = "error" in res ? res.error : "stripe_error";
    return { ok: false, status: res.status, error: error || "stripe_error" };
  }

  const rawBody = await res.text();
  const parsed = (() => {
    try {
      return {
        ok: true as const,
        value: JSON.parse(rawBody) as { data?: Subscription[] },
      };
    } catch {
      return { ok: false as const, value: null };
    }
  })();

  if (!parsed.ok || parsed.value === null) {
    return { ok: false, status: res.status, error: "invalid_json" };
  }

  const subs = parsed.value.data ?? [];
  const active = subs.filter((s) => s.status === "active");
  const trialing = subs.filter((s) => s.status === "trialing");
  const canceled = subs.filter((s) => s.status === "canceled");
  const paying = [...active, ...trialing];

  const mrrCents = paying.reduce((sum, s) => sum + monthlyCents(s), 0);
  const byPlan = paying.reduce<Record<string, number>>((acc, s) => {
    const key = s.plan ?? "unknown";
    return { ...acc, [key]: (acc[key] ?? 0) + monthlyCents(s) };
  }, {});

  return {
    ok: true,
    mrrCents,
    arrCents: mrrCents * 12,
    activeCount: active.length,
    trialingCount: trialing.length,
    canceledCount: canceled.length,
    byPlan,
  };
};
