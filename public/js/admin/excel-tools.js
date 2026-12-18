import { listRegistrationForms } from "../services/form-service.js";
import { getAllSectors, getAllUnits, getDivisionInfo } from "../services/org-service.js";
import {
  getSubmissionsForExport,
  exportRegistrationsServer,
  openSignatureSheetPrintWindow,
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
        <h1 class="h3 fw-bold mb-1">Export &amp; Attendance Sheets</h1>
        <p class="text-muted small mb-0">
          Generate print-ready A4 Attendance &amp; Signature Sheets or export full registration data to Excel / CSV.
        </p>
      </div>

      <div class="row g-4">
        <!-- Attendance & Signature Sheet Card -->
        <div class="col-lg-7">
          <div class="card p-3 p-md-4 h-100">
            <div class="d-flex justify-content-between align-items-start mb-3">
              <div>
                <h2 class="h5 fw-bold mb-1">Attendance &amp; Signature Sheet</h2>
                <p class="text-muted small mb-0">Print-ready A4 PDF sheets with participant signature column</p>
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
                <label class="form-label small fw-semibold">Grouping / Layout Mode</label>
                <select class="form-select form-select-sm" id="sig-layout-mode">
                  <option value="per_unit">Separate Sheet per Unit (New Page Each)</option>
                  <option value="per_sector">Sector-wise Combined (With Unit Column)</option>
                  <option value="consolidated">Single Consolidated List</option>
                </select>
              </div>
              <div class="col-md-4">
                <label class="form-label small fw-semibold">Sector Filter</label>
                <select class="form-select form-select-sm" id="sig-sector-id">
                  <option value="">All Sectors</option>
                  ${sectors.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}
                </select>
              </div>
              <div class="col-md-4">
                <label class="form-label small fw-semibold">Unit Filter</label>
                <select class="form-select form-select-sm" id="sig-unit-id">
                  <option value="">All Units</option>
                  ${units.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("")}
                </select>
              </div>
              <div class="col-md-4">
                <label class="form-label small fw-semibold">Participant Status</label>
                <select class="form-select form-select-sm" id="sig-status-filter">
                  <option value="active">Pending &amp; Approved</option>
                  <option value="approved">Approved Only</option>
                  <option value="all">All Submissions</option>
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

        <!-- Raw Data Export Card -->
        <div class="col-lg-5">
          <div class="card p-3 p-md-4 h-100">
            <div class="mb-3">
              <h2 class="h5 fw-bold mb-1">Raw Data Export</h2>
              <p class="text-muted small mb-0">Download full registration records as Excel or CSV</p>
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
          divisionName: division.name || "Badiyadukka Division",
          logoUrl: customLogoDataUrl || form.logoUrl || division.logoUrl || "",
          items,
          layoutMode: document.getElementById("sig-layout-mode").value,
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
  } catch (err) {
    renderError(container, err.message || "Failed to load Export & Attendance Sheets.");
  }
}
