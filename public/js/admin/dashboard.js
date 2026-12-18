import { getAllSectors, getAllUnits, ensureDivisionExists } from "../services/org-service.js";
import { esc, renderLoading, renderError } from "../core/ui.js";

let sectorChartInstance = null;

export async function renderDashboard(container, navigate) {
  renderLoading(container, "Loading dashboard...");

  try {
    const [, sectors, units] = await Promise.all([
      ensureDivisionExists(),
      getAllSectors(),
      getAllUnits(),
    ]);

    const activeSectors = sectors.filter((s) => s.active !== false);
    const activeUnits = units.filter((u) => u.active !== false);

    // Count units per sector
    const unitCountBySector = new Map();
    for (const s of activeSectors) {
      unitCountBySector.set(s.id, 0);
    }
    for (const u of activeUnits) {
      if (unitCountBySector.has(u.sectorId)) {
        unitCountBySector.set(u.sectorId, unitCountBySector.get(u.sectorId) + 1);
      }
    }

    const sectorStats = activeSectors.map((s) => ({
      id: s.id,
      name: s.name,
      unitCount: unitCountBySector.get(s.id) || 0,
    }));

    container.innerHTML = `
      <div class="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <div>
          <h1 class="h4 fw-bold mb-1">Dashboard Overview</h1>
          <p class="text-muted small mb-0">Badiyadukka Division — Live Organizational Statistics</p>
        </div>
        <button class="btn btn-sm btn-outline-secondary" id="dash-refresh-btn">Refresh Data</button>
      </div>

      <div class="row g-3 mb-4">
        <div class="col-6 col-md-4 col-lg-3">
          <div class="card stat-card">
            <div class="d-flex justify-content-between align-items-start mb-2">
              <div class="stat-card-label">Total Sectors</div>
              <span class="stat-icon-badge">S</span>
            </div>
            <div class="stat-card-value">${activeSectors.length}</div>
            <div class="small text-muted mt-1">${sectors.length} total (${sectors.length - activeSectors.length} inactive)</div>
          </div>
        </div>
        <div class="col-6 col-md-4 col-lg-3">
          <div class="card stat-card">
            <div class="d-flex justify-content-between align-items-start mb-2">
              <div class="stat-card-label">Total Units</div>
              <span class="stat-icon-badge">U</span>
            </div>
            <div class="stat-card-value">${activeUnits.length}</div>
            <div class="small text-muted mt-1">${units.length} total (${units.length - activeUnits.length} inactive)</div>
          </div>
        </div>
      </div>

      <div class="row g-4">
        <div class="col-lg-6">
          <div class="card h-100">
            <div class="card-header bg-white py-3">
              <h2 class="h6 fw-bold mb-0">Sector-wise Unit Statistics</h2>
            </div>
            <div class="table-responsive">
              <table class="table table-hover align-middle mb-0">
                <thead>
                  <tr>
                    <th style="width: 68px;">Sl. No.</th>
                    <th>Sector Name</th>
                    <th class="text-end">Number of Units</th>
                    <th class="text-end">Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    sectorStats.length === 0
                      ? `<tr><td colspan="4" class="text-center text-muted py-4">No active sectors found.</td></tr>`
                      : sectorStats
                          .map(
                            (s, idx) => `
                      <tr>
                        <td class="text-muted small fw-semibold">${idx + 1}</td>
                        <td class="fw-medium">${esc(s.name)}</td>
                        <td class="text-end fw-semibold">${s.unitCount}</td>
                        <td class="text-end">
                          <button class="btn btn-sm btn-outline-primary view-sector-units" data-sector-id="${esc(s.id)}">
                            View Units
                          </button>
                        </td>
                      </tr>
                    `
                          )
                          .join("")
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div class="col-lg-6">
          <div class="card h-100">
            <div class="card-header bg-white py-3">
              <h2 class="h6 fw-bold mb-0">Units per Sector</h2>
            </div>
            <div class="card-body">
              ${
                sectorStats.length === 0
                  ? `<div class="text-center text-muted py-5">Add sectors and units to view the chart.</div>`
                  : `<div class="chart-container"><canvas id="sectorUnitsChart"></canvas></div>`
              }
            </div>
          </div>
        </div>
      </div>
    `;

    document.getElementById("dash-refresh-btn")?.addEventListener("click", async (e) => {
      const fullResync = Boolean(e.shiftKey);
      await Promise.all([getAllSectors(true, fullResync), getAllUnits(true, fullResync)]);
      renderDashboard(container, navigate);
    });

    container.querySelectorAll(".view-sector-units").forEach((btn) => {
      btn.addEventListener("click", () => {
        navigate("organizations", { sectorId: btn.dataset.sectorId });
      });
    });

    if (sectorStats.length > 0) {
      await renderSectorChart(sectorStats);
    }
  } catch (err) {
    renderError(container, err.message || "Failed to load dashboard.");
  }
}

async function renderSectorChart(sectorStats) {
  const canvas = document.getElementById("sectorUnitsChart");
  if (!canvas) return;

  if (!window.Chart) {
    await import("https://cdn.jsdelivr.net/npm/chart.js@4.4.3/dist/chart.umd.min.js");
  }

  if (sectorChartInstance) {
    sectorChartInstance.destroy();
  }

  const barPalette = [
    "#7c3aed",
    "#2563eb",
    "#059669",
    "#d97706",
    "#e11d48",
    "#0891b2",
    "#4f46e5",
    "#16a34a",
    "#ea580c",
    "#9333ea",
  ];
  const hoverPalette = [
    "#6d28d9",
    "#1d4ed8",
    "#047857",
    "#b45309",
    "#be123c",
    "#0e7490",
    "#4338ca",
    "#15803d",
    "#c2410c",
    "#7e22ce",
  ];

  sectorChartInstance = new window.Chart(canvas, {
    type: "bar",
    data: {
      labels: sectorStats.map((s) => s.name),
      datasets: [
        {
          label: "Units",
          data: sectorStats.map((s) => s.unitCount),
          backgroundColor: sectorStats.map((_, i) => barPalette[i % barPalette.length]),
          hoverBackgroundColor: sectorStats.map((_, i) => hoverPalette[i % hoverPalette.length]),
          borderRadius: 6,
          maxBarThickness: 42,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: { precision: 0 },
          grid: { color: "#e2e8f0" },
        },
        x: {
          grid: { display: false },
        },
      },
    },
  });
}
