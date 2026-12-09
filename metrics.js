/**
 * metrics.js - Pure functions that turn raw records into metrics.
 * No DOM access here, so everything is easy to test.
 *
 * Definitions
 *   executed       = passed + failed                 (skipped tests never ran)
 *   pass rate      = passed / executed * 100
 *   defect density = defects / KLOC of the selected suites
 *   duration       = summed execution time, reported in minutes
 *   coverage       = mean line coverage of the selected records
 */
const Metrics = (() => {
  const THRESHOLDS = { passRate: 95, coverage: 70, lookbackDays: 7 };
  const ANOMALY = { window: 7, minHistory: 5, zScore: 2 };

  const suiteKloc = Object.fromEntries(CIData.SUITES.map((s) => [s.id, s.kloc]));
  const suiteName = Object.fromEntries(CIData.SUITES.map((s) => [s.id, s.name]));

  /* ---------- small helpers ---------- */
  const sum = (arr, fn) => arr.reduce((total, item) => total + fn(item), 0);
  const mean = (arr) => (arr.length ? sum(arr, (x) => x) / arr.length : 0);
  const stdDev = (arr) => {
    const m = mean(arr);
    return Math.sqrt(mean(arr.map((x) => (x - m) ** 2)));
  };
  const round = (n, d = 1) => +n.toFixed(d);

  function groupBy(items, keyFn) {
    const map = new Map();
    items.forEach((item) => {
      const key = keyFn(item);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    });
    return map;
  }

  /* ---------- core aggregation ---------- */
  function aggregate(records) {
    const passed = sum(records, (r) => r.passed);
    const failed = sum(records, (r) => r.failed);
    const skipped = sum(records, (r) => r.skipped);
    const defects = sum(records, (r) => r.defects);
    const executed = passed + failed;
    const kloc = sum([...new Set(records.map((r) => r.suite))], (id) => suiteKloc[id]);

    return {
      run: executed + skipped,
      passed, failed, skipped, defects, executed,
      passRate: executed ? (passed / executed) * 100 : 0,
      defectDensity: kloc ? defects / kloc : 0,
      durationMin: sum(records, (r) => r.durationSec) / 60,
      coverage: mean(records.map((r) => r.coverage)),
    };
  }

  /** One aggregate per calendar day, sorted by date. */
  function dailySeries(records) {
    return [...groupBy(records, (r) => r.date)]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, rows]) => ({ date, ...aggregate(rows) }));
  }

  /** Apply suite / type / period filters. `days` = null means everything. */
  function filterRecords(records, { suite, type }) {
    return records.filter(
      (r) => (suite === "all" || r.suite === suite) && (type === "all" || r.type === type)
    );
  }

  /* ---------- anomaly detection ---------- */
  // direction: which way is "bad". minAbs guards against flagging tiny swings.
  const ANOMALY_RULES = [
    { key: "passRate",      label: "Pass rate",      unit: "%",    direction: -1, minAbs: 1.5, floorStd: 0.3 },
    { key: "defects",       label: "Defect count",   unit: "",     direction: +1, minAbs: 3,   floorStd: 1 },
    { key: "durationMin",   label: "Execution time", unit: " min", direction: +1, minAbs: 5,   floorStd: 1 },
    { key: "coverage",      label: "Coverage",       unit: "%",    direction: -1, minAbs: 2,   floorStd: 0.4 },
  ];

  /**
   * Compare each day with the trailing 7-day window. A day is flagged when it is
   * more than 2 standard deviations in the "bad" direction AND the absolute
   * change is large enough to matter.
   */
  function detectAnomalies(daily) {
    const found = [];
    ANOMALY_RULES.forEach((rule) => {
      for (let i = ANOMALY.minHistory; i < daily.length; i++) {
        const history = daily.slice(Math.max(0, i - ANOMALY.window), i).map((d) => d[rule.key]);
        const base = mean(history);
        const spread = Math.max(stdDev(history), rule.floorStd);
        const delta = daily[i][rule.key] - base;
        const z = (delta / spread) * rule.direction;

        if (z >= ANOMALY.zScore && Math.abs(delta) >= rule.minAbs) {
          found.push({
            date: daily[i].date, key: rule.key, label: rule.label, unit: rule.unit,
            value: daily[i][rule.key], baseline: base, delta,
            severity: z >= 4 ? "critical" : "warning",
          });
        }
      }
    });
    return found.sort((a, b) => b.date.localeCompare(a.date));
  }

  /* ---------- period comparison ---------- */
  /** Compare the last `days` days with the `days` before them (needs >= 7 days of history). */
  function splitPeriods(daily, days) {
    const current = daily.slice(-days);
    const previous = daily.slice(Math.max(0, daily.length - days * 2), daily.length - current.length);
    return { current, previous: previous.length >= 7 ? previous : null };
  }

  /* ---------- release readiness ---------- */
  function releaseGates(kpi, anomalies, lastDate) {
    const lastDays = new Set(
      Array.from({ length: THRESHOLDS.lookbackDays }, (_, i) => new Date(Date.parse(lastDate) - i * 86400000).toISOString().slice(0, 10))
    );
    const recent = anomalies.filter((a) => lastDays.has(a.date));
    return [
      { ok: kpi.passRate >= THRESHOLDS.passRate, text: `Pass rate ≥ ${THRESHOLDS.passRate}% (now ${round(kpi.passRate)}%)` },
      { ok: kpi.coverage >= THRESHOLDS.coverage, text: `Coverage ≥ ${THRESHOLDS.coverage}% (now ${round(kpi.coverage)}%)` },
      { ok: recent.length === 0, text: recent.length ? `${recent.length} anomaly(ies) in the last ${THRESHOLDS.lookbackDays} days` : `No anomalies in the last ${THRESHOLDS.lookbackDays} days` },
    ];
  }

  /* ---------- plain-language insights ---------- */
  function buildInsights({ kpi, prevKpi, daily, records, filters, anomalies }) {
    const out = [];
    const days = daily.length;

    if (prevKpi) {
      const d = kpi.passRate - prevKpi.passRate;
      out.push(`Pass rate is ${round(kpi.passRate, 2)}% over ${days} days, ${d >= 0 ? "up" : "down"} ${Math.abs(round(d, 2))} pts on the previous period.`);
    } else {
      out.push(`Pass rate is ${round(kpi.passRate, 2)}% over ${days} days (${kpi.failed.toLocaleString()} failures in ${kpi.executed.toLocaleString()} executed tests).`);
    }

    if (filters.suite === "all") {
      const bySuite = [...groupBy(records, (r) => r.suite)].map(([id, rows]) => ({ id, ...aggregate(rows) }));
      const worst = bySuite.reduce((a, b) => (a.passRate <= b.passRate ? a : b));
      const slow = bySuite.reduce((a, b) => (a.durationMin >= b.durationMin ? a : b));
      out.push(`Least stable suite: ${suiteName[worst.id]} (${round(worst.passRate, 2)}% pass rate).`);
      out.push(`Slowest suite: ${suiteName[slow.id]} (${round(slow.durationMin / days)} min/day on average).`);
    }

    if (filters.type === "all") {
      const byType = [...groupBy(records, (r) => r.type)].map(([t, rows]) => ({ t, ...aggregate(rows) }));
      const top = byType.reduce((a, b) => (a.defects >= b.defects ? a : b));
      const share = kpi.defects ? round((top.defects / kpi.defects) * 100, 0) : 0;
      out.push(`${CIData.TYPES[top.t].label} tests found the most defects (${share}% of ${kpi.defects}).`);
    }

    if (days > 1) {
      const cov = daily[daily.length - 1].coverage - daily[0].coverage;
      out.push(`Coverage moved ${cov >= 0 ? "+" : ""}${round(cov)} pts across the period.`);
    }

    out.push(anomalies.length
      ? `${anomalies.length} anomalies flagged, most recent on ${anomalies[0].date}.`
      : "No anomalies detected in the selected period.");
    return out;
  }

  return {
    THRESHOLDS, aggregate, dailySeries, filterRecords, detectAnomalies,
    splitPeriods, releaseGates, buildInsights, groupBy, suiteName, round,
  };
})();
