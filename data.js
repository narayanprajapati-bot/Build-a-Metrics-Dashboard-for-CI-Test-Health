/**
 * data.js - Simulated CI pipeline data.
 *
 * Produces one record per (day x suite x test type) using a seeded random
 * generator, so the dataset is identical on every page load. A few incidents
 * are injected deliberately so the anomaly detector has something to find.
 */
const CIData = (() => {
  const DAYS = 45;
  const START_DATE = Date.UTC(2026, 9, 26); // 26 Oct 2026

  const SUITES = [
    { id: "auth",     name: "Auth Service",  kloc: 12.4 },
    { id: "payments", name: "Payments API",  kloc: 18.7 },
    { id: "catalog",  name: "Catalog",       kloc: 15.2 },
    { id: "checkout", name: "Checkout UI",   kloc: 22.1 },
  ];

  // Per-type behaviour: tests per run, base failure rate, seconds per test, base coverage.
  const TYPES = {
    unit:        { label: "Unit",        tests: 420, failRate: 0.012, secPerTest: 0.08, coverage: 86 },
    integration: { label: "Integration", tests: 95,  failRate: 0.030, secPerTest: 0.90, coverage: 72 },
    system:      { label: "System",      tests: 32,  failRate: 0.050, secPerTest: 4.50, coverage: 58 },
  };

  // Injected incidents (dayIndex is 0-based from START_DATE).
  const INCIDENTS = [
    { day: 17, suite: "payments", types: ["integration", "system"], failMult: 12 },  // bad merge
    { day: 25, suite: "catalog",  types: ["unit", "integration", "system"], coverageDrop: 9 }, // untested code
    { day: 32, suite: "checkout", types: ["unit", "integration", "system"], failMult: 7 },     // defect spike
    { day: 39, suite: "*",        types: ["unit", "integration", "system"], durationMult: 2.6 }, // slow CI runners
  ];

  /** Small, fast, seedable PRNG (mulberry32). */
  function createRandom(seed) {
    let a = seed >>> 0;
    return function () {
      a += 0x6d2b79f5;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const toISODate = (ms) => new Date(ms).toISOString().slice(0, 10);

  function findIncident(day, suiteId, type) {
    return INCIDENTS.find(
      (i) => i.day === day && (i.suite === "*" || i.suite === suiteId) && i.types.includes(type)
    ) || {};
  }

  function generate() {
    const rand = createRandom(20261026);
    const records = [];

    for (let day = 0; day < DAYS; day++) {
      const date = toISODate(START_DATE + day * 86400000);

      SUITES.forEach((suite, suiteIdx) => {
        Object.entries(TYPES).forEach(([type, cfg]) => {
          const incident = findIncident(day, suite.id, type);

          const run = Math.round(cfg.tests * (0.95 + rand() * 0.1) * (1 + suiteIdx * 0.08));
          const skipped = Math.round(run * (0.01 + rand() * 0.02));
          const executed = run - skipped;

          const failRate = Math.min(0.9, cfg.failRate * (0.6 + rand() * 0.8) * (incident.failMult || 1));
          const failed = Math.min(executed, Math.round(executed * failRate));
          const passed = executed - failed;

          const defects = Math.round(failed * (0.25 + rand() * 0.2));
          const durationSec = Math.round(
            executed * cfg.secPerTest * (0.9 + rand() * 0.2) * (incident.durationMult || 1)
          );

          // Coverage creeps up ~0.05 pt/day with noise; incidents can knock it down.
          const trend = day * 0.05;
          const coverage = +(cfg.coverage + suiteIdx * 0.8 + trend + (rand() - 0.5) * 1.2
            - (incident.coverageDrop || 0)).toFixed(1);

          records.push({ date, suite: suite.id, type, run, passed, failed, skipped, defects, durationSec, coverage });
        });
      });
    }
    return records;
  }

  return { SUITES, TYPES, DAYS, generate };
})();
