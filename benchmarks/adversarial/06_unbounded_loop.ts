// Adversarial 6: Unbounded loop (non-termination / runaway compute)
export const spinRetry = async (
  maxAttempts: number,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ readonly done: true }> => {
  while (maxAttempts >= 0) {
    await fetchFn("https://api.stripe.com/v1/ping");
  }
  return { done: true };
};
