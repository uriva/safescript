declare global {
  interface Window {
    posthog?: {
      capture?: (event: string, properties?: Record<string, unknown>) => void;
    };
  }
}

export const captureEvent = (
  event: string,
  properties?: Record<string, unknown>,
): void => {
  if (typeof window === "undefined") return;
  try {
    window.posthog?.capture?.(event, properties);
  } catch {
    // Analytics must never break UI interactions.
  }
};

export const trackCtaClick = (
  target: string,
  placement: string,
  href: string,
): void => {
  captureEvent("cta_clicked", { target, placement, href });
};

export const trackPlaygroundRun = (
  preset: string,
  status: "pass" | "blocked" | "error",
  violationsCount: number,
  durationMs: number,
): void => {
  captureEvent("playground_run", {
    preset,
    status,
    violations_count: violationsCount,
    duration_ms: durationMs,
  });
};

export const trackPlaygroundDeploy = (
  preset: string,
  codeLength: number,
  edited: boolean,
): void => {
  captureEvent("playground_deploy_clicked", {
    preset,
    code_length: codeLength,
    edited,
  });
};

const utmUrl = (baseUrl: string, medium: string, campaign: string): string =>
  `${baseUrl}/?utm_source=safescript_site&utm_medium=${encodeURIComponent(medium)}&utm_campaign=${encodeURIComponent(campaign)}`;

export const SAFEAPP_URL = (medium: string, campaign: string): string =>
  utmUrl("https://app.safescript.cc", medium, campaign);

export const TACTICS_URL_FOR = (medium: string, campaign: string): string =>
  utmUrl("https://tactics.uriv.me", medium, campaign);

export const TACTICS_URL = TACTICS_URL_FOR("showcase", "tactics_demo");
