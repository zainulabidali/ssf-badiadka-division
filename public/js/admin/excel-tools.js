import { listRegistrationForms, getRegistrationForm } from "../services/form-service.js";
import { getAllSectors, getAllUnits, getDivisionInfo } from "../services/org-service.js";
import {
  getSubmissionsForExport,
  exportRegistrationsServer,
  openSignatureSheetPrintWindow,
  buildCategoryCountRows,
  buildWhatsAppCountSummaryMessage,
  shareTextToWhatsApp,
} from "../services/excel-service.js";
import {
  resolveSelectedRegistrationId,
  setSelectedRegistrationId,
} from "../core/session-state.js";
import { esc, showToast, renderLoading, renderError } from "../core/ui.js";

export async function renderExcelTools(container) {
  renderLoading(container, "Loading Export & Attendance Sheets...");

  try {
    const [forms, sectors, units, division] = await Promise.all([
      listRegistrationForms(),
      getAllSectors(),
      getAllUnits(),
      getDivisionInfo(),
    ]);

    let customLogoDataUrl = "";

    const populateUnitsForSector = (sectorSelectId, unitSelectId) => {
      const secId = document.getElementById(sectorSelectId)?.value || "";
      const unitSel = document.getElementById(unitSelectId);
      if (!unitSel) return;
      const list = secId ? units.filter((u) => u.sectorId === secId) : units;
      unitSel.innerHTML =
        `<option value="">All Units</option>` +
        list.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("");
    };

    const rememberedFormId = resolveSelectedRegistrationId(forms);
    const formOptionsHtml =
      forms.length === 0
        ? `<option value="">No forms available</option>`
        : forms
            .map(
              (f) =>
                `<option value="${esc(f.id)}" ${f.id === rememberedFormId ? "selected" : ""}>${esc(f.title)}</option>`
            )
            .join("");

    const sectorOptionsHtml = sectors
      .map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`)
      .join("");

    const unitOptionsHtml = units
      .map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`)
      .join("");

    container.innerHTML = `
      <div class="classic-page-header mb-3">
        <h1 class="h3 fw-bold mb-1">Export &amp; Sheets</h1>
        <p class="text-muted small mb-0">
          Generate print-ready A4 Attendance &amp; Signature Sheets, export raw Excel/CSV data, or share reports via WhatsApp.
        </p>
      </div>

      <!-- Segmented Tab Bar -->
      <div class="export-tabs-bar" role="tablist" aria-label="Export tools">
        <button
          type="button"
          class="export-tab-btn active"
          role="tab"
          aria-selected="true"
          data-tab="pdf"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
          <span>PDF &amp; Attendance</span>
        </button>
        <button
          type="button"
          class="export-tab-btn"
          role="tab"
          aria-selected="false"
          data-tab="excel"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          <span>Excel / Raw Data</span>
        </button>
        <button
          type="button"
          class="export-tab-btn"
          role="tab"
          aria-selected="false"
          data-tab="whatsapp"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
          <span>WhatsApp Reports</span>
        </button>
      </div>

      <!-- Tab 1: PDF & Attendance -->
      <div class="export-tab-panel active" id="tab-panel-pdf" role="tabpanel">
        <div class="card p-3 p-md-4">
          <div class="d-flex justify-content-between align-items-start gap-2 mb-3">
            <div class="d-flex align-items-start gap-2">
              <span class="rounded-2 p-2 d-inline-flex align-items-center justify-content-center" style="background:#ede9fe;color:#5b21b6;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
              </span>
              <div>
                <h2 class="h5 fw-bold mb-1">Attendance &amp; Signature Sheet</h2>
                <p class="text-muted small mb-0">Print-ready A4 Portrait / Landscape PDF sheets grouped by unit with signature column</p>
              </div>
            </div>
            <span class="badge badge-status-published">Print / PDF</span>
          </div>

          <div class="row g-3 mb-3">
            <div class="col-md-6">
              <label class="form-label small fw-semibold" for="sig-form-id">Registration Form</label>
              <select class="form-select form-select-sm" id="sig-form-id">${formOptionsHtml}</select>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold" for="sig-paper-orientation">A4 Paper Orientation</label>
              <select class="form-select form-select-sm" id="sig-paper-orientation">
                <option value="portrait">A4 Portrait (210 × 297 mm)</option>
                <option value="landscape">A4 Landscape (297 × 210 mm)</option>
              </select>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold" for="sig-layout-mode">Grouping / Layout Mode</label>
              <select class="form-select form-select-sm" id="sig-layout-mode">
                <option value="per_unit">Separate Sheet per Unit (New Page Each)</option>
                <option value="per_sector">Sector-wise Combined (With Unit Column)</option>
                <option value="consolidated">Single Consolidated List</option>
              </select>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold" for="sig-status-filter">Participant Status</label>
              <select class="form-select form-select-sm" id="sig-status-filter">
                <option value="active">Pending &amp; Approved</option>
                <option value="approved">Approved Only</option>
                <option value="all">All Submissions</option>
              </select>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold" for="sig-sector-id">Sector Filter</label>
              <select class="form-select form-select-sm" id="sig-sector-id">
                <option value="">All Sectors</option>
                ${sectorOptionsHtml}
              </select>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold" for="sig-unit-id">Unit Filter</label>
              <select class="form-select form-select-sm" id="sig-unit-id">
                <option value="">All Units</option>
                ${unitOptionsHtml}
              </select>
            </div>
            <div class="col-12">
              <label class="form-label small fw-semibold" for="sig-logo-override">Header Logo (Auto-loaded from Form, or Override)</label>
              <div class="d-flex flex-wrap align-items-center gap-2">
                <input type="file" class="form-control form-control-sm" id="sig-logo-override" accept=".jpg,.jpeg,.png,.webp" style="max-width: 320px;" />
                <button type="button" class="btn btn-sm btn-outline-secondary d-none" id="sig-logo-clear">Reset Logo</button>
              </div>
            </div>
          </div>

          <div class="pt-1">
            <button class="btn btn-primary w-100" id="sig-generate-btn" ${forms.length === 0 ? "disabled" : ""}>
              Generate Attendance &amp; Signature Sheet (PDF / Print)
            </button>
          </div>
        </div>
      </div>

      <!-- Tab 2: Excel / Raw Data -->
      <div class="export-tab-panel" id="tab-panel-excel" role="tabpanel">
        <div class="card p-3 p-md-4">
          <div class="d-flex justify-content-between align-items-start gap-2 mb-3">
            <div class="d-flex align-items-start gap-2">
              <span class="rounded-2 p-2 d-inline-flex align-items-center justify-content-center" style="background:#e0f2fe;color:#0369a1;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              </span>
              <div>
                <h2 class="h5 fw-bold mb-1">Raw Data Export</h2>
                <p class="text-muted small mb-0">Download full registration records as Excel (.xlsx) or CSV</p>
              </div>
            </div>
            <span class="badge bg-light text-dark border">XLSX / CSV</span>
          </div>

          <div class="row g-3 mb-3">
            <div class="col-md-6">
              <label class="form-label small fw-semibold" for="exp-form-id">Registration Form</label>
              <select class="form-select form-select-sm" id="exp-form-id">${formOptionsHtml}</select>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold" for="exp-format">Format</label>
              <select class="form-select form-select-sm" id="exp-format">
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="csv">CSV (.csv)</option>
              </select>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold" for="exp-sector-id">Sector Filter (Optional)</label>
              <select class="form-select form-select-sm" id="exp-sector-id">
                <option value="">All Sectors</option>
                ${sectorOptionsHtml}
              </select>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold" for="exp-unit-id">Unit Filter (Optional)</label>
              <select class="form-select form-select-sm" id="exp-unit-id">
                <option value="">All Units</option>
                ${unitOptionsHtml}
              </select>
            </div>
          </div>

          <div class="pt-1">
            <button class="btn btn-primary w-100" id="exp-run-btn" ${forms.length === 0 ? "disabled" : ""}>
              Export Raw Data
            </button>
          </div>
        </div>
      </div>

      <!-- Tab 3: WhatsApp Reports -->
      <div class="export-tab-panel" id="tab-panel-whatsapp" role="tabpanel">
        <div class="card p-3 p-md-4" style="border-top: 3px solid #16a34a;">
          <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
            <div class="d-flex align-items-start gap-2">
              <span class="rounded-2 p-2 d-inline-flex align-items-center justify-content-center" style="background:#dcfce7;color:#15803d;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
              </span>
              <div>
                <h2 class="h5 fw-bold mb-1">WhatsApp Count Sharing</h2>
                <p class="text-muted small mb-0">
                  Share privacy-safe registration count summaries (no personal details) directly via WhatsApp.
                </p>
              </div>
            </div>
            <span class="badge" style="background:#dcfce7;color:#15803d;">Counts Only</span>
          </div>

          <div class="row g-4">
            <!-- Selection Form (2-col grid on desktop) -->
            <div class="col-lg-6">
              <div class="row g-3">
                <div class="col-md-6">
                  <label class="form-label small fw-semibold" for="wa-form-id">Registration Form</label>
                  <select class="form-select form-select-sm" id="wa-form-id">${formOptionsHtml}</select>
                </div>
                <div class="col-md-6">
                  <label class="form-label small fw-semibold" for="wa-report-type">Report Category</label>
                  <select class="form-select form-select-sm" id="wa-report-type">
                    <option value="sector">Sector-wise Count</option>
                    <option value="unit">Unit-wise Count</option>
                    <option value="category">Category-wise Count</option>
                  </select>
                </div>
                <div class="col-md-6">
                  <label class="form-label small fw-semibold" for="wa-status-filter">Participant Status</label>
                  <select class="form-select form-select-sm" id="wa-status-filter">
                    <option value="active">Pending &amp; Approved</option>
                    <option value="approved">Approved Only</option>
                    <option value="pending">Pending Only</option>
                    <option value="rejected">Rejected Only</option>
                    <option value="all">All Submissions</option>
                  </select>
                </div>
                <div class="col-md-6">
                  <label class="form-label small fw-semibold" for="wa-sector-id">Sector Filter (Optional)</label>
                  <select class="form-select form-select-sm" id="wa-sector-id">
                    <option value="">All Sectors</option>
                    ${sectorOptionsHtml}
                  </select>
                </div>
                <div class="col-md-6">
                  <label class="form-label small fw-semibold" for="wa-unit-id">Unit Filter (Optional)</label>
                  <select class="form-select form-select-sm" id="wa-unit-id">
                    <option value="">All Units</option>
                    ${unitOptionsHtml}
                  </select>
                </div>
                <div class="col-md-6 d-flex align-items-end">
                  <button type="button" class="btn btn-success btn-sm w-100 py-2" id="wa-generate-btn" ${forms.length === 0 ? "disabled" : ""}>
                    Generate Count Summary
                  </button>
                </div>
              </div>
            </div>

            <!-- Live Preview & Actions -->
            <div class="col-lg-6 d-flex flex-column">
              <div class="d-flex justify-content-between align-items-center mb-1">
                <label class="form-label small fw-semibold mb-0" for="wa-preview-text">Live Message Preview</label>
                <span class="small text-muted" id="wa-preview-meta">Counts only</span>
              </div>
              <textarea
                id="wa-preview-text"
                class="form-control form-control-sm font-monospace mb-3 flex-grow-1"
                rows="9"
                readonly
                placeholder="Select options to preview the count summary..."
                style="background:#f8fafc; resize:vertical;"
              ></textarea>

              <div class="d-flex flex-wrap gap-2">
                <button type="button" class="btn btn-sm btn-outline-primary" id="wa-copy-btn" disabled>
                  Copy Text
                </button>
                <button type="button" class="btn btn-sm btn-success" id="wa-share-btn" disabled>
                  Share Directly to WhatsApp
                </button>
                <button type="button" class="btn btn-sm btn-outline-secondary" id="wa-preview-btn" disabled>
                  Full Preview
                </button>
                <button type="button" class="btn btn-sm btn-outline-dark" id="wa-download-btn" disabled>
                  Download TXT
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- WhatsApp Preview Modal -->
      <div class="modal fade" id="wa-preview-modal" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog modal-dialog-scrollable">
          <div class="modal-content">
            <div class="modal-header">
              <h5 class="modal-title fw-bold">WhatsApp Message Preview</h5>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
            </div>
            <div class="modal-body">
              <pre id="wa-modal-pre" class="mb-0 p-3 rounded border small" style="white-space:pre-wrap;background:#f0fdf4;font-family:inherit;"></pre>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-sm btn-outline-primary" id="wa-modal-copy-btn">Copy Text</button>
              <button type="button" class="btn btn-sm btn-success" id="wa-modal-share-btn">Share on WhatsApp</button>
            </div>
          </div>
        </div>
      </div>
    `;

    // --- Tab Switching Logic ---
    const tabBtns = container.querySelectorAll(".export-tab-btn");
    const tabPanels = container.querySelectorAll(".export-tab-panel");
    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.tab;
        tabBtns.forEach((b) => {
          const isTarget = b.dataset.tab === target;
          b.classList.toggle("active", isTarget);
          b.setAttribute("aria-selected", isTarget ? "true" : "false");
        });
        tabPanels.forEach((p) => {
          p.classList.toggle("active", p.id === `tab-panel-${target}`);
        });
      });
    });

    document.getElementById("sig-sector-id")?.addEventListener("change", () => {
      populateUnitsForSector("sig-sector-id", "sig-unit-id");
    });

    document.getElementById("exp-sector-id")?.addEventListener("change", () => {
      populateUnitsForSector("exp-sector-id", "exp-unit-id");
    });

    const logoOverrideInp = document.getElementById("sig-logo-override");
    const logoClearBtn = document.getElementById("sig-logo-clear");
    logoOverrideInp?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        customLogoDataUrl = String(reader.result || "");
        logoClearBtn?.classList.remove("d-none");
      };
      reader.readAsDataURL(file);
    });
    logoClearBtn?.addEventListener("click", () => {
      customLogoDataUrl = "";
      if (logoOverrideInp) logoOverrideInp.value = "";
      logoClearBtn.classList.add("d-none");
    });

    document.getElementById("sig-generate-btn")?.addEventListener("click", async (e) => {
      const btn = e.target;
      btn.disabled = true;
      btn.textContent = "Preparing Sheet...";
      try {
        const formId = document.getElementById("sig-form-id").value;
        const form = forms.find((f) => f.id === formId);
        if (!form) throw new Error("Please select a registration form.");

        const items = await getSubmissionsForExport(formId, {
          sectorId: document.getElementById("sig-sector-id").value,
          unitId: document.getElementById("sig-unit-id").value,
          statusFilter: document.getElementById("sig-status-filter").value,
        });

        openSignatureSheetPrintWindow({
          form,
          divisionName: division.name || "BADIADKA Division",
          logoUrl: customLogoDataUrl || form.logoUrl || division.logoUrl || "",
          items,
          layoutMode: document.getElementById("sig-layout-mode").value,
          orientation: document.getElementById("sig-paper-orientation").value,
        });
      } catch (err) {
        showToast(err.message || "Failed to generate sheet.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Generate Attendance & Signature Sheet (PDF / Print)";
      }
    });

    document.getElementById("exp-run-btn")?.addEventListener("click", async (e) => {
      const btn = e.target;
      btn.disabled = true;
      btn.textContent = "Exporting...";
      try {
        const count = await exportRegistrationsServer({
          formId: document.getElementById("exp-form-id").value,
          sectorId: document.getElementById("exp-sector-id").value,
          unitId: document.getElementById("exp-unit-id").value,
          format: document.getElementById("exp-format").value,
        });
        showToast(`Exported ${count} records.`);
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Export Raw Data";
      }
    });

    // --- WhatsApp Count Sharing Logic (Counts Only, No Personal Details) ---
    let generatedWaMessage = "";
    let generatedWaFilename = "whatsapp-count-report.txt";

    const waFormEl = document.getElementById("wa-form-id");
    ["sig-form-id", "exp-form-id", "wa-form-id"].forEach((selId) => {
      document.getElementById(selId)?.addEventListener("change", (e) => {
        const val = setSelectedRegistrationId(e.target.value);
        ["sig-form-id", "exp-form-id", "wa-form-id"].forEach((otherId) => {
          const otherEl = document.getElementById(otherId);
          if (otherEl && otherEl.value !== val) otherEl.value = val;
        });
      });
    });
    const waReportTypeEl = document.getElementById("wa-report-type");
    const waSectorEl = document.getElementById("wa-sector-id");
    const waUnitEl = document.getElementById("wa-unit-id");
    const waStatusEl = document.getElementById("wa-status-filter");
    const waPreviewText = document.getElementById("wa-preview-text");
    const waPreviewMeta = document.getElementById("wa-preview-meta");
    const waActionBtns = ["wa-preview-btn", "wa-copy-btn", "wa-share-btn", "wa-download-btn"].map((id) =>
      document.getElementById(id)
    );

    const setWaActionsEnabled = (enabled) => {
      for (const b of waActionBtns) {
        if (b) b.disabled = !enabled;
      }
    };

    const copyWaMessage = async () => {
      if (!generatedWaMessage) return;
      try {
        await navigator.clipboard.writeText(generatedWaMessage);
      } catch {
        waPreviewText?.select();
        document.execCommand("copy");
      }
      showToast("WhatsApp count summary copied to clipboard.");
    };

    const shareViaWhatsApp = async () => {
      if (!generatedWaMessage) return;
      const res = await shareTextToWhatsApp(generatedWaMessage);
      if (res.mode === "clipboard") {
        showToast("Message is long — copied to clipboard with emojis intact! Paste (Ctrl+V) in WhatsApp.");
      }
    };

    const generateWhatsAppCountReport = async ({ silent = false } = {}) => {
      const formId = waFormEl?.value;
      const formMeta = forms.find((f) => f.id === formId);
      if (!formMeta) {
        if (!silent) throw new Error("Please select a registration form.");
        return;
      }

      const reportType = waReportTypeEl?.value || "sector";
      const statusFilter = waStatusEl?.value || "active";
      const sectorId = waSectorEl?.value || "";
      const unitId = waUnitEl?.value || "";

      const [fullForm, items] = await Promise.all([
        getRegistrationForm(formId),
        getSubmissionsForExport(formId, { sectorId, unitId, statusFilter }),
      ]);

      const formTitle = fullForm?.title || formMeta.title || "REGISTRATION";
      const slugBase = (formMeta.slug || formMeta.title || "report").toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const sectorObj = sectorId ? sectors.find((s) => s.id === sectorId) : null;
      const unitObj = unitId ? units.find((u) => u.id === unitId) : null;

      let rows = [];
      let scopeSubtitle = "";
      let scopeSlug = "counts";

      if (reportType === "sector") {
        const countBySector = new Map();
        for (const s of items) {
          if (s.sectorId) {
            countBySector.set(s.sectorId, (countBySector.get(s.sectorId) || 0) + 1);
          }
        }
        const targetSectors = sectorObj ? [sectorObj] : sectors;
        rows = targetSectors.map((sec) => ({
          name: sec.name,
          count: countBySector.get(sec.id) || 0,
        }));
        scopeSlug = sectorObj ? `${sectorObj.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-counts` : "sector-counts";
      } else if (reportType === "unit") {
        const countByUnit = new Map();
        for (const s of items) {
          if (s.unitId) {
            countByUnit.set(s.unitId, (countByUnit.get(s.unitId) || 0) + 1);
          }
        }
        let targetUnits = units;
        if (unitObj) {
          targetUnits = [unitObj];
        } else if (sectorObj) {
          targetUnits = units.filter((u) => u.sectorId === sectorObj.id);
        }
        rows = targetUnits.map((u) => ({
          name: u.name,
          count: countByUnit.get(u.id) || 0,
        }));
        scopeSubtitle = sectorObj?.name || "";
        scopeSlug = sectorObj ? `${sectorObj.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-unit-counts` : "unit-counts";
      } else {
        const byClass = {};
        for (const s of items) {
          if (s.classFilterValue) {
            byClass[s.classFilterValue] = (byClass[s.classFilterValue] || 0) + 1;
          }
        }
        rows = buildCategoryCountRows(fullForm, byClass);
        if (rows.length === 0) {
          if (!silent) throw new Error("No category/class data found for this form.");
          generatedWaMessage = "";
          if (waPreviewText) waPreviewText.value = "";
          if (waPreviewMeta) waPreviewMeta.textContent = "No categories configured";
          setWaActionsEnabled(false);
          return;
        }
        scopeSlug = "category-counts";
      }

      const message = buildWhatsAppCountSummaryMessage({
        formTitle,
        organizationName:
          fullForm?.settings?.organizationName ||
          fullForm?.organizationName ||
          formMeta?.settings?.organizationName ||
          "",
        scopeType: reportType,
        scopeSubtitle,
        rows,
        totalCount: items.length,
      });

      generatedWaMessage = message;
      generatedWaFilename = `${slugBase}-${scopeSlug}-whatsapp.txt`;

      if (waPreviewText) waPreviewText.value = message;
      if (waPreviewMeta) {
        waPreviewMeta.textContent = `Counts only · ${items.length} total · ${message.length} chars`;
      }
      setWaActionsEnabled(true);
      if (!silent) showToast("Count summary generated.");
    };

    const refreshWaPreview = () => {
      if (forms.length === 0) return;
      generateWhatsAppCountReport({ silent: true }).catch(() => {
        generatedWaMessage = "";
        if (waPreviewText) waPreviewText.value = "";
        if (waPreviewMeta) waPreviewMeta.textContent = "Failed to load counts";
        setWaActionsEnabled(false);
      });
    };

    waSectorEl?.addEventListener("change", () => {
      populateUnitsForSector("wa-sector-id", "wa-unit-id");
      refreshWaPreview();
    });
    waFormEl?.addEventListener("change", refreshWaPreview);
    waReportTypeEl?.addEventListener("change", refreshWaPreview);
    waStatusEl?.addEventListener("change", refreshWaPreview);
    waUnitEl?.addEventListener("change", refreshWaPreview);

    refreshWaPreview();

    document.getElementById("wa-generate-btn")?.addEventListener("click", async (e) => {
      const btn = e.target;
      btn.disabled = true;
      btn.textContent = "Generating...";
      try {
        await generateWhatsAppCountReport({ silent: false });
      } catch (err) {
        generatedWaMessage = "";
        if (waPreviewText) waPreviewText.value = "";
        if (waPreviewMeta) waPreviewMeta.textContent = "Not generated yet";
        setWaActionsEnabled(false);
        showToast(err.message || "Failed to generate count summary.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Generate Count Summary";
      }
    });

    document.getElementById("wa-preview-btn")?.addEventListener("click", () => {
      if (!generatedWaMessage) return;
      const modalPre = document.getElementById("wa-modal-pre");
      if (modalPre) modalPre.textContent = generatedWaMessage;
      const modalEl = document.getElementById("wa-preview-modal");
      if (modalEl && window.bootstrap?.Modal) {
        window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
      } else {
        waPreviewText?.focus();
      }
    });

    document.getElementById("wa-copy-btn")?.addEventListener("click", copyWaMessage);
    document.getElementById("wa-modal-copy-btn")?.addEventListener("click", copyWaMessage);
    document.getElementById("wa-share-btn")?.addEventListener("click", shareViaWhatsApp);
    document.getElementById("wa-modal-share-btn")?.addEventListener("click", shareViaWhatsApp);

    document.getElementById("wa-download-btn")?.addEventListener("click", () => {
      if (!generatedWaMessage) return;
      const blob = new Blob([generatedWaMessage], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = generatedWaFilename;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Report downloaded as TXT.");
    });
  } catch (err) {
    renderError(container, err.message || "Failed to load Export & Attendance Sheets.");
  }
}
