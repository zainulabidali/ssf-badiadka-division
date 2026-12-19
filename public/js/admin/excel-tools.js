import { listRegistrationForms } from "../services/form-service.js";
import { getAllSectors, getAllUnits, getDivisionInfo } from "../services/org-service.js";
import {
  getSubmissionsForExport,
  exportRegistrationsServer,
  openSignatureSheetPrintWindow,
  buildWhatsAppReportMessage,
} from "../services/excel-service.js";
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

    container.innerHTML = `
      <div class="classic-page-header mb-4">
        <h1 class="h3 fw-bold mb-1">Export &amp; Sheets</h1>
        <p class="text-muted small mb-0">
          Generate print-ready A4 Attendance &amp; Signature Sheets, export raw Excel/CSV data, or share participant reports via WhatsApp.
        </p>
      </div>

      <div class="row g-4">
        <!-- Category 1: Attendance & Signature Sheet -->
        <div class="col-lg-7">
          <div class="card p-3 p-md-4 h-100">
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
                <label class="form-label small fw-semibold">Registration Form</label>
                <select class="form-select form-select-sm" id="sig-form-id">
                  ${
                    forms.length === 0
                      ? `<option value="">No forms available</option>`
                      : forms.map((f) => `<option value="${esc(f.id)}">${esc(f.title)}</option>`).join("")
                  }
                </select>
              </div>
              <div class="col-md-6">
                <label class="form-label small fw-semibold">A4 Paper Orientation</label>
                <select class="form-select form-select-sm" id="sig-paper-orientation">
                  <option value="portrait">A4 Portrait (210 × 297 mm)</option>
                  <option value="landscape">A4 Landscape (297 × 210 mm)</option>
                </select>
              </div>
              <div class="col-md-6">
                <label class="form-label small fw-semibold">Grouping / Layout Mode</label>
                <select class="form-select form-select-sm" id="sig-layout-mode">
                  <option value="per_unit">Separate Sheet per Unit (New Page Each)</option>
                  <option value="per_sector">Sector-wise Combined (With Unit Column)</option>
                  <option value="consolidated">Single Consolidated List</option>
                </select>
              </div>
              <div class="col-md-6">
                <label class="form-label small fw-semibold">Participant Status</label>
                <select class="form-select form-select-sm" id="sig-status-filter">
                  <option value="active">Pending &amp; Approved</option>
                  <option value="approved">Approved Only</option>
                  <option value="all">All Submissions</option>
                </select>
              </div>
              <div class="col-md-6">
                <label class="form-label small fw-semibold">Sector Filter</label>
                <select class="form-select form-select-sm" id="sig-sector-id">
                  <option value="">All Sectors</option>
                  ${sectors.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}
                </select>
              </div>
              <div class="col-md-6">
                <label class="form-label small fw-semibold">Unit Filter</label>
                <select class="form-select form-select-sm" id="sig-unit-id">
                  <option value="">All Units</option>
                  ${units.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("")}
                </select>
              </div>
              <div class="col-12">
                <label class="form-label small fw-semibold">Header Logo (Auto-loaded from Form, or Override)</label>
                <div class="d-flex flex-wrap align-items-center gap-2">
                  <input type="file" class="form-control form-control-sm" id="sig-logo-override" accept=".jpg,.jpeg,.png,.webp" style="max-width: 300px;" />
                  <button type="button" class="btn btn-sm btn-outline-secondary d-none" id="sig-logo-clear">Reset Logo</button>
                </div>
              </div>
            </div>

            <div class="mt-auto pt-2">
              <button class="btn btn-primary w-100" id="sig-generate-btn" ${forms.length === 0 ? "disabled" : ""}>
                Generate Attendance &amp; Signature Sheet (PDF / Print)
              </button>
            </div>
          </div>
        </div>

        <!-- Category 2: Raw Data Export -->
        <div class="col-lg-5">
          <div class="card p-3 p-md-4 h-100">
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

            <div class="mb-3">
              <label class="form-label small fw-semibold">Registration Form</label>
              <select class="form-select form-select-sm" id="exp-form-id">
                ${
                  forms.length === 0
                    ? `<option value="">No forms available</option>`
                    : forms.map((f) => `<option value="${esc(f.id)}">${esc(f.title)}</option>`).join("")
                }
              </select>
            </div>
            <div class="mb-3">
              <label class="form-label small fw-semibold">Sector Filter (Optional)</label>
              <select class="form-select form-select-sm" id="exp-sector-id">
                <option value="">All Sectors</option>
                ${sectors.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}
              </select>
            </div>
            <div class="mb-3">
              <label class="form-label small fw-semibold">Unit Filter (Optional)</label>
              <select class="form-select form-select-sm" id="exp-unit-id">
                <option value="">All Units</option>
                ${units.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("")}
              </select>
            </div>
            <div class="mb-3">
              <label class="form-label small fw-semibold">Format</label>
              <select class="form-select form-select-sm" id="exp-format">
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="csv">CSV (.csv)</option>
              </select>
            </div>

            <div class="mt-auto pt-2">
              <button class="btn btn-outline-primary w-100" id="exp-run-btn" ${forms.length === 0 ? "disabled" : ""}>
                Export Raw Data
              </button>
            </div>
          </div>
        </div>
        <!-- Category 3: WhatsApp Participant Sharing -->
        <div class="col-12">
          <div class="card p-3 p-md-4" style="border-top: 3px solid #16a34a;">
            <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
              <div class="d-flex align-items-start gap-2">
                <span class="rounded-2 p-2 d-inline-flex align-items-center justify-content-center" style="background:#dcfce7;color:#15803d;">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                </span>
                <div>
                  <h2 class="h5 fw-bold mb-1">WhatsApp Participant Sharing</h2>
                  <p class="text-muted small mb-0">
                    Format unit-wise or complete sector participant reports and share directly via WhatsApp, copy, or download as TXT.
                  </p>
                </div>
              </div>
              <span class="badge" style="background:#dcfce7;color:#15803d;">WhatsApp Report</span>
            </div>

            <div class="row g-4">
              <!-- Selection Form -->
              <div class="col-lg-5">
                <div class="row g-3">
                  <div class="col-12">
                    <label class="form-label small fw-semibold" for="wa-form-id">Registration Form</label>
                    <select class="form-select form-select-sm" id="wa-form-id">
                      ${
                        forms.length === 0
                          ? `<option value="">No forms available</option>`
                          : forms.map((f) => `<option value="${esc(f.id)}">${esc(f.title)}</option>`).join("")
                      }
                    </select>
                  </div>
                  <div class="col-sm-6">
                    <label class="form-label small fw-semibold" for="wa-report-type">Report Category</label>
                    <select class="form-select form-select-sm" id="wa-report-type">
                      <option value="unit">Unit-wise Participant Report</option>
                      <option value="sector">Complete Sector Participant Report</option>
                    </select>
                  </div>
                  <div class="col-sm-6">
                    <label class="form-label small fw-semibold" for="wa-status-filter">Participant Status</label>
                    <select class="form-select form-select-sm" id="wa-status-filter">
                      <option value="active">Pending &amp; Approved</option>
                      <option value="approved">Approved Only</option>
                      <option value="all">All Submissions</option>
                    </select>
                  </div>
                  <div class="col-sm-6">
                    <label class="form-label small fw-semibold" for="wa-sector-id">Sector Selection</label>
                    <select class="form-select form-select-sm" id="wa-sector-id">
                      <option value="">Select Sector...</option>
                      ${sectors.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}
                    </select>
                  </div>
                  <div class="col-sm-6">
                    <label class="form-label small fw-semibold" for="wa-unit-id">Unit Selection</label>
                    <select class="form-select form-select-sm" id="wa-unit-id">
                      <option value="">Select Unit...</option>
                    </select>
                  </div>
                  <div class="col-12 pt-1">
                    <button type="button" class="btn btn-success w-100" id="wa-generate-btn" ${forms.length === 0 ? "disabled" : ""}>
                      Generate Report
                    </button>
                  </div>
                </div>
              </div>

              <!-- Preview & Actions -->
              <div class="col-lg-7 d-flex flex-column">
                <div class="d-flex justify-content-between align-items-center mb-1">
                  <label class="form-label small fw-semibold mb-0" for="wa-preview-text">Formatted WhatsApp Message</label>
                  <span class="small text-muted" id="wa-preview-meta">Not generated yet</span>
                </div>
                <textarea
                  id="wa-preview-text"
                  class="form-control form-control-sm font-monospace mb-3 flex-grow-1"
                  rows="9"
                  readonly
                  placeholder="Select a form, sector, and unit (or complete sector), then click Generate Report..."
                  style="background:#f8fafc; resize:vertical;"
                ></textarea>

                <div class="d-flex flex-wrap gap-2">
                  <button type="button" class="btn btn-sm btn-outline-secondary" id="wa-preview-btn" disabled>
                    Preview Message
                  </button>
                  <button type="button" class="btn btn-sm btn-outline-primary" id="wa-copy-btn" disabled>
                    Copy Message
                  </button>
                  <button type="button" class="btn btn-sm btn-success" id="wa-share-btn" disabled>
                    Share via WhatsApp
                  </button>
                  <button type="button" class="btn btn-sm btn-outline-dark" id="wa-download-btn" disabled>
                    Download TXT
                  </button>
                </div>
                <div class="form-text mt-2">
                  WhatsApp opens with the formatted report prefilled; press <strong>Send</strong> inside WhatsApp to deliver the message.
                </div>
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
              <button type="button" class="btn btn-sm btn-outline-primary" id="wa-modal-copy-btn">Copy Message</button>
              <button type="button" class="btn btn-sm btn-success" id="wa-modal-share-btn">Share via WhatsApp</button>
            </div>
          </div>
        </div>
      </div>
    `;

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

    // --- WhatsApp Participant Sharing Logic ---
    let generatedWaMessage = "";
    let generatedWaFilename = "whatsapp-participant-report.txt";

    const waReportTypeEl = document.getElementById("wa-report-type");
    const waSectorEl = document.getElementById("wa-sector-id");
    const waUnitEl = document.getElementById("wa-unit-id");
    const waPreviewText = document.getElementById("wa-preview-text");
    const waPreviewMeta = document.getElementById("wa-preview-meta");
    const waActionBtns = ["wa-preview-btn", "wa-copy-btn", "wa-share-btn", "wa-download-btn"].map((id) =>
      document.getElementById(id)
    );

    const syncWaUnitSelect = () => {
      const reportType = waReportTypeEl?.value || "unit";
      const secId = waSectorEl?.value || "";
      if (!waUnitEl) return;

      if (reportType === "sector") {
        waUnitEl.innerHTML = `<option value="">All Units in Selected Sector</option>`;
        waUnitEl.disabled = true;
        return;
      }

      waUnitEl.disabled = false;
      if (!secId) {
        waUnitEl.innerHTML = `<option value="">Select Sector First...</option>`;
        return;
      }
      const sectorUnits = units.filter((u) => u.sectorId === secId);
      waUnitEl.innerHTML =
        sectorUnits.length === 0
          ? `<option value="">No units in this sector</option>`
          : `<option value="">Select Unit...</option>` +
            sectorUnits.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("");
    };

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
      showToast("WhatsApp report copied to clipboard.");
    };

    const shareViaWhatsApp = () => {
      if (!generatedWaMessage) return;
      const url = `https://wa.me/?text=${encodeURIComponent(generatedWaMessage)}`;
      window.open(url, "_blank", "noopener,noreferrer");
    };

    waReportTypeEl?.addEventListener("change", syncWaUnitSelect);
    waSectorEl?.addEventListener("change", syncWaUnitSelect);
    syncWaUnitSelect();

    document.getElementById("wa-generate-btn")?.addEventListener("click", async (e) => {
      const btn = e.target;
      btn.disabled = true;
      btn.textContent = "Generating...";
      try {
        const formId = document.getElementById("wa-form-id")?.value;
        const form = forms.find((f) => f.id === formId);
        if (!form) throw new Error("Please select a registration form.");

        const reportType = waReportTypeEl?.value || "unit";
        const sectorId = waSectorEl?.value || "";
        if (!sectorId) throw new Error("Please select a sector.");

        const sectorObj = sectors.find((s) => s.id === sectorId);
        const unitId = reportType === "unit" ? waUnitEl?.value || "" : "";
        if (reportType === "unit" && !unitId) {
          throw new Error("Please select a unit for the Unit-wise Participant Report.");
        }
        const unitObj = unitId ? units.find((u) => u.id === unitId) : null;

        const statusFilter = document.getElementById("wa-status-filter")?.value || "active";
        const items = await getSubmissionsForExport(formId, {
          sectorId,
          unitId,
          statusFilter,
        });

        const message = buildWhatsAppReportMessage({
          formTitle: form.title || "BIENNALE",
          divisionName: division.name || "BADIADKA Division",
          reportType,
          sectorName: sectorObj?.name || "",
          unitName: unitObj?.name || "",
          items,
        });

        generatedWaMessage = message;
        const slugBase = (form.slug || form.title || "report").toLowerCase().replace(/[^a-z0-9]+/g, "-");
        const scopeSlug = (reportType === "unit" ? unitObj?.name : sectorObj?.name || "sector")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-");
        generatedWaFilename = `${slugBase}-${scopeSlug}-whatsapp.txt`;

        if (waPreviewText) waPreviewText.value = message;
        if (waPreviewMeta) {
          waPreviewMeta.textContent = `${items.length} participant${items.length === 1 ? "" : "s"} · ${message.length} chars`;
        }
        setWaActionsEnabled(true);
        showToast("WhatsApp report generated.");
      } catch (err) {
        generatedWaMessage = "";
        if (waPreviewText) waPreviewText.value = "";
        if (waPreviewMeta) waPreviewMeta.textContent = "Not generated yet";
        setWaActionsEnabled(false);
        showToast(err.message || "Failed to generate WhatsApp report.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Generate Report";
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
