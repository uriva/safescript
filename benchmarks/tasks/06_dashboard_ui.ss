// Task 6: KPI dashboard built with Safescript UI tags (Safescript)
// Summarizes orders into revenue/count/average KPIs and renders a Page -> Grid -> Stat
// plus Card -> HealthBadge + Table UI tree with sorted order rows.

type Order = {
  id: string,
  customer: string,
  amountCents: number,
  status: string,
  plan: string
}

formatUsd = (cents: number): string => {
  abs = Math.abs(cents)
  sign = cents < 0 ? "-" : ""
  dollars = Math.floor(abs / 100)
  rem = abs % 100
  remStr = rem < 10 ? `0${rem}` : `${rem}`
  return `${sign}$${dollars}.${remStr}`
}

HealthBadge = (props: { pendingCents: number, thresholdCents: number }) => (
  props.pendingCents >= props.thresholdCents
    ? <Badge variant="warning">Pending above threshold</Badge>
    : <Badge variant="success">Healthy</Badge>
)

renderDashboard = (
  orgName: string,
  orders: Order[],
  alertThresholdCents: number,
) => {
  paid = filter((o: Order) => o.status == "paid", orders)
  pending = filter((o: Order) => o.status == "pending", orders)
  refunded = filter((o: Order) => o.status == "refunded", orders)

  paidRevenueCents = reduce((sum: number, o: Order) => sum + o.amountCents, 0, paid)
  pendingCents = reduce((sum: number, o: Order) => sum + o.amountCents, 0, pending)
  avgOrderCents = paid.length > 0 ? Math.round(paidRevenueCents / paid.length) : 0

  sorted = sortBy((o: Order) => [-o.amountCents, o.id], orders)
  rows = map(
    (o: Order) => ({
      id: o.id,
      customer: o.customer,
      plan: o.plan,
      status: o.status,
      amount: formatUsd(o.amountCents),
    }),
    sorted,
  )

  columns = ["id", "customer", "plan", "status", "amount"]
  subtitle = `${paid.length} paid · ${pending.length} pending · ${refunded.length} refunded`

  return (
    <Page title={`${orgName} Revenue`} subtitle={subtitle}>
      <Grid columns={3}>
        <Stat label="Paid Revenue" value={formatUsd(paidRevenueCents)} />
        <Stat label="Paid Orders" value={paid.length} />
        <Stat label="Avg Order" value={formatUsd(avgOrderCents)} />
      </Grid>
      <Card title="Recent Orders">
        <HealthBadge
          pendingCents={pendingCents}
          thresholdCents={alertThresholdCents}
        />
        <Table columns={columns} rows={rows} />
      </Card>
    </Page>
  )
}
