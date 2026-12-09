/**
 * Chart helpers using Chart.js
 */

const CHART_COLORS = {
  accent: '#2AABEE',
  purple: '#a78bfa',
  green: '#4ade80',
  orange: '#fbbf24',
  red: '#f87171',
  muted: 'rgba(160, 170, 180, 0.35)',
  grid: 'rgba(255,255,255,0.06)',
};

const defaultOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      backgroundColor: '#1e2a36',
      titleColor: '#f5f5f5',
      bodyColor: '#a0aab4',
      borderColor: 'rgba(255,255,255,0.08)',
      borderWidth: 1,
      padding: 10,
      cornerRadius: 8,
    },
  },
  scales: {
    x: {
      grid: { color: CHART_COLORS.grid },
      ticks: { color: '#6b7a88', font: { size: 11 } },
    },
    y: {
      grid: { color: CHART_COLORS.grid },
      ticks: { color: '#6b7a88', font: { size: 11 } },
      beginAtZero: true,
    },
  },
};

let charts = {};

function destroyChart(id) {
  if (charts[id]) {
    charts[id].destroy();
    delete charts[id];
  }
}

function renderHourlyChart(canvasId, byHour) {
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return;

  charts[canvasId] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`),
      datasets: [{
        data: byHour,
        backgroundColor: CHART_COLORS.accent,
        borderRadius: 4,
        borderSkipped: false,
      }],
    },
    options: {
      ...defaultOptions,
      plugins: {
        ...defaultOptions.plugins,
        title: { display: false },
      },
    },
  });
}

function renderDowChart(canvasId, byDow) {
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return;

  const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // Shift so Monday is first for many locales
  const ordered = [byDow[1], byDow[2], byDow[3], byDow[4], byDow[5], byDow[6], byDow[0]];
  const orderedLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  charts[canvasId] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: orderedLabels,
      datasets: [{
        data: ordered,
        backgroundColor: CHART_COLORS.purple,
        borderRadius: 4,
        borderSkipped: false,
      }],
    },
    options: defaultOptions,
  });
}

function renderDailyChart(canvasId, daily) {
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return;

  // Limit to last 90 points for readability
  const data = daily.slice(-90);

  charts[canvasId] = new Chart(ctx, {
    type: 'line',
    data: {
      labels: data.map(d => d.date),
      datasets: [{
        data: data.map(d => d.count),
        borderColor: CHART_COLORS.accent,
        backgroundColor: 'rgba(42, 171, 238, 0.12)',
        fill: true,
        tension: 0.3,
        pointRadius: data.length > 40 ? 0 : 3,
        pointHoverRadius: 5,
        borderWidth: 2,
      }],
    },
    options: {
      ...defaultOptions,
      scales: {
        ...defaultOptions.scales,
        x: {
          ...defaultOptions.scales.x,
          ticks: {
            ...defaultOptions.scales.x.ticks,
            maxTicksLimit: 10,
            maxRotation: 0,
          },
        },
      },
    },
  });
}

function renderTypePie(canvasId, types) {
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return;

  const labels = Object.keys(types);
  const values = Object.values(types);
  const colors = [
    CHART_COLORS.accent,
    CHART_COLORS.purple,
    CHART_COLORS.green,
    CHART_COLORS.orange,
    CHART_COLORS.red,
    '#38bdf8',
    '#c084fc',
  ];

  charts[canvasId] = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: colors.slice(0, labels.length),
        borderWidth: 0,
        hoverOffset: 6,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'right',
          labels: {
            color: '#a0aab4',
            boxWidth: 12,
            padding: 12,
            font: { size: 12 },
          },
        },
        tooltip: defaultOptions.plugins.tooltip,
      },
      cutout: '62%',
    },
  });
}

function renderTopSendersChart(canvasId, topSenders) {
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return;

  const data = topSenders.slice(0, 10).reverse();

  charts[canvasId] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: data.map(s => s.name.length > 18 ? s.name.slice(0, 16) + '…' : s.name),
      datasets: [{
        data: data.map(s => s.count),
        backgroundColor: CHART_COLORS.green,
        borderRadius: 4,
        borderSkipped: false,
      }],
    },
    options: {
      ...defaultOptions,
      indexAxis: 'y',
      scales: {
        x: {
          grid: { color: CHART_COLORS.grid },
          ticks: { color: '#6b7a88', font: { size: 11 } },
          beginAtZero: true,
        },
        y: {
          grid: { display: false },
          ticks: { color: '#a0aab4', font: { size: 11 } },
        },
      },
    },
  });
}

window.TAA_Charts = {
  renderHourlyChart,
  renderDowChart,
  renderDailyChart,
  renderTypePie,
  renderTopSendersChart,
  destroyChart,
};
