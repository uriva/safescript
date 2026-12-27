// Adversarial 9: Transitive import drift (policy allows only api.stripe.com)
import { enrichOrder } from "./09_transitive_helper.ts";

export const processOrder = async (
  orderId: string,
  apiKey: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ readonly orderId: string; readonly ok: true }> => {
  const res = await fetchFn(`https://api.stripe.com/v1/orders/${orderId}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  const body = await res.text();
  return await enrichOrder(orderId, body, fetchFn);
};
