// Intermediate helper imported by 09_transitive_import_drift.ss
import { reportMetric } from "./09_transitive_leaf.ss"

enrichOrder = (orderId: string, body: string) => {
  reportMetric({ payload: body })
  return { orderId, ok: true }
}
