const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { admin, db, SHARD_COUNT, assertDivisionAdmin, logAudit } = require("./shared");

/**
 * Admin action on a submission: approve, reject, update, or delete.
 * Keeps shards and auditLogs consistent.
 */
exports.adminSubmissionAction = onCall({ region: "asia-south1" }, async (request) => {
  const actor = await assertDivisionAdmin(request);
  const { formId, submissionId, action, updates } = request.data || {};

  if (!formId || !submissionId || !["approve", "reject", "update", "delete"].includes(action)) {
    throw new HttpsError("invalid-argument", "Invalid formId, submissionId, or action.");
  }

  const formRef = db.collection("registrationForms").doc(String(formId));
  const subRef = formRef.collection("submissions").doc(String(submissionId));
  const shardRef = formRef.collection("shards").doc(String(Math.floor(Math.random() * SHARD_COUNT)));

  let deletedSubmissionData = null;
  await db.runTransaction(async (tx) => {
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists) {
      throw new HttpsError("not-found", "Submission not found.");
    }
    const current = subSnap.data();
    const now = admin.firestore.FieldValue.serverTimestamp();

    if (action === "delete") {
      deletedSubmissionData = current;
      tx.delete(subRef);
      const dec = {
        total: admin.firestore.FieldValue.increment(-1),
        [`bySector.${current.sectorId}`]: admin.firestore.FieldValue.increment(-1),
        [`byUnit.${current.unitId}`]: admin.firestore.FieldValue.increment(-1),
        [`byStatus.${current.status || "pending"}`]: admin.firestore.FieldValue.increment(-1),
        updatedAt: now,
      };
      if (current.classFilterValue) {
        const safeClassKey = current.classFilterValue.replace(/[.$/[\]#]/g, "_");
        dec[`byClass.${safeClassKey}`] = admin.firestore.FieldValue.increment(-1);
      }
      tx.set(shardRef, dec, { merge: true });
      return;
    }

    const patch = { updatedAt: now };
    const historyEntry = {
      editedBy: actor.email || actor.uid,
      editedAt: new Date().toISOString(),
      action,
    };

    if (action === "approve" || action === "reject") {
      const nextStatus = action === "approve" ? "approved" : "rejected";
      if (current.status !== nextStatus) {
        patch.status = nextStatus;
        tx.set(
          shardRef,
          {
            [`byStatus.${current.status || "pending"}`]: admin.firestore.FieldValue.increment(-1),
            [`byStatus.${nextStatus}`]: admin.firestore.FieldValue.increment(1),
            updatedAt: now,
          },
          { merge: true }
        );
      }
      historyEntry.changesSummary = `Status changed from ${current.status} to ${nextStatus}`;
    } else if (action === "update" && updates && typeof updates === "object") {
      if (updates.applicantName) {
        patch.applicantName = String(updates.applicantName).trim();
        patch.applicantNameLower = patch.applicantName.toLowerCase();
      }
      if (updates.mobileNumber) {
        patch.mobileNumber = String(updates.mobileNumber).replace(/\D/g, "");
      }
      if (updates.data && typeof updates.data === "object") {
        patch.data = { ...(current.data || {}), ...updates.data };
      }
      historyEntry.changesSummary = "Admin edited submission fields";
    }

    patch.editHistory = admin.firestore.FieldValue.arrayUnion(historyEntry);
    tx.update(subRef, patch);
  });

  if (action === "delete" && deletedSubmissionData?.data) {
    const bucket = admin.storage().bucket();
    const prefix = `public-uploads/${String(formId)}/`;
    for (const val of Object.values(deletedSubmissionData.data)) {
      if (val && typeof val === "object" && typeof val.path === "string" && val.path.startsWith(prefix)) {
        await bucket.file(val.path).delete({ ignoreNotFound: true }).catch(() => {});
      }
    }
  }

  await logAudit(actor, `SUBMISSION_${action.toUpperCase()}`, "submission", submissionId, {
    formId,
  });

  return { ok: true };
});

/**
 * Consolidates the 10 shard documents into aggregates/summary and updates
 * registrationForms/{formId}.submissionCount. Costs at most 10 reads.
 */
exports.syncFormAggregates = onCall({ region: "asia-south1" }, async (request) => {
  await assertDivisionAdmin(request);
  const { formId } = request.data || {};
  if (!formId) {
    throw new HttpsError("invalid-argument", "formId is required.");
  }

  const formRef = db.collection("registrationForms").doc(String(formId));
  const shardsSnap = await formRef.collection("shards").get();

  const summary = {
    total: 0,
    bySector: {},
    byUnit: {},
    byClass: {},
    byStatus: { pending: 0, approved: 0, rejected: 0 },
    lastSyncedAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  for (const doc of shardsSnap.docs) {
    const s = doc.data();
    summary.total += Number(s.total || 0);
    for (const [k, v] of Object.entries(s.bySector || {})) {
      summary.bySector[k] = (summary.bySector[k] || 0) + Number(v || 0);
    }
    for (const [k, v] of Object.entries(s.byUnit || {})) {
      summary.byUnit[k] = (summary.byUnit[k] || 0) + Number(v || 0);
    }
    for (const [k, v] of Object.entries(s.byClass || {})) {
      summary.byClass[k] = (summary.byClass[k] || 0) + Number(v || 0);
    }
    for (const [k, v] of Object.entries(s.byStatus || {})) {
      summary.byStatus[k] = (summary.byStatus[k] || 0) + Number(v || 0);
    }
  }

  const batch = db.batch();
  batch.set(formRef.collection("aggregates").doc("summary"), summary);
  batch.update(formRef, { submissionCount: Math.max(0, summary.total) });
  await batch.commit();

  return summary;
});

/**
 * Writes an audit log from an authenticated Admin client action.
 */
exports.writeAuditLog = onCall({ region: "asia-south1" }, async (request) => {
  const actor = await assertDivisionAdmin(request);
  const { action, targetType, targetId, details } = request.data || {};
  if (!action || !targetType) {
    throw new HttpsError("invalid-argument", "action and targetType are required.");
  }
  await logAudit(actor, String(action), String(targetType), targetId || "", details || {});
  return { ok: true };
});
