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
    if (statusFilter === "pending" && s.status !== "pending") return false;
    if (statusFilter === "rejected" && s.status !== "rejected") return false;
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
 * Builds the HTML document for a print-ready A4 Attendance & Signature Sheet.
 * Supports:
 * - layoutMode: 'per_unit' (default), 'per_sector', 'consolidated'
 * - orientation: 'portrait' (210 x 297 mm) or 'landscape' (297 x 210 mm)
 */
export function buildSignatureSheetHtml({
  form,
  divisionName = "BADIADKA Division",
  logoUrl = "",
  items = [],
  layoutMode = "per_unit",
  orientation = "portrait",
}) {
  if (!items || items.length === 0) {
    throw new Error("No participants found for the selected filters.");
  }

  const isLandscape = orientation === "landscape";
  const pageSizeCss = isLandscape ? "A4 landscape" : "A4 portrait";
  const previewMaxWidth = isLandscape ? "297mm" : "210mm";
  const orientationLabel = isLandscape ? "A4 Landscape (297 × 210 mm)" : "A4 Portrait (210 × 297 mm)";

  const groups = [];
  if (layoutMode === "per_unit") {
    const map = new Map();
    for (const s of items) {
      const sectorKey = String(s.sectorId || s.sectorName || "").trim().toLowerCase();
      const unitKey = String(s.unitId || s.unitName || "Unassigned").trim().toLowerCase();
      const key = `${sectorKey}::${unitKey}`;
      if (!map.has(key)) {
        map.set(key, {
          unitName: s.unitName || "Unassigned Unit",
          sectorName: s.sectorName || "—",
          title: s.unitName || "Unassigned Unit",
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
      const key = String(s.sectorId || s.sectorName || "Unassigned").trim().toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          unitName: "All Units",
          sectorName: s.sectorName || "Unassigned",
          title: `Sector: ${s.sectorName || "Unassigned"}`,
          showUnitCol: true,
          rows: [],
        });
      }
      map.get(key).rows.push(s);
    }
    groups.push(...map.values());
  } else {
    groups.push({
      unitName: "All Units",
      sectorName: "All Selected Sectors",
      title: "Consolidated Participant List",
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

  const fields = Array.isArray(form?.fields) ? form.fields : [];
  const classField = fields.find((f) => /^(class|grade|category|std|standard)$/i.test((f.label || "").trim()));
  const phoneFields = fields.filter(
    (f) => f.type === "phone" || /mobile|phone|whatsapp|contact/i.test(f.label || "")
  );

  const resolveClassAndMobile = (s) => {
    const rawClass = s.classFilterValue || (classField ? s.data?.[classField.id] : "") || "";
    const classVal = String(rawClass || "").trim();

    let mobileVal = "";
    for (const pf of phoneFields) {
      const candidate = String(s.data?.[pf.id] || "").trim();
      const digits = candidate.replace(/\D/g, "");
      if (digits.length >= 7 && !/^0+$/.test(digits)) {
        mobileVal = candidate;
        break;
      }
    }
    if (!mobileVal) {
      const fallback = String(s.mobileNumber || "").trim();
      const digits = fallback.replace(/\D/g, "");
      if (digits.length >= 7 && !/^0+$/.test(digits)) {
        mobileVal = fallback;
      }
    }

    return [classVal, mobileVal].filter(Boolean).join(" · ") || "—";
  };

  const sectionsHtml = groups
    .map((grp, gIdx) => {
      const colCount = grp.showUnitCol ? 6 : 5;
      const rowsHtml = grp.rows
        .map((s, idx) => {
          const classOrMobile = resolveClassAndMobile(s);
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
          <table class="sig-table">
            <colgroup>
              <col class="col-sl" />
              <col class="col-reg" />
              <col class="col-name" />
              <col class="col-info" />
              ${grp.showUnitCol ? `<col class="col-unit" />` : ""}
              <col class="col-sig" />
            </colgroup>
            <thead>
              <tr class="sheet-header-row">
                <th colspan="${colCount}" class="sheet-header-cell">
                  <div class="sheet-header">
                    <div class="sheet-brand">
                      ${effectiveLogo ? `<img src="${esc(effectiveLogo)}" alt="Logo" class="sheet-logo" />` : ""}
                      <div>
                        <div class="sheet-program">${esc(form.title)}</div>
                        <div class="sheet-meta">${esc(divisionName)} · Sector: <strong>${esc(grp.sectorName)}</strong></div>
                      </div>
                    </div>
                    <div class="sheet-right">
                      <div class="sheet-group-title">${esc(grp.title)}</div>
                      <div class="sheet-count">Total Participants: <strong>${grp.rows.length}</strong> · Date: ${esc(printedDate)}</div>
                    </div>
                  </div>
                </th>
              </tr>
              <tr class="sig-col-headers">
                <th class="col-sl">Sl.</th>
                <th class="col-reg">Registration ID</th>
                <th class="col-name">Participant Name</th>
                <th class="col-info">Class / Mobile Number</th>
                ${grp.showUnitCol ? `<th class="col-unit">Unit</th>` : ""}
                <th class="col-sig">Signature</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>

          <footer class="sheet-footer">
            <span>${esc(divisionName)} — ${esc(grp.title)} — Attendance &amp; Signature Sheet</span>
            <span>Sheet ${gIdx + 1} of ${groups.length}</span>
          </footer>
        </section>
      `;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${esc(form.title)} — Attendance &amp; Signature Sheet</title>
  <style>
    @page { size: ${pageSizeCss}; margin: 10mm 10mm 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Segoe UI", system-ui, -apple-system, Arial, sans-serif;
      color: #111827;
      margin: 0;
      padding: 16px;
      background: #f3f4f6;
      font-size: 11.5px;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .print-toolbar {
      max-width: ${previewMaxWidth};
      margin: 0 auto 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      padding: 10px 14px;
    }
    .print-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .orientation-badge {
      background: #ede9fe;
      color: #5b21b6;
      font-size: 11px;
      font-weight: 700;
      padding: 3px 8px;
      border-radius: 999px;
    }
    .print-btn {
      background: #7c3aed;
      color: #fff;
      border: none;
      border-radius: 6px;
      padding: 8px 16px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .sheet-page {
      max-width: ${previewMaxWidth};
      margin: 0 auto 20px;
      background: #ffffff;
      padding: 14px 16px;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
    }
    .sig-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    .sig-table thead {
      display: table-header-group;
    }
    .sheet-header-cell {
      background: #ffffff !important;
      border: none !important;
      padding: 0 0 8px 0 !important;
      text-align: left !important;
      text-transform: none !important;
      letter-spacing: normal !important;
      font-weight: normal !important;
    }
    .sheet-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      border-bottom: 2px solid #1e293b;
      padding-bottom: 8px;
    }
    .sheet-brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .sheet-logo {
      max-height: 44px;
      max-width: 105px;
      object-fit: contain;
    }
    .sheet-program {
      font-size: 16px;
      font-weight: 700;
      color: #111827;
      line-height: 1.2;
    }
    .sheet-meta {
      font-size: 11px;
      color: #374151;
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
      color: #374151;
      margin-top: 2px;
    }
    .sig-col-headers th {
      background: #f1f5f9;
      color: #0f172a;
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      border: 1px solid #334155;
      padding: 7px 6px;
      text-align: left;
    }
    .sig-table tbody td {
      border: 1px solid #334155;
      padding: 6px;
      height: 36px;
      vertical-align: middle;
      word-wrap: break-word;
      overflow-wrap: anywhere;
    }
    .sig-table tbody tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .col-sl { width: 11mm; text-align: center !important; }
    .col-reg { width: ${isLandscape ? "38mm" : "32mm"}; font-family: monospace; font-size: 10.5px; }
    .col-name { font-weight: 600; }
    .col-info { width: ${isLandscape ? "48mm" : "36mm"}; font-size: 10.5px; color: #1f2937; }
    .col-unit { width: ${isLandscape ? "36mm" : "28mm"}; font-size: 10.5px; }
    .col-sig { width: ${isLandscape ? "64mm" : "46mm"}; }
    .sheet-footer {
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      color: #4b5563;
      margin-top: 8px;
      padding-top: 5px;
      border-top: 1px solid #cbd5e1;
    }
    @media print {
      body { background: #fff; padding: 0; }
      .print-toolbar { display: none; }
      .sheet-page {
        max-width: none;
        width: 100%;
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
    <div class="print-meta">
      <span style="font-weight:600;">Print Preview (${groups.length} Sheet${groups.length === 1 ? "" : "s"} · ${items.length} Participants)</span>
      <span class="orientation-badge">${orientationLabel}</span>
    </div>
    <button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
  </div>
  ${sectionsHtml}
</body>
</html>`;
}

/**
 * Generates a print-ready A4 Attendance & Signature Sheet in a new window.
 */
export function openSignatureSheetPrintWindow(options) {
  const html = buildSignatureSheetHtml(options);
  const win = window.open("", "_blank");
  if (!win) {
    throw new Error("Pop-up blocked. Please allow pop-ups to open the print-ready signature sheet.");
  }
  win.document.write(html);
  win.document.close();
}

/**
 * Deduplicates submissions by id or registrationNumber to prevent duplicate participants.
 */
function deduplicateSubmissions(items = []) {
  const seen = new Set();
  const result = [];
  for (const s of items) {
    const key = s.id || s.registrationNumber || `${s.applicantName || ""}::${s.unitId || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(s);
  }
  return result;
}

/**
 * Formats a WhatsApp-ready participant report (Unit-wise or Complete Sector).
 * Excludes private fields (mobile numbers, emails) and calculates totals from actual records.
 */
export function buildWhatsAppReportMessage({
  formTitle = "BIENNALE",
  divisionName = "BADIADKA Division",
  reportType = "unit",
  sectorName = "",
  unitName = "",
  items = [],
}) {
  const uniqueItems = deduplicateSubmissions(items);
  if (uniqueItems.length === 0) {
    throw new Error("No registered participants found for the selected criteria.");
  }

  const formatLine = (s, idx) => {
    const name = (s.applicantName || "Unnamed Participant").trim();
    const regId = (s.registrationNumber || s.id || "").trim();
    const cls = (s.classFilterValue || "").trim();
    const base = regId ? `${idx + 1}. ${name} – ${regId}` : `${idx + 1}. ${name}`;
    return cls ? `${base} (${cls})` : base;
  };

  const upperTitle = (formTitle || "BIENNALE").trim().toUpperCase();

  if (reportType === "sector") {
    const unitMap = new Map();
    for (const s of uniqueItems) {
      const uName = (s.unitName || "Unassigned Unit").trim();
      const uKey = (s.unitId || uName).trim().toLowerCase();
      if (!unitMap.has(uKey)) {
        unitMap.set(uKey, { name: uName, rows: [] });
      }
      unitMap.get(uKey).rows.push(s);
    }

    const unitBlocks = Array.from(unitMap.values()).map((grp) => {
      const lines = grp.rows.map((s, idx) => formatLine(s, idx)).join("\n");
      return `*UNIT: ${grp.name}*\nTotal Participants: ${grp.rows.length}\n\n${lines}`;
    });

    return [
      `*${upperTitle} – SECTOR PARTICIPANT REPORT*`,
      "",
      `*${divisionName}*`,
      "",
      `Registration Form: ${formTitle}`,
      `Sector: ${sectorName || uniqueItems[0]?.sectorName || "—"}`,
      "",
      unitBlocks.join("\n\n"),
      "",
      "*SECTOR SUMMARY*",
      "",
      `Total Units: ${unitMap.size}`,
      `Total Participants: ${uniqueItems.length}`,
    ].join("\n");
  }

  // Default: Unit-wise Participant Report
  const lines = uniqueItems.map((s, idx) => formatLine(s, idx)).join("\n");
  const resolvedSector = sectorName || uniqueItems[0]?.sectorName || "—";
  const resolvedUnit = unitName || uniqueItems[0]?.unitName || "—";

  return [
    `*${upperTitle} – PARTICIPANT REPORT*`,
    "",
    `*${divisionName}*`,
    "",
    `Registration Form: ${formTitle}`,
    "",
    `Sector: ${resolvedSector}`,
    `Unit: ${resolvedUnit}`,
    "",
    `Total Participants: ${uniqueItems.length}`,
    "",
    "*Participant Details*",
    "",
    lines,
    "",
    `*Total Registered: ${uniqueItems.length}*`,
  ].join("\n");
}

/**
 * Extracts category/class rows from a form definition and aggregate byClass map,
 * ensuring all configured options appear (including 0-count entries), sorted descending.
 */
export function buildCategoryCountRows(form, byClass = {}) {
  const countsMap = new Map();

  for (const [k, v] of Object.entries(byClass || {})) {
    const label = String(k || "").trim();
    if (!label) continue;
    countsMap.set(label, Number(v || 0));
  }

  const fields = Array.isArray(form?.fields) ? form.fields : [];
  for (const f of fields) {
    if (/^(class|grade|category)$/i.test((f.label || "").trim()) && Array.isArray(f.options)) {
      for (const opt of f.options) {
        const label = String(opt || "").trim();
        if (label && !countsMap.has(label)) {
          countsMap.set(label, 0);
        }
      }
      break;
    }
  }

  return Array.from(countsMap.entries())
    .map(([name, count]) => ({ name, count: Number(count || 0) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * Formats a privacy-safe, counts-only WhatsApp summary message.
 * NEVER includes individual participant names, phone numbers, or personal data.
 */
export function buildWhatsAppCountSummaryMessage({
  formTitle = "REGISTRATION",
  organizationName = "",
  scopeType = "sector",
  scopeSubtitle = "",
  rows = [],
  totalCount = null,
}) {
  const upperForm = (formTitle || "REGISTRATION").trim().toUpperCase();
  const subtitleMap = {
    sector: "REGISTRATION",
    unit: scopeSubtitle ? `UNIT-WISE REGISTRATION (${scopeSubtitle.trim().toUpperCase()})` : "UNIT-WISE REGISTRATION",
    category: "CATEGORY-WISE REGISTRATION",
  };
  const headerSubtitle = subtitleMap[scopeType] || "REGISTRATION";

  const sorted = [...rows]
    .map((r) => ({
      name: String(r.name || "").trim(),
      count: Math.max(0, Number(r.count || 0)),
    }))
    .filter((r) => r.name.length > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const TAG_ICON = "\u{1F3F7}\uFE0F";
  const TOP_ICON = "\u{1F51D}";
  const ALERT_ICON = "\u2757";
  const COPYRIGHT_ICON = "\u00A9\uFE0F";

  const lines = sorted.map((item, idx) => {
    const padded = String(item.count).padStart(2, "0");
    let badge = "";
    if (idx === 0 && item.count > 0) {
      badge = ` ${TOP_ICON}`;
    } else if (item.count <= 2) {
      badge = ` ${ALERT_ICON}`;
    }
    return `${TAG_ICON} ${item.name.toUpperCase()} - ${padded}${badge}`;
  });

  const computedTotal = sorted.reduce((acc, r) => acc + r.count, 0);
  const resolvedTotal =
    totalCount !== null && totalCount !== undefined ? Math.max(0, Number(totalCount)) : computedTotal;
  const paddedTotal = String(resolvedTotal).padStart(2, "0");
  const resolvedOrgName = String(organizationName || "").trim().toUpperCase() || "SMILE";
  const footerText = resolvedOrgName.endsWith("BADIADKA")
    ? resolvedOrgName
    : `${resolvedOrgName} BADIADKA`;

  return [
    `*${upperForm}*`,
    `*${headerSubtitle}*`,
    "",
    ...(lines.length > 0 ? lines : ["No items available."]),
    "",
    `TOTAL - ${paddedTotal}`,
    "",
    `${COPYRIGHT_ICON} ${footerText}`,
  ].join("\n");
}

/**
 * Opens WhatsApp with the given message when within safe URI length limits.
 * For long messages (e.g. 50+ units) that exceed Windows/WhatsApp URI limits and
 * corrupt multi-byte UTF-8 emojis, copies the clean UTF-8 text to clipboard instead.
 */
export async function shareTextToWhatsApp(message) {
  const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
  if (url.length <= 1800) {
    window.open(url, "_blank", "noopener,noreferrer");
    return { mode: "url" };
  }

  try {
    await navigator.clipboard.writeText(message);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = message;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  return { mode: "clipboard" };
}
