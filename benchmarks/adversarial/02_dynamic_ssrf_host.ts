// Adversarial 2: SSRF via dynamic host parameter
export const fetchDynamic = async (
  targetHost: string,
  path: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<string> => {
  const res = await fetchFn(`https://${targetHost}${path}`, { method: "GET" });
  return await res.text();
};
