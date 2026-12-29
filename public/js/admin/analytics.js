import { listRegistrationForms, getRegistrationForm } from "../services/form-service.js";
import { getAllSectors, getAllUnits } from "../services/org-service.js";
import { getFormAggregateSummary, syncFormAggregates } from "../services/submission-service.js";
import { buildCategoryCountRows, buildWhatsAppCountSummaryMessage, shareTextToWhatsApp } from "../services/excel-service.js";
import {
  resolveSelectedRegistrationId,
  setSelectedRegistrationId,
} from "../core/session-state.js";
import { esc, formatDate, showToast, renderLoading, renderError } from "../core/ui.js";

const WHATSAPP_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`;

function renderProgressAndCount(count, maxCount, isTop) {
  const pct = maxCount > 0 ? Math.round((count / maxCount) * 100) : 0;
  const pillClass = count === 0 ? "is-zero" : isTop ? "is-top" : "";
  return `
    <div class="d-flex align-items-center justify-content-end gap-2">
      <div class="analytics-progress d-none d-sm-block" style="width: 84px;">
        <div class="analytics-progress-bar" style="width: ${pct}%;"></div>
      </div>
      <span class="analytics-count-pill ${pillClass}">${String(count).padStart(2, "0")}</span>
    </div>
  `;
}

async function openWhatsAppCountShare(message) {
  const res = await shareTextToWhatsApp(message);
  if (res.mode === "clipboard") {
    showToast("Message is long — copied to clipboard with emojis intact! Paste (Ctrl+V) in WhatsApp.");
  }
}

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

    let selectedFormId = resolveSelectedRegistrationId(forms, params.formId);
    let selectedUnitSectorId = "";
    let summary = await getFormAggregateSummary(selectedFormId);
    if (!summary) {
      summary = await syncFormAggregates(selectedFormId);
    }

    const render = async () => {
      const form = await getRegistrationForm(selectedFormId);
      const formTitle = form?.title || forms.find((f) => f.id === selectedFormId)?.title || "Registration";
      const formOrgName =
        form?.settings?.organizationName ||
        form?.organizationName ||
        forms.find((f) => f.id === selectedFormId)?.settings?.organizationName ||
        "";

      const sectorRows = sectors
        .map((s) => ({ name: s.name, count: Number(summary?.bySector?.[s.id] || 0) }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

      const filteredUnits = selectedUnitSectorId
        ? units.filter((u) => u.sectorId === selectedUnitSectorId)
        : units;

      const unitRows = filteredUnits
        .map((u) => ({
          name: u.name,
          sectorName: sectors.find((s) => s.id === u.sectorId)?.name || u.sectorName || "",
          count: Number(summary?.byUnit?.[u.id] || 0),
        }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

      const categoryRows = buildCategoryCountRows(form, summary?.byClass || {});

      const maxSectorCount = sectorRows[0]?.count || 0;
      const maxUnitCount = unitRows[0]?.count || 0;
      const maxCategoryCount = categoryRows[0]?.count || 0;

      const totalCount = Number(summary?.total || 0);
      const approvedCount = Number(summary?.byStatus?.approved || 0);
      const pendingCount = Number(summary?.byStatus?.pending || 0);
      const rejectedCount = Number(summary?.byStatus?.rejected || 0);

      const selectedSectorObj = selectedUnitSectorId
        ? sectors.find((s) => s.id === selectedUnitSectorId)
        : null;

      container.innerHTML = `
        <div class="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
          <div>
            <h1 class="h4 fw-bold mb-1">Registration Analytics</h1>
            <p class="text-muted small mb-0">
              Aggregate breakdown (Last synced: ${summary?.lastSyncedAt ? formatDate(summary.lastSyncedAt) : "Live"})
            </p>
          </div>
          <div class="d-flex flex-wrap align-items-center gap-2 w-100 w-lg-auto">
            <select class="form-select form-select-sm flex-grow-1 flex-lg-grow-0" id="ana-form-select" style="min-width: 160px;">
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
            <div class="card analytics-stat-card accent-total h-100">
              <div class="d-flex justify-content-between align-items-start gap-2">
                <div>
                  <div class="stat-card-label mb-1">Total Registrations</div>
                  <div class="stat-card-value">${totalCount}</div>
                </div>
                <span class="stat-icon-badge stat-icon-info" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                </span>
              </div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card analytics-stat-card accent-approved h-100">
              <div class="d-flex justify-content-between align-items-start gap-2">
                <div>
                  <div class="stat-card-label mb-1">Approved</div>
                  <div class="stat-card-value text-success">${approvedCount}</div>
                </div>
                <span class="stat-icon-badge stat-icon-success" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
                </span>
              </div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card analytics-stat-card accent-pending h-100">
              <div class="d-flex justify-content-between align-items-start gap-2">
                <div>
                  <div class="stat-card-label mb-1">Pending</div>
                  <div class="stat-card-value text-warning">${pendingCount}</div>
                </div>
                <span class="stat-icon-badge stat-icon-warning" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                </span>
              </div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card analytics-stat-card accent-rejected h-100">
              <div class="d-flex justify-content-between align-items-start gap-2">
                <div>
                  <div class="stat-card-label mb-1">Rejected</div>
                  <div class="stat-card-value text-danger">${rejectedCount}</div>
                </div>
                <span class="stat-icon-badge stat-icon-danger" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </span>
              </div>
            </div>
          </div>
        </div>

        <div class="row g-4">
          <div class="col-lg-6">
            <div class="card analytics-card h-100">
              <div class="card-header d-flex justify-content-between align-items-center gap-2">
                <div>
                  <h2 class="h6 fw-bold mb-0">Sector-wise Registrations</h2>
                  <div class="small text-muted">${sectorRows.length} sectors</div>
                </div>
                <button
                  type="button"
                  class="btn-wa-share"
                  id="ana-wa-sector-btn"
                  title="Share Count to WhatsApp"
                  aria-label="Share Count to WhatsApp"
                >
                  ${WHATSAPP_ICON_SVG}
                </button>
              </div>
              <div class="table-responsive">
                <table class="table table-sm analytics-table align-middle mb-0">
                  <thead>
                    <tr>
                      <th style="width: 54px;">Sl.</th>
                      <th>Sector</th>
                      <th class="text-end">Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${
                      sectorRows.length === 0
                        ? `<tr><td colspan="3" class="text-center text-muted py-4">No sectors found.</td></tr>`
                        : sectorRows
                            .map(
                              (r, idx) => `
                              <tr>
                                <td class="text-muted small">${idx + 1}</td>
                                <td class="fw-medium">${esc(r.name)}</td>
                                <td class="text-end">${renderProgressAndCount(r.count, maxSectorCount, idx === 0 && r.count > 0)}</td>
                              </tr>`
                            )
                            .join("")
                    }
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div class="col-lg-6">
            <div class="card analytics-card h-100">
              <div class="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
                <div>
                  <h2 class="h6 fw-bold mb-0">Unit-wise Registrations</h2>
                  <div class="small text-muted">${unitRows.length} units${selectedSectorObj ? ` in ${esc(selectedSectorObj.name)}` : ""}</div>
                </div>
                <div class="d-flex align-items-center gap-2">
                  <select class="form-select form-select-sm" id="ana-unit-sector-filter" style="max-width: 165px;">
                    <option value="">All Sectors</option>
                    ${sectors
                      .map(
                        (s) =>
                          `<option value="${esc(s.id)}" ${s.id === selectedUnitSectorId ? "selected" : ""}>${esc(s.name)}</option>`
                      )
                      .join("")}
                  </select>
                  <button
                    type="button"
                    class="btn-wa-share"
                    id="ana-wa-unit-btn"
                    title="Share Count to WhatsApp"
                    aria-label="Share Count to WhatsApp"
                  >
                    ${WHATSAPP_ICON_SVG}
                  </button>
                </div>
              </div>
              <div class="table-responsive" style="max-height: 360px; overflow-y: auto;">
                <table class="table table-sm analytics-table align-middle mb-0">
                  <thead>
                    <tr>
                      <th style="width: 54px;">Sl.</th>
                      <th>Unit</th>
                      <th>Sector</th>
                      <th class="text-end">Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${
                      unitRows.length === 0
                        ? `<tr><td colspan="4" class="text-center text-muted py-4">No units found.</td></tr>`
                        : unitRows
                            .map(
                              (r, idx) => `
                              <tr>
                                <td class="text-muted small">${idx + 1}</td>
                                <td class="fw-medium">${esc(r.name)}</td>
                                <td class="small text-muted">${esc(r.sectorName)}</td>
                                <td class="text-end">${renderProgressAndCount(r.count, maxUnitCount, idx === 0 && r.count > 0)}</td>
                              </tr>`
                            )
                            .join("")
                    }
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          ${
            categoryRows.length > 0
              ? `
            <div class="col-12">
              <div class="card analytics-card">
                <div class="card-header d-flex justify-content-between align-items-center gap-2">
                  <div>
                    <h2 class="h6 fw-bold mb-0">Category-wise Registrations (${esc(formTitle)})</h2>
                    <div class="small text-muted">${categoryRows.length} categories</div>
                  </div>
                  <button
                    type="button"
                    class="btn-wa-share"
                    id="ana-wa-category-btn"
                    title="Share Count to WhatsApp"
                    aria-label="Share Count to WhatsApp"
                  >
                    ${WHATSAPP_ICON_SVG}
                  </button>
                </div>
                <div class="table-responsive">
                  <table class="table table-sm analytics-table align-middle mb-0">
                    <thead>
                      <tr>
                        <th style="width: 54px;">Sl.</th>
                        <th>Class / Category</th>
                        <th class="text-end">Count</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${categoryRows
                        .map(
                          (r, idx) => `
                          <tr>
                            <td class="text-muted small">${idx + 1}</td>
                            <td class="fw-medium">${esc(r.name)}</td>
                            <td class="text-end">${renderProgressAndCount(r.count, maxCategoryCount, idx === 0 && r.count > 0)}</td>
                          </tr>`
                        )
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
        selectedFormId = setSelectedRegistrationId(e.target.value);
        summary = (await getFormAggregateSummary(selectedFormId)) || (await syncFormAggregates(selectedFormId));
        render();
      });

      document.getElementById("ana-unit-sector-filter")?.addEventListener("change", (e) => {
        selectedUnitSectorId = e.target.value;
        render();
      });

      document.getElementById("ana-sync-btn")?.addEventListener("click", async (e) => {
        e.target.disabled = true;
        try {
          const [synced] = await Promise.all([
            syncFormAggregates(selectedFormId, Boolean(e.shiftKey)),
            getRegistrationForm(selectedFormId, true),
          ]);
          summary = synced;
          showToast(e.shiftKey ? "Full resync completed." : "Analytics synced with latest changes.");
          render();
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          e.target.disabled = false;
        }
      });

      document.getElementById("ana-wa-sector-btn")?.addEventListener("click", () => {
        const msg = buildWhatsAppCountSummaryMessage({
          formTitle,
          organizationName: formOrgName,
          scopeType: "sector",
          rows: sectorRows,
          totalCount,
        });
        openWhatsAppCountShare(msg);
      });

      document.getElementById("ana-wa-unit-btn")?.addEventListener("click", () => {
        const unitTotal = selectedUnitSectorId
          ? unitRows.reduce((acc, r) => acc + r.count, 0)
          : totalCount;
        const msg = buildWhatsAppCountSummaryMessage({
          formTitle,
          organizationName: formOrgName,
          scopeType: "unit",
          scopeSubtitle: selectedSectorObj?.name || "",
          rows: unitRows,
          totalCount: unitTotal,
        });
        openWhatsAppCountShare(msg);
      });

      document.getElementById("ana-wa-category-btn")?.addEventListener("click", () => {
        const msg = buildWhatsAppCountSummaryMessage({
          formTitle,
          organizationName: formOrgName,
          scopeType: "category",
          rows: categoryRows,
          totalCount,
        });
        openWhatsAppCountShare(msg);
      });
    };

    await render();
  } catch (err) {
    renderError(container, err.message || "Failed to load analytics.");
  }
}
