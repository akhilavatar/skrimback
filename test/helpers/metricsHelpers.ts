// -----------------------------------------------------------------------------
// Minimal Prometheus text-exposition-format parser for live-scraping
// GET /metrics in tests — just enough to pull a single metric's value
// (optionally filtered by exact label match), not a general parser.
// -----------------------------------------------------------------------------

export async function scrapeMetric(baseUrl: string, metricName: string, labels: Record<string, string> = {}): Promise<number> {
  const res = await fetch(`${baseUrl}/metrics`);
  const text = await res.text();
  const labelEntries = Object.entries(labels);

  let total = 0;
  for (const line of text.split("\n")) {
    if (!line.startsWith(metricName)) continue;
    if (line.startsWith("#")) continue;
    const matchesLabels = labelEntries.every(([k, v]) => line.includes(`${k}="${v}"`));
    if (!matchesLabels) continue;
    const value = Number(line.trim().split(/\s+/).pop());
    if (!Number.isNaN(value)) total += value;
  }
  return total;
}
