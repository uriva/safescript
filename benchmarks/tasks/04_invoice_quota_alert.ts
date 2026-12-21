// Task 4: Scheduled invoice / quota alert job with retry & thresholds (TypeScript)
// Fetches per-tenant usage from billing.example.com with bounded 2-attempt retry,
// classifies quota/overdue alerts, and estimates overage charges.

export type TenantAlert = {
  readonly tenantId: string;
  readonly level: "ok" | "warning" | "critical" | "error";
  readonly usagePct: number;
  readonly overageUnits: number;
  readonly estimatedOverageCents: number;
  readonly overdueInvoices: number;
  readonly attempts: number;
};

export type QuotaAlertJobResult = {
  readonly totalChecked: number;
  readonly criticalCount: number;
  readonly warningCount: number;
  readonly errorCount: number;
  readonly alerts: readonly TenantAlert[];
};

const fetchUsageAttempt = async (
  tenantId: string,
  billingKey: string,
  fetchFn: typeof fetch,
): Promise<
  { readonly ok: boolean; readonly status: number; readonly body: string }
> => {
  try {
    const res = await fetchFn(
      `https://billing.example.com/v1/usage?tenant=${tenantId}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${billingKey}` },
        signal: AbortSignal.timeout(60_000),
      },
    );
    return { ok: res.ok, status: res.status, body: await res.text() };
  } catch {
    return { ok: false, status: 0, body: "" };
  }
};

const fetchUsageWithRetry = async (
  tenantId: string,
  billingKey: string,
  fetchFn: typeof fetch,
) => {
  const first = await fetchUsageAttempt(tenantId, billingKey, fetchFn);
  if (first.ok && first.status < 500) {
    return { res: first, attempts: 1 };
  }
  const second = await fetchUsageAttempt(tenantId, billingKey, fetchFn);
  return { res: second, attempts: 2 };
};

const severityOrder = (level: string): number => {
  if (level === "critical") return 3;
  if (level === "warning") return 2;
  if (level === "error") return 1;
  return 0;
};

const evaluateTenant = async (
  tenantId: string,
  billingKey: string,
  warningPct: number,
  criticalPct: number,
  fetchFn: typeof fetch,
): Promise<TenantAlert> => {
  const fetched = await fetchUsageWithRetry(tenantId, billingKey, fetchFn);
  const res = fetched.res;
  if (!res.ok || res.status !== 200) {
    return {
      tenantId,
      level: "error",
      usagePct: 0,
      overageUnits: 0,
      estimatedOverageCents: 0,
      overdueInvoices: 0,
      attempts: fetched.attempts,
    };
  }

  const parsed = (() => {
    try {
      return {
        ok: true as const,
        value: JSON.parse(res.body) as {
          used?: number;
          limit?: number;
          overageUnitCents?: number;
          overdueInvoices?: number;
        },
      };
    } catch {
      return { ok: false as const, value: null };
    }
  })();
  if (!parsed.ok || parsed.value === null) {
    return {
      tenantId,
      level: "error",
      usagePct: 0,
      overageUnits: 0,
      estimatedOverageCents: 0,
      overdueInvoices: 0,
      attempts: fetched.attempts,
    };
  }

  const data = parsed.value;
  const used = data.used ?? 0;
  const limit = data.limit ?? 0;
  const unitPriceCents = data.overageUnitCents ?? 0;
  const overdueInvoices = data.overdueInvoices ?? 0;
  const usagePct = limit > 0 ? Math.round((used * 10000) / limit) / 100 : 0;
  const overageUnits = Math.max(0, used - limit);
  const estimatedOverageCents = overageUnits * unitPriceCents;

  const level: TenantAlert["level"] =
    usagePct >= criticalPct || overdueInvoices > 0
      ? "critical"
      : usagePct >= warningPct
      ? "warning"
      : "ok";

  return {
    tenantId,
    level,
    usagePct,
    overageUnits,
    estimatedOverageCents,
    overdueInvoices,
    attempts: fetched.attempts,
  };
};

export const runQuotaAlertJob = async (
  tenantIds: readonly string[],
  billingKey: string,
  warningPct: number,
  criticalPct: number,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<QuotaAlertJobResult> => {
  const results = await Promise.all(
    tenantIds.map((id) =>
      evaluateTenant(id, billingKey, warningPct, criticalPct, fetchFn)
    ),
  );
  const alerts = results
    .filter((r) => r.level !== "ok")
    .sort((a, b) => {
      const sevDiff = severityOrder(b.level) - severityOrder(a.level);
      if (sevDiff !== 0) return sevDiff;
      const pctDiff = b.usagePct - a.usagePct;
      return pctDiff !== 0 ? pctDiff : a.tenantId.localeCompare(b.tenantId);
    });

  return {
    totalChecked: results.length,
    criticalCount: results.filter((r) => r.level === "critical").length,
    warningCount: results.filter((r) => r.level === "warning").length,
    errorCount: results.filter((r) => r.level === "error").length,
    alerts,
  };
};
