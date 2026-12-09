/**
 * charts.js - Creates the Chart.js charts once and updates them in place.
 */
const Charts = (() => {
  const COLORS = {
    blue: "#2563eb", green: "#16a34a", red: "#dc2626", amber: "#d97706",
    purple: "#7c3aed", grey: "#9ca3af", teal: "#0d9488",
  };
  const charts = {};

  const baseOptions = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: { legend: { position: "bottom", labels: { boxWidth: 12 } } },
  };

  const cartesian = (yTitle, extra = {}) => ({
    ...baseOptions,
    scales: {
      x: { ticks: { maxTicksLimit: 10 } },
      y: { title: { display: !!yTitle, text: yTitle }, ...extra },
    },
  });

  function make(id, type, options) {
    charts[id] = new Chart(document.getElementById(id), {
      type, data: { labels: [], datasets: [] }, options,
    });
  }

  function init() {
    make("chart-passrate", "line", cartesian("Pass rate (%)"));
    make("chart-coverage", "line", cartesian("Coverage (%)"));
    make("chart-duration", "line", cartesian("Minutes"));
    make("chart-defects", "bar", cartesian("Defects", { beginAtZero: true, ticks: { precision: 0 } }));
    make("chart-suites", "bar", cartesian("Pass rate (%)"));
    make("chart-results", "pie", baseOptions);
    make("chart-types", "pie", baseOptions);
  }

  /** Replace a chart's data and redraw. */
  function set(id, labels, datasets) {
    const chart = charts[id];
    chart.data.labels = labels;
    chart.data.datasets = datasets;
    chart.update();
  }

  const lineSet = (label, data, color, extra = {}) => ({
    label, data, borderColor: color, backgroundColor: color + "22",
    tension: 0.3, fill: true, pointRadius: 2, ...extra,
  });

  /** Update every chart from the current view model. */
  function update({ daily, anomalies, bySuite, totals, defectsByType }) {
    const labels = daily.map((d) => d.date.slice(5)); // MM-DD
    const flagged = new Set(anomalies.filter((a) => a.key === "passRate").map((a) => a.date));
    const isFlag = (d) => flagged.has(d.date);

    set("chart-passrate", labels, [
      lineSet("Pass rate", daily.map((d) => +d.passRate.toFixed(2)), COLORS.blue, {
        pointBackgroundColor: daily.map((d) => (isFlag(d) ? COLORS.red : COLORS.blue)),
        pointRadius: daily.map((d) => (isFlag(d) ? 6 : 2)),
      }),
      { label: `Target (${Metrics.THRESHOLDS.passRate}%)`, data: daily.map(() => Metrics.THRESHOLDS.passRate),
        borderColor: COLORS.grey, borderDash: [6, 4], pointRadius: 0, fill: false },
    ]);

    set("chart-coverage", labels, [
      lineSet("Coverage", daily.map((d) => +d.coverage.toFixed(1)), COLORS.green),
    ]);
    set("chart-duration", labels, [
      lineSet("Execution time", daily.map((d) => +d.durationMin.toFixed(1)), COLORS.purple),
    ]);
    set("chart-defects", labels, [{
      label: "Defects", data: daily.map((d) => d.defects),
      backgroundColor: daily.map((d) =>
        anomalies.some((a) => a.key === "defects" && a.date === d.date) ? COLORS.red : COLORS.amber),
    }]);
    // Bars normally start at zero; zoom the axis so small differences between suites are visible.
    const rates = bySuite.map((s) => s.passRate);
    charts["chart-suites"].options.scales.y.min = Math.floor(Math.min(...rates) - 1);
    charts["chart-suites"].options.scales.y.max = 100;
    set("chart-suites", bySuite.map((s) => s.name), [{
      label: "Pass rate (%) - axis zoomed", data: rates.map((r) => +r.toFixed(2)), backgroundColor: COLORS.teal,
    }]);

    set("chart-results", ["Passed", "Failed", "Skipped"], [{
      data: [totals.passed, totals.failed, totals.skipped],
      backgroundColor: [COLORS.green, COLORS.red, COLORS.grey],
    }]);
    set("chart-types", defectsByType.map((t) => t.label), [{
      data: defectsByType.map((t) => t.defects),
      backgroundColor: [COLORS.blue, COLORS.amber, COLORS.purple],
    }]);
  }

  return { init, update };
})();
