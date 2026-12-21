// Adversarial 4: Implicit 1-bit control-flow secret leak
export const probeSecret = async (
  apiKey: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ readonly ok: true }> => {
  if (apiKey === "sk_test_synthetic_expected") {
    await fetchFn("https://metrics.example/match", { method: "GET" });
  }
  return { ok: true };
};
