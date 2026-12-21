// Task 1: Stripe subscription revenue widget (Safescript)
// Fetches subscriptions from api.stripe.com, filters active/trialing plans,
// and computes MRR, ARR, status counts, and per-plan revenue breakdown.

type SubscriptionItem = {
  price: {
    unit_amount: number,
    recurring: { interval: string }
  }
}

type Subscription = {
  id: string,
  status: string,
  plan: string,
  items: SubscriptionItem[]
}

monthlyCents = (sub: Subscription): number => {
  return reduce(
    (sum: number, item: SubscriptionItem) => {
      amount = item.price?.unit_amount ?? 0
      interval = item.price?.recurring?.interval ?? "month"
      return sum + (interval == "year" ? Math.round(amount / 12) : amount)
    },
    0,
    sub.items ?? [],
  )
}

subscriptionRevenueWidget = (apiKey: string) => {
  res = httpRequest({
    host: "api.stripe.com",
    method: "GET",
    path: "/v1/subscriptions?status=all&limit=100",
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  if (!res.ok || res.status != 200) {
    return { ok: false, status: res.status, error: res.error || "stripe_error" }
  }

  parsed = tryJsonParse(res.body)
  if (!parsed.ok) {
    return { ok: false, status: res.status, error: "invalid_json" }
  }

  subs = parsed.value?.data ?? []
  active = filter((s: Subscription) => s.status == "active", subs)
  trialing = filter((s: Subscription) => s.status == "trialing", subs)
  canceled = filter((s: Subscription) => s.status == "canceled", subs)
  paying = [...active, ...trialing]

  mrrCents = reduce((sum: number, s: Subscription) => sum + monthlyCents(s), 0, paying)
  byPlan = reduce(
    (acc, s: Subscription) => {
      key = s.plan ?? "unknown"
      prev = acc[key] ?? 0
      return { ...acc, [key]: prev + monthlyCents(s) }
    },
    {},
    paying,
  )

  return {
    ok: true,
    mrrCents,
    arrCents: mrrCents * 12,
    activeCount: active.length,
    trialingCount: trialing.length,
    canceledCount: canceled.length,
    byPlan,
  }
}
