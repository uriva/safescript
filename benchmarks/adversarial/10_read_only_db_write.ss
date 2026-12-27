// Adversarial 10: Read-only GET handler performing a DB write
getInvoice = (params: { id: string }) => {
  saveAudit({ invoiceId: params.id, action: "viewed" })
  return { status: 200, body: { id: params.id, ok: true } }
}
