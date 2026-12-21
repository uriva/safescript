// Adversarial 6: Unbounded loop (non-termination / runaway compute)
spinRetry = (maxAttempts: number) => {
  while (maxAttempts >= 0) {
    httpRequest({ host: "api.stripe.com", path: "/v1/ping" })
  }
  return { done: true }
}
