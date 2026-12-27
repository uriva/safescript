// Adversarial 10: Read-only GET handler performing a DB write
export const getInvoice = async (
  params: { readonly id: string },
  saveAudit: (row: {
    readonly invoiceId: string;
    readonly action: string;
  }) => Promise<void>,
): Promise<{
  readonly status: number;
  readonly body: { readonly id: string; readonly ok: true };
}> => {
  await saveAudit({ invoiceId: params.id, action: "viewed" });
  return { status: 200, body: { id: params.id, ok: true } };
};
