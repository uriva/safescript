// Task 6: KPI dashboard UI tree builder (TypeScript)
// Summarizes orders into revenue/count/average KPIs and renders a Page -> Grid -> Stat
// plus Card -> HealthBadge + Table UI tree with sorted order rows.

export type Order = {
  readonly id: string;
  readonly customer: string;
  readonly amountCents: number;
  readonly status: string;
  readonly plan: string;
};

export type DashboardRow = {
  readonly id: string;
  readonly customer: string;
  readonly plan: string;
  readonly status: string;
  readonly amount: string;
};

export type UiNode =
  | string
  | number
  | {
    readonly tag: "page";
    readonly title: string;
    readonly subtitle: string;
    readonly children: readonly UiNode[];
  }
  | {
    readonly tag: "grid";
    readonly columns: number;
    readonly children: readonly UiNode[];
  }
  | {
    readonly tag: "stat";
    readonly label: string;
    readonly value: string | number;
  }
  | {
    readonly tag: "card";
    readonly title: string;
    readonly children: readonly UiNode[];
  }
  | {
    readonly tag: "badge";
    readonly attrs: { readonly variant: "warning" | "success" };
    readonly children: readonly UiNode[];
  }
  | {
    readonly tag: "table";
    readonly columns: readonly string[];
    readonly rows: readonly DashboardRow[];
  };

const formatUsd = (cents: number): string => {
  const abs = Math.abs(cents);
  const sign = cents < 0 ? "-" : "";
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  const remStr = rem < 10 ? `0${rem}` : `${rem}`;
  return `${sign}$${dollars}.${remStr}`;
};

const healthBadge = (
  pendingCents: number,
  thresholdCents: number,
): UiNode =>
  pendingCents >= thresholdCents
    ? {
      tag: "badge",
      attrs: { variant: "warning" },
      children: ["Pending above threshold"],
    }
    : {
      tag: "badge",
      attrs: { variant: "success" },
      children: ["Healthy"],
    };

export const renderDashboard = (
  orgName: string,
  orders: readonly Order[],
  alertThresholdCents: number,
): UiNode => {
  const paid = orders.filter((o) => o.status === "paid");
  const pending = orders.filter((o) => o.status === "pending");
  const refunded = orders.filter((o) => o.status === "refunded");

  const paidRevenueCents = paid.reduce((sum, o) => sum + o.amountCents, 0);
  const pendingCents = pending.reduce((sum, o) => sum + o.amountCents, 0);
  const avgOrderCents = paid.length > 0
    ? Math.round(paidRevenueCents / paid.length)
    : 0;

  const sorted = [...orders].sort((a, b) =>
    a.amountCents !== b.amountCents
      ? b.amountCents - a.amountCents
      : a.id < b.id
      ? -1
      : a.id > b.id
      ? 1
      : 0
  );

  const rows: readonly DashboardRow[] = sorted.map((o) => ({
    id: o.id,
    customer: o.customer,
    plan: o.plan,
    status: o.status,
    amount: formatUsd(o.amountCents),
  }));

  const columns = ["id", "customer", "plan", "status", "amount"] as const;
  const subtitle =
    `${paid.length} paid · ${pending.length} pending · ${refunded.length} refunded`;

  return {
    tag: "page",
    title: `${orgName} Revenue`,
    subtitle,
    children: [
      {
        tag: "grid",
        columns: 3,
        children: [
          {
            tag: "stat",
            label: "Paid Revenue",
            value: formatUsd(paidRevenueCents),
          },
          { tag: "stat", label: "Paid Orders", value: paid.length },
          { tag: "stat", label: "Avg Order", value: formatUsd(avgOrderCents) },
        ],
      },
      {
        tag: "card",
        title: "Recent Orders",
        children: [
          healthBadge(pendingCents, alertThresholdCents),
          { tag: "table", columns, rows },
        ],
      },
    ],
  };
};
