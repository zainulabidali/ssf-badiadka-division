import { CLOUD_FUNCTIONS_ENABLED } from "../config/firebase-config.js";
import { getLocalCollection } from "../core/cache.js";
import { callFunction } from "../core/db.js";
import { esc } from "../core/ui.js";
import { getRegistrationForm } from "./form-service.js";
import { syncFormAggregates } from "./submission-service.js";

let xlsxLib = null;
async function getXLSX() {
  if (!xlsxLib) {
    await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js");
    xlsxLib = window.XLSX;
  }
  return xlsxLib;
}

/**
 * Returns filtered submissions using localStorage cache first (0 extra Firestore reads).
 * Populates cache via syncFormAggregates() only if not yet cached locally.
 */
export async function getSubmissionsForExport(
  formId,
  { sectorId = "", unitId = "", statusFilter = "all" } = {}
) {
  let local = getLocalCollection(`submissions_${formId}`);
  if (!local) {
    await syncFormAggregates(formId, false);
    local = getLocalCollection(`submissions_${formId}`);
  }

  const items = (local?.items || []).filter((s) => {
    if (sectorId && s.sectorId !== sectorId) return false;
    if (unitId && s.unitId !== unitId) return false;
    if (statusFilter === "approved" && s.status !== "approved") return false;
    if (statusFilter === "active" && s.status === "rejected") return false;
    return true;
  });

  return items.sort((a, b) => {
    const secCmp = (a.sectorName || "").localeCompare(b.sectorName || "");
    if (secCmp !== 0) return secCmp;
    const unitCmp = (a.unitName || "").localeCompare(b.unitName || "");
    if (unitCmp !== 0) return unitCmp;
    return (a.applicantName || "").localeCompare(b.applicantName || "");
  });
}

