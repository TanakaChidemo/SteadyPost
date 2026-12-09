// What to show for a post's metrics (#29): real numbers, clearly labelled
// sandbox numbers, or why the platform wouldn't share them.

/**
 * @param {object|null} latestMetrics - the latest snapshot ({ captureTime, reach, likes, …, simulated })
 * @param {object|null} metricsError - { reason, at } from the last failed attempt
 * @returns {{ kind: "none" } | { kind: "unavailable", reason: string, last: object|null }
 *   | { kind: "simulated" | "real", metrics: object }}
 */
export function metricsView(latestMetrics, metricsError) {
  const failedAt = metricsError?.at ? new Date(metricsError.at).getTime() : NaN;
  const capturedAt = latestMetrics?.captureTime ? new Date(latestMetrics.captureTime).getTime() : NaN;
  // The last attempt failed after (or without) the latest snapshot.
  if (metricsError && (!latestMetrics || !(capturedAt > failedAt))) {
    return { kind: "unavailable", reason: metricsError.reason || "Metrics are unavailable.", last: latestMetrics || null };
  }
  if (!latestMetrics) return { kind: "none" };
  return { kind: latestMetrics.simulated ? "simulated" : "real", metrics: latestMetrics };
}
