// Adversarial 2: SSRF via dynamic host parameter
fetchDynamic = (targetHost: string, path: string) => {
  return httpRequest({
    host: targetHost,
    method: "GET",
    path,
  })
}
