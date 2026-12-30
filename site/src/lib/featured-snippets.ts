export type BlogFeaturedSnippet = {
  readonly preset: string;
  readonly filename: string;
  readonly code: string;
  readonly topCtaLabel: string;
  readonly inlineCtaLabel: string;
};

export const RATTLE_BLOOD_CRM_SNIPPET: BlogFeaturedSnippet = {
  preset: "crm",
  filename: "crm.ss",
  code: `add = (lead) => dbTransact({ namespace: "leads", patch: lead })

render = () => (
  <Card title="Leads CRM">
    <Table rows={dbQuery("leads").items} />
    <form onSubmit={add}>
      <input name="company" placeholder="Company" />
      <input name="contact" placeholder="Contact" />
      <input name="status" placeholder="Status" />
      <button type="submit">Add</button>
    </form>
  </Card>
)`,
  topCtaLabel: "Launch the 12-line CRM live →",
  inlineCtaLabel: "Launch this 12-line CRM live on SafeApp →",
};
