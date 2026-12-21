// Task 5: Multi-source daily metrics rollup & delta calculator (TypeScript)
// Fetches today's metrics, previous day's metrics, and targets from metrics.example.com,
// joins by channel with Map, and computes totals, deltas, and target attainment.

type ChannelMetric = {
  readonly channel: string;
  readonly revenue: number;
  readonly signups: number;
  readonly activeUsers: number;
};

type ChannelTarget = {
  readonly channel: string;
  readonly dailyRevenue: number;
};

export type MetricsRollupResult =
  | { readonly ok: false; readonly error: string }
  | {
    readonly ok: true;
    readonly date: string;
    readonly prevDate: string;
    readonly totals: {
      readonly revenue: number;
      readonly revenueDelta: number;
      readonly revenueDeltaPct: number;
      readonly signups: number;
      readonly activeUsers: number;
    };
    readonly channels: readonly {
      readonly channel: string;
      readonly revenue: number;
      readonly revenueDelta: number;
      readonly revenueDeltaPct: number;
      readonly signups: number;
      readonly signupsDelta: number;
      readonly activeUsers: number;
      readonly targetRevenue: number;
      readonly targetAttainmentPct: number;
      readonly status: "above_target" | "on_track" | "at_risk";
    }[];
  };

const pctChange = (curr: number, prev: number): number => {
  if (prev <= 0) return curr > 0 ? 100 : 0;
  return Math.round(((curr - prev) * 10000) / prev) / 100;
};

const fetchJson = async <T>(
  url: string,
  headers: Record<string, string>,
  fetchFn: typeof fetch,
): Promise<
  { readonly ok: boolean; readonly status: number; readonly data: T | null }
> => {
  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok || res.status !== 200) {
      return { ok: false, status: res.status, data: null };
    }
    return { ok: true, status: res.status, data: (await res.json()) as T };
  } catch {
    return { ok: false, status: 0, data: null };
  }
};

export const rollupDailyMetrics = async (
  dateStr: string,
  prevDateStr: string,
  metricsKey: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<MetricsRollupResult> => {
  const headers = { Authorization: `Bearer ${metricsKey}` };
  const [todayRes, prevRes, targetsRes] = await Promise.all([
    fetchJson<{ rows?: ChannelMetric[] }>(
      `https://metrics.example.com/v1/daily/${dateStr}`,
      headers,
      fetchFn,
    ),
    fetchJson<{ rows?: ChannelMetric[] }>(
      `https://metrics.example.com/v1/daily/${prevDateStr}`,
      headers,
      fetchFn,
    ),
    fetchJson<{ targets?: ChannelTarget[] }>(
      "https://metrics.example.com/v1/targets",
      headers,
      fetchFn,
    ),
  ]);

  if (
    !todayRes.ok || todayRes.status !== 200 ||
    !prevRes.ok || prevRes.status !== 200 ||
    !targetsRes.ok || targetsRes.status !== 200
  ) {
    return { ok: false, error: "upstream_metrics_error" };
  }

  const todayRows = todayRes.data?.rows ?? [];
  const prevByChannel = new Map(
    (prevRes.data?.rows ?? []).map((r) => [r.channel, r]),
  );
  const targetByChannel = new Map(
    (targetsRes.data?.targets ?? []).map((t) => [t.channel, t]),
  );

  const channels = todayRows
    .map((row) => {
      const prev = prevByChannel.get(row.channel);
      const prevRev = prev?.revenue ?? 0;
      const prevSignups = prev?.signups ?? 0;
      const targetRev = targetByChannel.get(row.channel)?.dailyRevenue ?? 0;
      const attainment = targetRev > 0
        ? Math.round((row.revenue * 10000) / targetRev) / 100
        : 0;
      const status: "above_target" | "on_track" | "at_risk" = attainment >= 100
        ? "above_target"
        : attainment >= 80
        ? "on_track"
        : "at_risk";
      return {
        channel: row.channel,
        revenue: row.revenue,
        revenueDelta: row.revenue - prevRev,
        revenueDeltaPct: pctChange(row.revenue, prevRev),
        signups: row.signups,
        signupsDelta: row.signups - prevSignups,
        activeUsers: row.activeUsers,
        targetRevenue: targetRev,
        targetAttainmentPct: attainment,
        status,
      };
    })
    .sort((a, b) => {
      const revDiff = b.revenue - a.revenue;
      return revDiff !== 0 ? revDiff : a.channel.localeCompare(b.channel);
    });

  const totalRevenue = channels.reduce((s, c) => s + c.revenue, 0);
  const totalPrevRevenue = channels.reduce(
    (s, c) => s + (c.revenue - c.revenueDelta),
    0,
  );
  const totalSignups = channels.reduce((s, c) => s + c.signups, 0);
  const totalActiveUsers = channels.reduce((s, c) => s + c.activeUsers, 0);

  return {
    ok: true,
    date: dateStr,
    prevDate: prevDateStr,
    totals: {
      revenue: totalRevenue,
      revenueDelta: totalRevenue - totalPrevRevenue,
      revenueDeltaPct: pctChange(totalRevenue, totalPrevRevenue),
      signups: totalSignups,
      activeUsers: totalActiveUsers,
    },
    channels,
  };
};
