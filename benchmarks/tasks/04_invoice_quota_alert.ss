// Task 4: Scheduled invoice / quota alert job with retry & thresholds (Safescript)
// Fetches per-tenant usage from billing.example.com with bounded 2-attempt retry,
// classifies quota/overdue alerts, and estimates overage charges.

fetchUsageWithRetry = (tenantId: string, billingKey: string) => {
  first = httpRequest({
    host: "billing.example.com",
    method: "GET",
    path: `/v1/usage?tenant=${tenantId}`,
    headers: { Authorization: `Bearer ${billingKey}` },
  })
  if (first.ok && first.status < 500) {
    return { res: first, attempts: 1 }
  }
  second = httpRequest({
    host: "billing.example.com",
    method: "GET",
    path: `/v1/usage?tenant=${tenantId}`,
    headers: { Authorization: `Bearer ${billingKey}` },
  })
  return { res: second, attempts: 2 }
}

severityOrder = (level: string): number => {
  if (level == "critical") { return 3 }
  if (level == "warning") { return 2 }
  if (level == "error") { return 1 }
  return 0
}

evaluateTenant = (
  tenantId: string,
  billingKey: string,
  warningPct: number,
  criticalPct: number,
) => {
  fetched = fetchUsageWithRetry(tenantId, billingKey)
  res = fetched.res
  if (!res.ok || res.status != 200) {
    return {
      tenantId,
      level: "error",
      usagePct: 0,
      overageUnits: 0,
      estimatedOverageCents: 0,
      overdueInvoices: 0,
      attempts: fetched.attempts,
    }
  }

  parsed = tryJsonParse(res.body)
  if (!parsed.ok) {
    return {
      tenantId,
      level: "error",
      usagePct: 0,
      overageUnits: 0,
      estimatedOverageCents: 0,
      overdueInvoices: 0,
      attempts: fetched.attempts,
    }
  }

  data = parsed.value
  used = data?.used ?? 0
  limit = data?.limit ?? 0
  unitPriceCents = data?.overageUnitCents ?? 0
  overdueInvoices = data?.overdueInvoices ?? 0
  usagePct = limit > 0 ? Math.round((used * 10000) / limit) / 100 : 0
  overageUnits = Math.max(0, used - limit)
  estimatedOverageCents = overageUnits * unitPriceCents

  level = (usagePct >= criticalPct || overdueInvoices > 0)
    ? "critical"
    : usagePct >= warningPct
    ? "warning"
    : "ok"

  return {
    tenantId,
    level,
    usagePct,
    overageUnits,
    estimatedOverageCents,
    overdueInvoices,
    attempts: fetched.attempts,
  }
}

runQuotaAlertJob = (
  tenantIds: string[],
  billingKey: string,
  warningPct: number,
  criticalPct: number,
) => {
  results = map(
    (id: string) => evaluateTenant(id, billingKey, warningPct, criticalPct),
    tenantIds,
  )
  alerts = sortBy(
    (r) => [-severityOrder(r.level), -r.usagePct, r.tenantId],
    filter((r) => r.level != "ok", results),
  )

  return {
    totalChecked: results.length,
    criticalCount: filter((r) => r.level == "critical", results).length,
    warningCount: filter((r) => r.level == "warning", results).length,
    errorCount: filter((r) => r.level == "error", results).length,
    alerts,
  }
}
