import { listRegistrationForms, getRegistrationForm } from "../services/form-service.js";
import { getAllSectors, getAllUnits } from "../services/org-service.js";
import { getFormAggregateSummary, syncFormAggregates } from "../services/submission-service.js";
import { esc, formatDate, showToast, renderLoading, renderError } from "../core/ui.js";

export async function renderAnalytics(container, params = {}) {
  renderLoading(container, "Loading registration analytics...");

  try {
    const [forms, sectors, units] = await Promise.all([
      listRegistrationForms(),
      getAllSectors(),
      getAllUnits(),
    ]);

    if (forms.length === 0) {
      container.innerHTML = `<div class="card p-4 text-center text-muted">No registration forms found.</div>`;
      return;
    }

    let selectedFormId = params.formId || forms[0].id;
    let summary = await getFormAggregateSummary(selectedFormId);
    if (!summary) {
      summary = await syncFormAggregates(selectedFormId);
    }

    const render = async () => {
      const form = await getRegistrationForm(selectedFormId);
      const sectorRows = sectors
        .map((s) => ({ name: s.name, count: summary?.bySector?.[s.id] || 0 }))
        .filter((r) => r.count > 0)
        .sort((a, b) => b.count - a.count);

      const unitRows = units
        .map((u) => ({
          name: u.name,
          sectorName: sectors.find((s) => s.id === u.sectorId)?.name || u.sectorName || "",
          count: summary?.byUnit?.[u.id] || 0,
        }))
        .filter((r) => r.count > 0)
        .sort((a, b) => b.count - a.count);

      const classEntries = Object.entries(summary?.byClass || {}).sort((a, b) => b[1] - a[1]);

      container.innerHTML = `
        <div class="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
          <div>
            <h1 class="h4 fw-bold mb-1">Registration Analytics</h1>
            <p class="text-muted small mb-0">
              Aggregate breakdown (Last synced: ${summary?.lastSyncedAt ? formatDate(summary.lastSyncedAt) : "Live"})
            </p>
          </div>
          <div class="d-flex flex-wrap align-items-center gap-2 w-100 w-lg-auto">
            <select class="form-select form-select-sm flex-grow-1 flex-lg-grow-0" id="ana-form-select" style="min-width: 140px;">
              ${forms
                .map(
                  (f) =>
                    `<option value="${esc(f.id)}" ${f.id === selectedFormId ? "selected" : ""}>${esc(f.title)}</option>`
                )
                .join("")}
            </select>
            <button class="btn btn-primary btn-sm text-nowrap" id="ana-sync-btn">Sync Live Shards</button>
          </div>
        </div>

        <div class="row g-3 mb-4">
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Total Registrations</div>
              <div class="stat-card-value">${Number(summary?.total || 0)}</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Approved</div>
              <div class="stat-card-value text-success">${Number(summary?.byStatus?.approved || 0)}</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Pending</div>
              <div class="stat-card-value text-warning">${Number(summary?.byStatus?.pending || 0)}</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Rejected</div>
              <div class="stat-card-value text-danger">${Number(summary?.byStatus?.rejected || 0)}</div>
            </div>
          </div>
        </div>

        <div class="row g-4">
          <div class="col-lg-6">
            <div class="card h-100">
              <div class="card-header bg-white py-3">
                <h2 class="h6 fw-bold mb-0">Sector-wise Registrations</h2>
              </div>
              <div class="table-responsive">
                <table class="table table-sm align-middle mb-0">
                  <thead><tr><th style="width: 60px;">Sl. No.</th><th>Sector</th><th class="text-end">Count</th></tr></thead>
                  <tbody>
                    ${
                      sectorRows.length === 0
                        ? `<tr><td colspan="3" class="text-center text-muted py-3">No registrations yet.</td></tr>`
                        : sectorRows
                            .map((r, idx) => `<tr><td class="text-muted small">${idx + 1}</td><td>${esc(r.name)}</td><td class="text-end fw-semibold">${r.count}</td></tr>`)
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
                <h2 class="h6 fw-bold mb-0">Unit-wise Registrations</h2>
              </div>
              <div class="table-responsive" style="max-height: 360px; overflow-y: auto;">
                <table class="table table-sm align-middle mb-0">
                  <thead><tr><th style="width: 60px;">Sl. No.</th><th>Unit</th><th>Sector</th><th class="text-end">Count</th></tr></thead>
                  <tbody>
                    ${
                      unitRows.length === 0
                        ? `<tr><td colspan="4" class="text-center text-muted py-3">No registrations yet.</td></tr>`
                        : unitRows
                            .map(
                              (r, idx) =>
                                `<tr><td class="text-muted small">${idx + 1}</td><td>${esc(r.name)}</td><td class="small text-muted">${esc(r.sectorName)}</td><td class="text-end fw-semibold">${r.count}</td></tr>`
                            )
                            .join("")
                    }
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          ${
            classEntries.length > 0
              ? `
            <div class="col-12">
              <div class="card">
                <div class="card-header bg-white py-3">
                  <h2 class="h6 fw-bold mb-0">Class / Category-wise Count (${esc(form?.title || "")})</h2>
                </div>
                <div class="table-responsive">
                  <table class="table table-sm align-middle mb-0">
                    <thead><tr><th style="width: 60px;">Sl. No.</th><th>Class / Category</th><th class="text-end">Count</th></tr></thead>
                    <tbody>
                      ${classEntries
                        .map(([k, v], idx) => `<tr><td class="text-muted small">${idx + 1}</td><td>${esc(k)}</td><td class="text-end fw-semibold">${v}</td></tr>`)
                        .join("")}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          `
              : ""
          }
        </div>
      `;

      document.getElementById("ana-form-select")?.addEventListener("change", async (e) => {
        selectedFormId = e.target.value;
        summary = (await getFormAggregateSummary(selectedFormId)) || (await syncFormAggregates(selectedFormId));
        render();
      });

      document.getElementById("ana-sync-btn")?.addEventListener("click", async (e) => {
        e.target.disabled = true;
        try {
          summary = await syncFormAggregates(selectedFormId, Boolean(e.shiftKey));
          showToast(e.shiftKey ? "Full resync completed." : "Analytics synced with latest changes.");
          render();
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          e.target.disabled = false;
        }
      });
    };

    await render();
  } catch (err) {
    renderError(container, err.message || "Failed to load analytics.");
  }
}
