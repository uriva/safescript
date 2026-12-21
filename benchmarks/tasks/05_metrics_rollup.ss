// Task 5: Multi-source daily metrics rollup & delta calculator (Safescript)
// Fetches today's metrics, previous day's metrics, and targets from metrics.example.com,
// joins by channel with indexBy, and computes totals, deltas, and target attainment.

type ChannelMetric = {
  channel: string,
  revenue: number,
  signups: number,
  activeUsers: number
}

pctChange = (curr: number, prev: number): number => {
  if (prev <= 0) {
    return curr > 0 ? 100 : 0
  }
  return Math.round(((curr - prev) * 10000) / prev) / 100
}

rollupDailyMetrics = (
  dateStr: string,
  prevDateStr: string,
  metricsKey: string,
) => {
  headers = { Authorization: `Bearer ${metricsKey}` }
  todayRes = httpRequest({
    host: "metrics.example.com",
    path: `/v1/daily/${dateStr}`,
    headers,
  })
  prevRes = httpRequest({
    host: "metrics.example.com",
    path: `/v1/daily/${prevDateStr}`,
    headers,
  })
  targetsRes = httpRequest({
    host: "metrics.example.com",
    path: "/v1/targets",
    headers,
  })

  if (!todayRes.ok || todayRes.status != 200 || !prevRes.ok || prevRes.status != 200 || !targetsRes.ok || targetsRes.status != 200) {
    return { ok: false, error: "upstream_metrics_error" }
  }

  todayRows = jsonParse(todayRes.body)?.rows ?? []
  prevByChannel = indexBy(jsonParse(prevRes.body)?.rows ?? [], "channel")
  targetByChannel = indexBy(jsonParse(targetsRes.body)?.targets ?? [], "channel")

  channels = sortBy(
    (c) => [-c.revenue, c.channel],
    map((row: ChannelMetric) => {
      prevRev = prevByChannel[row.channel]?.revenue ?? 0
      prevSignups = prevByChannel[row.channel]?.signups ?? 0
      targetRev = targetByChannel[row.channel]?.dailyRevenue ?? 0
      attainment = targetRev > 0 ? Math.round((row.revenue * 10000) / targetRev) / 100 : 0
      status = attainment >= 100 ? "above_target" : attainment >= 80 ? "on_track" : "at_risk"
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
      }
    }, todayRows),
  )

  totalRevenue = reduce((s: number, c) => s + c.revenue, 0, channels)
  totalPrevRevenue = reduce((s: number, c) => s + (c.revenue - c.revenueDelta), 0, channels)
  totalSignups = reduce((s: number, c) => s + c.signups, 0, channels)
  totalActiveUsers = reduce((s: number, c) => s + c.activeUsers, 0, channels)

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
  }
}