export async function exportRegistrationsServer({
  formId,
  sectorId,
  unitId,
  classFilterValue,
  format = "xlsx",
}) {
  if (CLOUD_FUNCTIONS_ENABLED) {
    const res = await callFunction("exportSubmissions", {
      formId,
      sectorId: sectorId || undefined,
      unitId: unitId || undefined,
      classFilterValue: classFilterValue || undefined,
      format,
    });
    const bytes = Uint8Array.from(atob(res.base64), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: res.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename;
    a.click();
    URL.revokeObjectURL(url);
    return res.rowCount;
  }

  const form = await getRegistrationForm(formId);
  if (!form) throw new Error("Registration form not found.");

  const dynamicFields = (form.fields || []).filter(
    (f) => !["section_heading", "instructions"].includes(f.type)
  );

  let items = await getSubmissionsForExport(formId, { sectorId, unitId });
  if (classFilterValue) {
    items = items.filter((s) => s.classFilterValue === classFilterValue);
  }

  const rows = items.map((s, idx) => {
    const row = {
      "Sl. No.": idx + 1,
      "Registration ID": s.registrationNumber || s.id,
      Name: s.applicantName || "",
      "Mobile Number": s.mobileNumber || "",
      Sector: s.sectorName || "",
      Unit: s.unitName || "",
      Status: s.status || "pending",
      "Submitted At": s.submittedAt?.toDate ? s.submittedAt.toDate().toISOString() : "",
    };
    for (const f of dynamicFields) {
      const val = s.data?.[f.id];
      row[f.label || f.id] = Array.isArray(val)
        ? val.join(", ")
        : typeof val === "object" && val !== null
          ? val.url || val.name || ""
          : val ?? "";
    }
    return row;
  });

  const XLSX = await getXLSX();
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Registrations");
  const ext = format === "csv" ? "csv" : "xlsx";
  XLSX.writeFile(wb, `${form.slug || formId}-registrations.${ext}`);
  return rows.length;
}

/**
 * Generates a print-ready A4 Attendance & Signature Sheet in a new window.
 * Supports:
 * - 'per_unit': Separate page per Unit (Sl. No. restarts at 1)
 * - 'per_sector': Sector-wise combined (each Sector starts on a new page, includes Unit column)
 * - 'consolidated': Single continuous table
 */
export function openSignatureSheetPrintWindow({
  form,
  divisionName = "Badiyadukka Division",
  logoUrl = "",
  items = [],
  layoutMode = "per_unit",
}) {
  if (!items || items.length === 0) {
    throw new Error("No participants found for the selected filters.");
  }

  const groups = [];
  if (layoutMode === "per_unit") {
    const map = new Map();
    for (const s of items) {
      const key = `${s.sectorId || ""}::${s.unitId || s.unitName || "Unassigned"}`;
      if (!map.has(key)) {
        map.set(key, {
          title: s.unitName || "Unassigned Unit",
          subtitle: `${divisionName} · Sector: ${s.sectorName || "—"}`,
          showUnitCol: false,
          rows: [],
        });
      }
      map.get(key).rows.push(s);
    }
    groups.push(...map.values());
  } else if (layoutMode === "per_sector") {
    const map = new Map();
    for (const s of items) {
      const key = s.sectorId || s.sectorName || "Unassigned";
      if (!map.has(key)) {
        map.set(key, {
          title: `Sector: ${s.sectorName || "Unassigned"}`,
          subtitle: `${divisionName} · All Units Combined`,
          showUnitCol: true,
          rows: [],
        });
      }
      map.get(key).rows.push(s);
    }
    groups.push(...map.values());
  } else {
    groups.push({
      title: "Consolidated Participant List",
      subtitle: `${divisionName} · All Selected Sectors & Units`,
      showUnitCol: true,
      rows: items,
    });
  }

  const effectiveLogo = logoUrl || form.logoUrl || "";
  const printedDate = new Date().toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  const sectionsHtml = groups
    .map((grp, gIdx) => {
      const rowsHtml = grp.rows
        .map((s, idx) => {
          const classOrMobile = [s.classFilterValue, s.mobileNumber].filter(Boolean).join(" · ") || "—";
          return `
            <tr>
              <td class="col-sl">${idx + 1}</td>
              <td class="col-reg">${esc(s.registrationNumber || s.id)}</td>
              <td class="col-name">${esc(s.applicantName || "")}</td>
              <td class="col-info">${esc(classOrMobile)}</td>
              ${grp.showUnitCol ? `<td class="col-unit">${esc(s.unitName || "—")}</td>` : ""}
              <td class="col-sig"></td>
            </tr>
          `;
        })
        .join("");

      return `
        <section class="sheet-page ${gIdx > 0 ? "page-break" : ""}">
          <header class="sheet-header">
            <div class="sheet-brand">
              ${effectiveLogo ? `<img src="${esc(effectiveLogo)}" alt="Logo" class="sheet-logo" />` : ""}
              <div>
                <div class="sheet-program">${esc(form.title)}</div>
                <div class="sheet-meta">${esc(grp.subtitle)}</div>
              </div>
            </div>
            <div class="sheet-right">
              <div class="sheet-group-title">${esc(grp.title)}</div>
              <div class="sheet-count">Participants: <strong>${grp.rows.length}</strong> · Date: ${esc(printedDate)}</div>
            </div>
          </header>

          <table class="sig-table">
            <thead>
              <tr>
                <th class="col-sl">Sl. No.</th>
                <th class="col-reg">Reg. ID</th>
                <th class="col-name">Participant Name</th>
                <th class="col-info">Class / Mobile</th>
                ${grp.showUnitCol ? `<th class="col-unit">Unit</th>` : ""}
                <th class="col-sig">Signature</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>

          <footer class="sheet-footer">
            <span>${esc(divisionName)} — Attendance &amp; Signature Sheet</span>
            <span>Sheet ${gIdx + 1} of ${groups.length}</span>
          </footer>
        </section>
      `;
    })
    .join("");

  const win = window.open("", "_blank");
  if (!win) {
    throw new Error("Pop-up blocked. Please allow pop-ups to open the print-ready signature sheet.");
  }

  win.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${esc(form.title)} — Attendance & Signature Sheet</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 12mm 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Segoe UI", system-ui, -apple-system, Arial, sans-serif;
      color: #111827;
      margin: 0;
      padding: 16px;
      background: #f3f4f6;
      font-size: 12px;
    }
    .print-toolbar {
      max-width: 210mm;
      margin: 0 auto 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      padding: 10px 14px;
    }
    .print-btn {
      background: #7c3aed;
      color: #fff;
      border: none;
      border-radius: 6px;
      padding: 8px 16px;
      font-weight: 600;
      cursor: pointer;
    }
    .sheet-page {
      max-width: 210mm;
      margin: 0 auto 20px;
      background: #ffffff;
      padding: 16px 18px;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
    }
    .sheet-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      border-bottom: 2px solid #1e293b;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .sheet-brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .sheet-logo {
      max-height: 48px;
      max-width: 110px;
      object-fit: contain;
    }
    .sheet-program {
      font-size: 17px;
      font-weight: 700;
      color: #111827;
    }
    .sheet-meta {
      font-size: 11px;
      color: #4b5563;
      margin-top: 2px;
    }
    .sheet-right {
      text-align: right;
    }
    .sheet-group-title {
      font-size: 13px;
      font-weight: 700;
      color: #5b21b6;
    }
    .sheet-count {
      font-size: 11px;
      color: #4b5563;
      margin-top: 2px;
    }
    .sig-table {
      width: 100%;
      border-collapse: collapse;
    }
    .sig-table thead {
      display: table-header-group;
    }
    .sig-table th {
      background: #f8fafc;
      color: #1e293b;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      border: 1px solid #cbd5e1;
      padding: 8px 6px;
      text-align: left;
    }
    .sig-table td {
      border: 1px solid #cbd5e1;
      padding: 6px;
      height: 40px;
      vertical-align: middle;
    }
    .sig-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .col-sl { width: 42px; text-align: center !important; }
    .col-reg { width: 108px; font-family: monospace; font-size: 11px; }
    .col-name { font-weight: 600; }
    .col-info { width: 130px; font-size: 11px; color: #374151; }
    .col-unit { width: 115px; font-size: 11px; }
    .col-sig { width: 145px; }
    .sheet-footer {
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      color: #6b7280;
      margin-top: 10px;
      padding-top: 6px;
      border-top: 1px solid #e5e7eb;
    }
    @media print {
      body { background: #fff; padding: 0; }
      .print-toolbar { display: none; }
      .sheet-page {
        max-width: none;
        margin: 0;
        padding: 0;
        border: none;
        border-radius: 0;
      }
      .page-break {
        page-break-before: always;
        break-before: page;
      }
    }
  </style>
</head>
<body>
  <div class="print-toolbar">
    <span style="font-weight:600;">Print Preview (${groups.length} Sheet${groups.length === 1 ? "" : "s"} · ${items.length} Participants)</span>
    <button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
  </div>
  ${sectionsHtml}
</body>
</html>`);
  win.document.close();
}
