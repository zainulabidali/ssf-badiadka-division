const { onCall, HttpsError } = require("firebase-functions/v2/https");
const XLSX = require("xlsx");
const { db, assertDivisionAdmin, logAudit } = require("./shared");

/**
 * Server-side paginated export of registration submissions to XLSX or CSV.
 * Avoids loading large datasets into browser memory.
 */
exports.exportSubmissions = onCall(
  { region: "asia-south1", timeoutSeconds: 60, memory: "512MiB" },
  async (request) => {
    const actor = await assertDivisionAdmin(request);
    const { formId, sectorId, unitId, status, classFilterValue, format = "xlsx" } =
      request.data || {};

    if (!formId) {
      throw new HttpsError("invalid-argument", "formId is required.");
    }

    const formSnap = await db.collection("registrationForms").doc(String(formId)).get();
    if (!formSnap.exists) {
      throw new HttpsError("not-found", "Registration form not found.");
    }
    const form = formSnap.data();
    const dynamicFields = (form.fields || []).filter(
      (f) => !["section_heading", "instructions"].includes(f.type)
    );

    let baseQuery = formSnap.ref.collection("submissions");
    if (sectorId) baseQuery = baseQuery.where("sectorId", "==", String(sectorId));
    if (unitId) baseQuery = baseQuery.where("unitId", "==", String(unitId));
    if (status) baseQuery = baseQuery.where("status", "==", String(status));
    if (classFilterValue) baseQuery = baseQuery.where("classFilterValue", "==", String(classFilterValue));
    baseQuery = baseQuery.orderBy("submittedAt", "desc");

    const rows = [];
    let lastDoc = null;
    const PAGE_SIZE = 500;
    const MAX_ROWS = 10000;

    while (rows.length < MAX_ROWS) {
      let q = baseQuery.limit(PAGE_SIZE);
      if (lastDoc) q = q.startAfter(lastDoc);
      const snap = await q.get();
      if (snap.empty) break;

      for (const doc of snap.docs) {
        const s = doc.data();
        const row = {
          "Registration ID": s.registrationNumber || doc.id,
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
        rows.push(row);
      }

      if (snap.size < PAGE_SIZE) break;
      lastDoc = snap.docs[snap.docs.length - 1];
    }

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Registrations");

    const isCsv = format === "csv";
    const buffer = isCsv
      ? Buffer.from(XLSX.utils.sheet_to_csv(ws), "utf8")
      : XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

    await logAudit(actor, "EXPORT_SUBMISSIONS", "registrationForm", formId, {
      rowCount: rows.length,
      format,
    });

    return {
      filename: `${form.slug || formId}-registrations.${isCsv ? "csv" : "xlsx"}`,
      mimeType: isCsv
        ? "text/csv;charset=utf-8"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      base64: buffer.toString("base64"),
      rowCount: rows.length,
    };
  }
);
