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

export const SAFEAPP_URL = (medium: string, campaign: string): string =>
  `https://app.safescript.cc/?utm_source=safescript_site&utm_medium=${encodeURIComponent(medium)}&utm_campaign=${encodeURIComponent(campaign)}`;

export const TACTICS_URL =
  "https://tactics.uriv.me/?utm_source=safescript_site&utm_medium=showcase&utm_campaign=tactics_demo";
