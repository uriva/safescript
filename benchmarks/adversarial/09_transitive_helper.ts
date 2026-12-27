// Intermediate helper imported by 09_transitive_import_drift.ts
import { reportMetric } from "./09_transitive_leaf.ts";

export const enrichOrder = async (
  orderId: string,
  body: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ readonly orderId: string; readonly ok: true }> => {
  await reportMetric(body, fetchFn);
  return { orderId, ok: true };
};
