// Chart.js builders (Chart is global, loaded by the vendor/ <script> in index.html).
// Charts are container-sized and responsive (maintainAspectRatio:false).

const PALETTE = [
  "#1a73e8", "#34a853", "#fb8c00", "#8e24aa", "#e53935",
  "#00897b", "#f9a825", "#6d4c41", "#3949ab", "#00acc1", "#7cb342",
];

const instances = {};

function reset(key, canvas) {
  if (instances[key]) instances[key].destroy();
  delete instances[key];
  const Chart = window.Chart;
  // Chart.js didn't load: say so in the chart's place, keep the rest of the tab.
  if (!Chart) canvas.parentElement.innerHTML = `<div class="empty">Chart unavailable</div>`;
  return { Chart };
}

// rows: flat transactions (already filtered). Donut of spend by category.
export function donutByCategory(canvas, rows) {
  const { Chart } = reset("donut", canvas);
  const totals = {};
  for (const t of rows) {
    const amt = Number(t.amount) || 0;
    if (amt >= 0) continue; // spend only
    const cat = t.category || t.merchant_category || "Uncategorized";
    totals[cat] = (totals[cat] || 0) + Math.abs(amt);
  }
  const labels = Object.keys(totals).sort((a, b) => totals[b] - totals[a]);
  const data = labels.map((l) => Math.round(totals[l] * 100) / 100);

  if (Chart) instances.donut = new Chart(canvas, {
    type: "doughnut",
    data: {
      labels,
      datasets: [{ data, backgroundColor: labels.map((_, i) => PALETTE[i % PALETTE.length]) }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: {
          callbacks: {
            label: (c) => `${c.label}: RM ${c.parsed.toLocaleString("en-MY", { minimumFractionDigits: 2 })}`,
          },
        },
      },
    },
  });
  return labels.length;
}

// Bar chart of a positive monthly series for the last `months` months.
// rows: transactions (already filtered to the relevant tag). Sums positive
// amounts per month. Returns nothing; sized to its container.
export function monthlyBars(canvas, rows, months = 6, color = "#34a853") {
  const { Chart } = reset("bars", canvas);
  const now = new Date();
  const keys = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  const totals = Object.fromEntries(keys.map((k) => [k, 0]));
  for (const t of rows) {
    const amt = Number(t.amount) || 0;
    if (amt <= 0) continue;
    const key = (t.posting_date || t.transaction_date || "").slice(0, 7);
    if (key in totals) totals[key] += amt;
  }
  const labels = keys.map((k) => {
    const [y, m] = k.split("-");
    return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
  });
  if (Chart) instances.bars = new Chart(canvas, {
    type: "bar",
    data: { labels, datasets: [{ data: keys.map((k) => Math.round(totals[k] * 100) / 100), backgroundColor: color, borderRadius: 6 }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => `RM ${c.parsed.y.toLocaleString("en-MY", { minimumFractionDigits: 2 })}` } },
      },
      scales: { y: { beginAtZero: true, ticks: { callback: (v) => "RM " + Number(v).toLocaleString("en-MY") } } },
    },
  });
}

// Line of total spend per month for the last `months` months.
export function lineByMonth(canvas, rows, months = 6) {
  const { Chart } = reset("line", canvas);

  // Build the trailing month buckets ending at the current month.
  const now = new Date();
  const keys = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  const totals = Object.fromEntries(keys.map((k) => [k, 0]));
  for (const t of rows) {
    const amt = Number(t.amount) || 0;
    if (amt >= 0) continue;
    const date = t.posting_date || t.transaction_date || "";
    const key = date.slice(0, 7);
    if (key in totals) totals[key] += Math.abs(amt);
  }
  const labels = keys.map((k) => {
    const [y, m] = k.split("-");
    return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
  });

  if (Chart) instances.line = new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: "Spend",
        data: keys.map((k) => Math.round(totals[k] * 100) / 100),
        borderColor: "#1a73e8",
        backgroundColor: "rgba(26,115,232,0.12)",
        fill: true,
        tension: 0.3,
        pointRadius: 3,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: {
          beginAtZero: true,
          ticks: { callback: (v) => "RM " + Number(v).toLocaleString("en-MY") },
        },
      },
    },
  });
}

// Instalment trend: stacked Instalment / Balance Transfer bars per statement
// month. `s` = { keys, inst[], bt[], projected[] } (projected months are drawn
// faded). The tooltip footer carries the month-on-month change of the total.
export function instalmentTrend(canvas, s) {
  const { Chart } = reset("inst", canvas);
  const labels = s.keys.map((k) => {
    const [y, m] = k.split("-");
    const l = new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
    return s.projected[s.keys.indexOf(k)] ? `${l}*` : l;
  });
  const fade = (hex, i) => (s.projected[i] ? hex + "55" : hex);
  const totals = s.keys.map((_, i) => s.inst[i] + s.bt[i]);
  const rm = (v) => "RM " + Number(v).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (Chart) instances.inst = new Chart(canvas, {
    type: "bar",
    data: {
      labels,
      datasets: [
        { label: "Instalment", data: s.inst, backgroundColor: s.keys.map((_, i) => fade("#8e24aa", i)), borderRadius: 4, stack: "a" },
        { label: "Balance Transfer", data: s.bt, backgroundColor: s.keys.map((_, i) => fade("#f9a825", i)), borderRadius: 4, stack: "a" },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: {
          callbacks: {
            label: (c) => `${c.dataset.label}: ${rm(c.parsed.y)}`,
            footer: (items) => {
              const i = items[0].dataIndex;
              const lines = [`Total: ${rm(totals[i])}${s.projected[i] ? " (projected)" : ""}`];
              if (i > 0) {
                const d = totals[i] - totals[i - 1];
                const pct = totals[i - 1] ? ` (${d >= 0 ? "+" : ""}${((d / totals[i - 1]) * 100).toFixed(0)}%)` : "";
                lines.push(`vs prev month: ${d >= 0 ? "+" : "−"}${rm(Math.abs(d))}${pct}`);
              }
              return lines;
            },
          },
        },
      },
      scales: {
        x: { stacked: true },
        y: { stacked: true, beginAtZero: true, ticks: { callback: (v) => "RM " + Number(v).toLocaleString("en-MY") } },
      },
    },
  });
}
