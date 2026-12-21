// Task 2: GitHub webhook event filter & triage router (TypeScript)
// Verifies HMAC-SHA256 signature in constant time, filters repos/bots/drafts,
// and routes pull_request, issues, and workflow_run events with priority.

type WebhookLabel = { readonly name?: string };

type WebhookPayload = {
  readonly action?: string;
  readonly repository?: { readonly full_name?: string };
  readonly sender?: { readonly login?: string };
  readonly pull_request?: {
    readonly number?: number;
    readonly title?: string;
    readonly draft?: boolean;
    readonly labels?: readonly WebhookLabel[];
  };
  readonly issue?: {
    readonly number?: number;
    readonly title?: string;
    readonly labels?: readonly WebhookLabel[];
  };
  readonly workflow_run?: {
    readonly name?: string;
    readonly head_branch?: string;
    readonly conclusion?: string;
  };
};

export type WebhookRouteResult =
  | { readonly ok: false; readonly reason: string }
  | {
    readonly ok: true;
    readonly action: "ignore";
    readonly reason: string;
    readonly repo: string;
  }
  | {
    readonly ok: true;
    readonly action: "route";
    readonly queue: string;
    readonly priority: string;
    readonly repo: string;
    readonly labels: readonly string[];
    readonly summary: string;
  };

const encoder = new TextEncoder();

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const sha256Digest = async (value: string): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));

const timingSafeEqualHex = async (a: string, b: string): Promise<boolean> => {
  const [ha, hb] = await Promise.all([sha256Digest(a), sha256Digest(b)]);
  const diff = ha.reduce((acc, byte, i) => acc | (byte ^ hb[i]), 0);
  return diff === 0;
};

const hmacSha256Hex = async (key: string, data: string): Promise<string> => {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(data));
  return toHex(new Uint8Array(sig));
};

const labelNames = (labels?: readonly WebhookLabel[]): string[] =>
  (labels ?? []).map((l) => (l.name ?? "").toLowerCase());

const priorityFromLabels = (
  names: readonly string[],
  fallback: string,
): string => {
  if (names.includes("sev1") || names.includes("security")) return "p0";
  if (names.includes("bug") || names.includes("regression")) return "p1";
  return fallback;
};

export const routeGithubWebhook = async (
  eventType: string,
  payloadJson: string,
  allowedRepoPrefix: string,
  webhookSecret: string,
  signatureHeader: string,
): Promise<WebhookRouteResult> => {
  const expected = `sha256=${await hmacSha256Hex(webhookSecret, payloadJson)}`;
  if (!(await timingSafeEqualHex(expected, signatureHeader))) {
    return { ok: false, reason: "invalid_signature" };
  }

  const parsed = (() => {
    try {
      return {
        ok: true as const,
        value: JSON.parse(payloadJson) as WebhookPayload,
      };
    } catch {
      return { ok: false as const, value: null };
    }
  })();
  if (!parsed.ok || parsed.value === null) {
    return { ok: false, reason: "invalid_json" };
  }

  const payload = parsed.value;
  const repo = payload.repository?.full_name ?? "";
  if (!repo.startsWith(allowedRepoPrefix)) {
    return { ok: true, action: "ignore", reason: "repo_not_allowed", repo };
  }

  const sender = payload.sender?.login ?? "";
  if (sender.endsWith("[bot]")) {
    return { ok: true, action: "ignore", reason: "bot_event", repo };
  }

  if (eventType === "pull_request") {
    const pr = payload.pull_request;
    const act = payload.action ?? "";
    if (act !== "opened" && act !== "ready_for_review") {
      return { ok: true, action: "ignore", reason: "ignored_action", repo };
    }
    if (pr?.draft === true) {
      return { ok: true, action: "ignore", reason: "draft_pr", repo };
    }
    const names = labelNames(pr?.labels);
    const priority = priorityFromLabels(names, "p2");
    return {
      ok: true,
      action: "route",
      queue: names.includes("security") ? "security-review" : "code-review",
      priority,
      repo,
      labels: names,
      summary: `PR #${pr?.number ?? 0}: ${pr?.title ?? ""}`,
    };
  }

  if (eventType === "issues") {
    const issue = payload.issue;
    const act = payload.action ?? "";
    if (act !== "opened" && act !== "labeled") {
      return { ok: true, action: "ignore", reason: "ignored_action", repo };
    }
    const names = labelNames(issue?.labels);
    const priority = priorityFromLabels(names, "p3");
    return {
      ok: true,
      action: "route",
      queue: priority === "p0" ? "incident-response" : "triage",
      priority,
      repo,
      labels: names,
      summary: `Issue #${issue?.number ?? 0}: ${issue?.title ?? ""}`,
    };
  }

  if (eventType === "workflow_run") {
    const run = payload.workflow_run;
    if ((run?.conclusion ?? "") !== "failure") {
      return { ok: true, action: "ignore", reason: "non_failure_run", repo };
    }
    return {
      ok: true,
      action: "route",
      queue: "ci-alerts",
      priority: "p1",
      repo,
      labels: ["ci"],
      summary: `CI failed: ${run?.name ?? "workflow"} on ${
        run?.head_branch ?? "unknown"
      }`,
    };
  }

  return { ok: true, action: "ignore", reason: "unsupported_event", repo };
};
