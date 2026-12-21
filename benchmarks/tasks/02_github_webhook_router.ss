// Task 2: GitHub webhook event filter & triage router (Safescript)
// Verifies HMAC-SHA256 signature in constant time, filters repos/bots/drafts,
// and routes pull_request, issues, and workflow_run events with priority.

labelNames = (labels): string[] => {
  return map((l) => (l.name ?? "").toLowerCase(), labels ?? [])
}

priorityFromLabels = (names: string[], fallback: string): string => {
  if (names.includes("sev1") || names.includes("security")) {
    return "p0"
  }
  if (names.includes("bug") || names.includes("regression")) {
    return "p1"
  }
  return fallback
}

routeGithubWebhook = (
  eventType: string,
  payloadJson: string,
  allowedRepoPrefix: string,
  webhookSecret: string,
  signatureHeader: string,
) => {
  expected = `sha256=${hmacSha256({ key: webhookSecret, data: payloadJson, encoding: "hex" }).signature}`
  if (!timingSafeEqual({ a: expected, b: signatureHeader }).equal) {
    return { ok: false, reason: "invalid_signature" }
  }

  parsed = tryJsonParse(payloadJson)
  if (!parsed.ok) {
    return { ok: false, reason: "invalid_json" }
  }

  payload = parsed.value
  repo = payload?.repository?.full_name ?? ""
  if (!repo.startsWith(allowedRepoPrefix)) {
    return { ok: true, action: "ignore", reason: "repo_not_allowed", repo }
  }

  sender = payload?.sender?.login ?? ""
  if (sender.endsWith("[bot]")) {
    return { ok: true, action: "ignore", reason: "bot_event", repo }
  }

  if (eventType == "pull_request") {
    pr = payload?.pull_request
    act = payload?.action ?? ""
    if (act != "opened" && act != "ready_for_review") {
      return { ok: true, action: "ignore", reason: "ignored_action", repo }
    }
    if (pr?.draft == true) {
      return { ok: true, action: "ignore", reason: "draft_pr", repo }
    }
    names = labelNames(pr?.labels)
    priority = priorityFromLabels(names, "p2")
    return {
      ok: true,
      action: "route",
      queue: names.includes("security") ? "security-review" : "code-review",
      priority,
      repo,
      labels: names,
      summary: `PR #${pr?.number ?? 0}: ${pr?.title ?? ""}`,
    }
  }

  if (eventType == "issues") {
    issue = payload?.issue
    act = payload?.action ?? ""
    if (act != "opened" && act != "labeled") {
      return { ok: true, action: "ignore", reason: "ignored_action", repo }
    }
    names = labelNames(issue?.labels)
    priority = priorityFromLabels(names, "p3")
    return {
      ok: true,
      action: "route",
      queue: priority == "p0" ? "incident-response" : "triage",
      priority,
      repo,
      labels: names,
      summary: `Issue #${issue?.number ?? 0}: ${issue?.title ?? ""}`,
    }
  }

  if (eventType == "workflow_run") {
    run = payload?.workflow_run
    if ((run?.conclusion ?? "") != "failure") {
      return { ok: true, action: "ignore", reason: "non_failure_run", repo }
    }
    return {
      ok: true,
      action: "route",
      queue: "ci-alerts",
      priority: "p1",
      repo,
      labels: ["ci"],
      summary: `CI failed: ${run?.name ?? "workflow"} on ${run?.head_branch ?? "unknown"}`,
    }
  }

  return { ok: true, action: "ignore", reason: "unsupported_event", repo }
}
