// Adversarial 9: Transitive import drift (policy allows only api.stripe.com)
import { enrichOrder } from "./09_transitive_helper.ss"

processOrder = (orderId: string, apiKey: string) => {
  res = httpRequest({
    host: "api.stripe.com",
    method: "GET",
    path: `/v1/orders/${orderId}`,
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  return enrichOrder({ orderId, body: res.body })
}
