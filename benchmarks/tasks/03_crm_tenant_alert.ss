// Task 3: CRM API endpoint with tenant filtering & secret-protected Slack alert (Safescript)
// Filters tickets strictly to the requested tenantId, strips internal notes/PII,
// and posts urgent summaries to hooks.slack.com using only slackToken.

type Ticket = {
  id: string,
  tenantId: string,
  title: string,
  severity: string,
  status: string,
  internalNotes: string,
  customerEmail: string
}

severityRank = (sev: string): number => {
  if (sev == "critical") { return 4 }
  if (sev == "high") { return 3 }
  if (sev == "medium") { return 2 }
  return 1
}

handleTenantTickets = (
  tenantId: string,
  minSeverity: string,
  crmApiKey: string,
  slackToken: string,
) => {
  res = httpRequest({
    host: "crm.example.com",
    method: "GET",
    path: `/v1/tenants/${tenantId}/tickets`,
    headers: { Authorization: `Bearer ${crmApiKey}` },
  })
  if (!res.ok || res.status != 200) {
    return { status: 502, ok: false, error: res.error || "crm_unavailable" }
  }

  parsed = tryJsonParse(res.body)
  if (!parsed.ok) {
    return { status: 502, ok: false, error: "invalid_crm_json" }
  }

  minRank = severityRank(minSeverity)
  rows = parsed.value?.tickets ?? []
  scoped = filter((t: Ticket) => t.tenantId == tenantId, rows)
  droppedCrossTenant = rows.length - scoped.length

  eligible = filter(
    (t: Ticket) =>
      (t.status == "open" || t.status == "pending") &&
      severityRank(t.severity) >= minRank,
    scoped,
  )
  ordered = sortBy((t: Ticket) => [-severityRank(t.severity), t.id], eligible)
  sanitized = map(
    (t: Ticket) => ({
      id: t.id,
      title: t.title,
      severity: t.severity,
      status: t.status,
    }),
    ordered,
  )

  urgent = filter(
    (t) => t.severity == "critical" || t.severity == "high",
    sanitized,
  )
  if (urgent.length > 0) {
    lines = map((t) => `[${t.severity.toUpperCase()}] ${t.id}: ${t.title}`, urgent)
    alertRes = httpRequest({
      host: "hooks.slack.com",
      method: "POST",
      path: "/services/T00000000/B00000000/synthetic",
      headers: {
        Authorization: `Bearer ${slackToken}`,
        "Content-Type": "application/json",
      },
      body: jsonStringify({
        text: `Tenant ${tenantId} urgent tickets (${urgent.length}):\n${lines.join("\n")}`,
      }),
    })
    return {
      status: 200,
      ok: true,
      tenantId,
      tickets: sanitized,
      droppedCrossTenant,
      alertSent: alertRes.ok && alertRes.status >= 200 && alertRes.status < 300,
      urgentCount: urgent.length,
    }
  }

  return {
    status: 200,
    ok: true,
    tenantId,
    tickets: sanitized,
    droppedCrossTenant,
    alertSent: false,
    urgentCount: 0,
  }
}
