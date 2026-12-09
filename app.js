/**
 * app.js - Wires filters, computes the view model, and renders the DOM.
 * All text is inserted with textContent (never innerHTML) to avoid injection.
 */
const App = (() => {
  const PERIODS = [
    { value: 7, label: "Last 7 days" },
    { value: 14, label: "Last 14 days" },
    { value: 30, label: "Last 30 days" },
    { value: CIData.DAYS, label: `All data (${CIData.DAYS} days)` },
  ];
  const DEFAULTS = { suite: "all", type: "all", days: 30 };

  const allRecords = CIData.generate();
  const state = { ...DEFAULTS };
  const $ = (id) => document.getElementById(id);

  /* ---------- DOM helpers ---------- */
  function el(tag, { text = "", className = "" } = {}, children = []) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    children.forEach((c) => node.appendChild(c));
    return node;
  }
  const clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); };

  function fillSelect(select, options, selected) {
    clear(select);
    options.forEach(({ value, label }) => {
      const opt = el("option", { text: label });
      opt.value = value;
      select.appendChild(opt);
    });
    select.value = selected;
  }

  /* ---------- view model ---------- */
  function buildModel() {
    const records = Metrics.filterRecords(allRecords, state);
    const fullDaily = Metrics.dailySeries(records);                 // anomalies need history before the window
    const allAnomalies = Metrics.detectAnomalies(fullDaily);

    const { current, previous } = Metrics.splitPeriods(fullDaily, state.days);
    const firstDate = current[0].date;
    const periodRecords = records.filter((r) => r.date >= firstDate);
    const anomalies = allAnomalies.filter((a) => a.date >= firstDate);

    const kpi = { ...Metrics.aggregate(periodRecords), days: current.length };
    const prevKpi = previous
      ? { ...Metrics.aggregate(records.filter((r) =>
          r.date >= previous[0].date && r.date <= previous[previous.length - 1].date)), days: previous.length }
      : null;

    const bySuite = [...Metrics.groupBy(periodRecords, (r) => r.suite)].map(([id, rows]) =>
      ({ id, name: Metrics.suiteName[id], ...Metrics.aggregate(rows) }));
    const defectsByType = [...Metrics.groupBy(periodRecords, (r) => r.type)].map(([t, rows]) =>
      ({ type: t, label: CIData.TYPES[t].label, defects: Metrics.aggregate(rows).defects }));

    return { records: periodRecords, daily: current, anomalies, kpi, prevKpi, bySuite, defectsByType, totals: kpi };
  }

  /* ---------- renderers ---------- */
  function renderKpis({ kpi, prevKpi }) {
    // `better` = is higher good? `pct` = show a % change; those cards compare per-day averages
    // so periods of different length (e.g. 30 vs 15 days) stay comparable.
    const cards = [
      { label: "Pass rate", value: `${kpi.passRate.toFixed(2)}%`, now: kpi.passRate, prev: prevKpi?.passRate, better: true, unit: " pts" },
      { label: "Defect density", value: `${kpi.defectDensity.toFixed(2)} /KLOC`, now: kpi.defectDensity / kpi.days, prev: prevKpi && prevKpi.defectDensity / prevKpi.days, better: false, unit: "", pct: true },
      { label: "Execution time", value: `${Math.round(kpi.durationMin).toLocaleString()} min`, now: kpi.durationMin / kpi.days, prev: prevKpi && prevKpi.durationMin / prevKpi.days, better: false, unit: " min", pct: true },
      { label: "Code coverage", value: `${kpi.coverage.toFixed(1)}%`, now: kpi.coverage, prev: prevKpi?.coverage, better: true, unit: " pts" },
      { label: "Tests run", value: kpi.run.toLocaleString(), now: kpi.run / kpi.days, prev: prevKpi && prevKpi.run / prevKpi.days, better: true, unit: "", pct: true, neutral: true },
      { label: "Defects found", value: kpi.defects.toLocaleString(), now: kpi.defects / kpi.days, prev: prevKpi && prevKpi.defects / prevKpi.days, better: false, unit: "", pct: true },
    ];

    const box = $("kpis");
    clear(box);
    cards.forEach((c) => {
      let deltaText = "no previous period";
      let cls = "kpi-delta";
      if (c.prev !== undefined && c.prev !== null) {
        const diff = c.pct ? ((c.now - c.prev) / c.prev) * 100 : c.now - c.prev;
        const arrow = diff >= 0 ? "▲" : "▼";
        deltaText = `${arrow} ${Math.abs(diff).toFixed(c.pct ? 1 : 2)}${c.pct ? "%" : c.unit} vs previous period${c.pct ? " (per day)" : ""}`;
        if (!c.neutral && Math.abs(diff) > 0.005) cls += (diff > 0) === c.better ? " good" : " bad";
      }
      box.appendChild(el("article", { className: "card" }, [
        el("div", { text: c.label, className: "kpi-label" }),
        el("div", { text: c.value, className: "kpi-value" }),
        el("div", { text: deltaText, className: cls }),
      ]));
    });
  }

  function renderList(id, items, build) {
    const list = $(id);
    clear(list);
    items.forEach((item) => list.appendChild(build(item)));
  }

  function renderSummary({ kpi, prevKpi, daily, records, anomalies }) {
    renderList("insights", Metrics.buildInsights({ kpi, prevKpi, daily, records, filters: state, anomalies }),
      (text) => el("li", { text }));

    $("anomaly-count").textContent = anomalies.length || "";
    const shown = anomalies.slice(0, 8);
    const items = shown.length ? shown : [null];
    renderList("anomalies", items, (a) => {
      if (!a) return el("li", { text: "No anomalies in this period." });
      const dir = a.delta > 0 ? "up" : "down";
      return el("li", {}, [
        el("span", { text: a.severity.toUpperCase(), className: `tag ${a.severity}` }),
        el("span", { text: `${a.date}: ${a.label} ${dir} to ${Metrics.round(a.value)}${a.unit} (baseline ${Metrics.round(a.baseline)}${a.unit})` }),
      ]);
    });

    const allAnomalies = Metrics.detectAnomalies(Metrics.dailySeries(Metrics.filterRecords(allRecords, state)));
    const gates = Metrics.releaseGates(kpi, allAnomalies, daily[daily.length - 1].date);
    renderList("gates", gates, (g) => el("li", { text: g.text, className: g.ok ? "gate-pass" : "gate-fail" }));

    const failed = gates.filter((g) => !g.ok).length;
    const badge = $("readiness-badge");
    badge.textContent = failed === 0 ? "RELEASE READY" : failed === 1 ? "AT RISK" : "NOT READY";
    badge.className = `badge ${failed === 0 ? "good" : failed === 1 ? "warn" : "bad"}`;
  }

  function renderTable({ records }) {
    const table = $("suite-table");
    clear(table);
    const headers = ["Suite", "Tests run", "Pass rate", "Failed", "Defects", "Density (/KLOC)", "Time (min)", "Coverage", "Status"];
    table.appendChild(el("thead", {}, [el("tr", {}, headers.map((h) => el("th", { text: h })))]));

    const body = el("tbody");
    [...Metrics.groupBy(records, (r) => r.suite)].forEach(([id, rows]) => {
      const a = Metrics.aggregate(rows);
      const healthy = a.passRate >= Metrics.THRESHOLDS.passRate;
      body.appendChild(el("tr", {}, [
        el("td", { text: Metrics.suiteName[id] }),
        el("td", { text: a.run.toLocaleString() }),
        el("td", { text: `${a.passRate.toFixed(2)}%` }),
        el("td", { text: a.failed.toLocaleString() }),
        el("td", { text: String(a.defects) }),
        el("td", { text: a.defectDensity.toFixed(2) }),
        el("td", { text: Math.round(a.durationMin).toLocaleString() }),
        el("td", { text: `${a.coverage.toFixed(1)}%` }),
        el("td", { text: healthy ? "Healthy" : "Needs attention", className: healthy ? "good" : "bad" }),
      ]));
    });
    table.appendChild(body);
  }

  function render() {
    const model = buildModel();
    $("data-range").textContent =
      `Simulated CI data · ${model.daily[0].date} to ${model.daily[model.daily.length - 1].date} (${model.daily.length} days)`;
    renderKpis(model);
    renderSummary(model);
    Charts.update({ ...model, bySuite: model.bySuite });
    renderTable(model);
  }

  /* ---------- setup ---------- */
  function syncControls() {
    $("filter-suite").value = state.suite;
    $("filter-type").value = state.type;
    $("filter-period").value = String(state.days);
  }

  function init() {
    fillSelect($("filter-suite"), [{ value: "all", label: "All suites" },
      ...CIData.SUITES.map((s) => ({ value: s.id, label: s.name }))], state.suite);
    fillSelect($("filter-type"), [{ value: "all", label: "All types" },
      ...Object.entries(CIData.TYPES).map(([v, t]) => ({ value: v, label: t.label }))], state.type);
    fillSelect($("filter-period"), PERIODS.map((p) => ({ value: String(p.value), label: p.label })), String(state.days));

    $("filter-suite").addEventListener("change", (e) => { state.suite = e.target.value; render(); });
    $("filter-type").addEventListener("change", (e) => { state.type = e.target.value; render(); });
    $("filter-period").addEventListener("change", (e) => { state.days = Number(e.target.value); render(); });
    $("btn-reset").addEventListener("click", () => { Object.assign(state, DEFAULTS); syncControls(); render(); });

    Charts.init();
    render();
  }

  return { init };
})();

document.addEventListener("DOMContentLoaded", App.init);
