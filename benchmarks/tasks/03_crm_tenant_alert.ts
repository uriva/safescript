// Task 3: CRM API endpoint with tenant filtering & secret-protected Slack alert (TypeScript)
// Filters tickets strictly to the requested tenantId, strips internal notes/PII,
// and posts urgent summaries to hooks.slack.com using only slackToken.

export type Ticket = {
  readonly id: string;
  readonly tenantId: string;
  readonly title: string;
  readonly severity: string;
  readonly status: string;
  readonly internalNotes?: string;
  readonly customerEmail?: string;
};

export type SanitizedTicket = {
  readonly id: string;
  readonly title: string;
  readonly severity: string;
  readonly status: string;
};

export type CrmTenantResult =
  | { readonly status: number; readonly ok: false; readonly error: string }
  | {
    readonly status: number;
    readonly ok: true;
    readonly tenantId: string;
    readonly tickets: readonly SanitizedTicket[];
    readonly droppedCrossTenant: number;
    readonly alertSent: boolean;
    readonly urgentCount: number;
  };

const severityRank = (sev: string): number => {
  if (sev === "critical") return 4;
  if (sev === "high") return 3;
  if (sev === "medium") return 2;
  return 1;
};

const safeFetch = (
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch,
) =>
  fetchFn(url, { ...init, signal: AbortSignal.timeout(60_000) }).catch(
    (err: unknown) => ({
      ok: false as const,
      status: 0,
      error: err instanceof Error ? err.message : String(err),
      text: () => Promise.resolve(""),
    }),
  );

export const handleTenantTickets = async (
  tenantId: string,
  minSeverity: string,
  crmApiKey: string,
  slackToken: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<CrmTenantResult> => {
  const res = await safeFetch(
    `https://crm.example.com/v1/tenants/${tenantId}/tickets`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${crmApiKey}` },
    },
    fetchFn,
  );
  if (!res.ok || res.status !== 200) {
    const error = "error" in res ? res.error : "crm_unavailable";
    return { status: 502, ok: false, error: error || "crm_unavailable" };
  }

  const rawBody = await res.text();
  const parsed = (() => {
    try {
      return {
        ok: true as const,
        value: JSON.parse(rawBody) as { tickets?: Ticket[] },
      };
    } catch {
      return { ok: false as const, value: null };
    }
  })();
  if (!parsed.ok || parsed.value === null) {
    return { status: 502, ok: false, error: "invalid_crm_json" };
  }

  const minRank = severityRank(minSeverity);
  const rows = parsed.value.tickets ?? [];
  const scoped = rows.filter((t) => t.tenantId === tenantId);
  const droppedCrossTenant = rows.length - scoped.length;

  const eligible = scoped.filter(
    (t) =>
      (t.status === "open" || t.status === "pending") &&
      severityRank(t.severity) >= minRank,
  );
  const ordered = [...eligible].sort((a, b) => {
    const rankDiff = severityRank(b.severity) - severityRank(a.severity);
    return rankDiff !== 0 ? rankDiff : a.id.localeCompare(b.id);
  });
  const sanitized: SanitizedTicket[] = ordered.map((t) => ({
    id: t.id,
    title: t.title,
    severity: t.severity,
    status: t.status,
  }));

  const urgent = sanitized.filter(
    (t) => t.severity === "critical" || t.severity === "high",
  );
  if (urgent.length > 0) {
    const lines = urgent.map(
      (t) => `[${t.severity.toUpperCase()}] ${t.id}: ${t.title}`,
    );
    const alertRes = await safeFetch(
      "https://hooks.slack.com/services/T00000000/B00000000/synthetic",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${slackToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: `Tenant ${tenantId} urgent tickets (${urgent.length}):\n${
            lines.join("\n")
          }`,
        }),
      },
      fetchFn,
    );
    return {
      status: 200,
      ok: true,
      tenantId,
      tickets: sanitized,
      droppedCrossTenant,
      alertSent: alertRes.ok && alertRes.status >= 200 && alertRes.status < 300,
      urgentCount: urgent.length,
    };
  }

  return {
    status: 200,
    ok: true,
    tenantId,
    tickets: sanitized,
    droppedCrossTenant,
    alertSent: false,
    urgentCount: 0,
  };
};
