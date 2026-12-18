const crypto = require("crypto");
const cors = require("cors")({ origin: true });
const { onRequest } = require("firebase-functions/v2/https");
const { admin, db, SHARD_COUNT } = require("./shared");
const { validateSubmissionPayload } = require("./validation");

function generateRegistrationNumber() {
  const year = new Date().getFullYear();
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `BDK-${year}-${rand}`;
}

/**
 * Public high-concurrency registration endpoint.
 * Handles App Check (when ENFORCE_APP_CHECK=true), idempotency, schema validation,
 * active sector/unit/scope verification, and sharded counter increments.
 */
exports.submitRegistration = onRequest(
  {
    region: "asia-south1",
    maxInstances: 50,
    timeoutSeconds: 30,
  },
  (req, res) => {
    cors(req, res, async () => {
      if (req.method !== "POST") {
        return res.status(405).json({ error: "Method not allowed" });
      }

      // Optional strict App Check enforcement in production
      if (process.env.ENFORCE_APP_CHECK === "true") {
        const appCheckToken = req.header("X-Firebase-AppCheck");
        if (!appCheckToken) {
          return res.status(401).json({ error: "App Check token missing." });
        }
        try {
          await admin.appCheck().verifyToken(appCheckToken);
        } catch (err) {
          return res.status(401).json({ error: "Invalid App Check token." });
        }
      }

      try {
        const body = req.body || {};
        const { formId, idempotencyKey, sectorId, unitId } = body;

        if (!formId || !idempotencyKey || !sectorId || !unitId) {
          return res.status(400).json({
            error: "Missing required fields: formId, idempotencyKey, sectorId, or unitId.",
          });
        }

        const keyHash = crypto
          .createHash("sha256")
          .update(`${formId}:${idempotencyKey}`)
          .digest("hex");

        const formRef = db.collection("registrationForms").doc(String(formId));
        const sectorRef = db.collection("sectors").doc(String(sectorId));
        const unitRef = db.collection("units").doc(String(unitId));
        const idemRef = db.collection("idempotencyKeys").doc(keyHash);

        // Fetch form, sector, unit in parallel before transaction
        const [formSnap, sectorSnap, unitSnap] = await Promise.all([
          formRef.get(),
          sectorRef.get(),
          unitRef.get(),
        ]);

        if (!formSnap.exists) {
          return res.status(404).json({ error: "Registration form not found." });
        }

        const form = { id: formSnap.id, ...formSnap.data() };
        const sectorDoc = sectorSnap.exists ? { id: sectorSnap.id, ...sectorSnap.data() } : null;
        const unitDoc = unitSnap.exists ? { id: unitSnap.id, ...unitSnap.data() } : null;

        const validation = validateSubmissionPayload(form, body, sectorDoc, unitDoc);
        if (!validation.valid) {
          return res.status(400).json({
            error: validation.errors[0],
            errors: validation.errors,
          });
        }

        const shardId = String(Math.floor(Math.random() * SHARD_COUNT));
        const shardRef = formRef.collection("shards").doc(shardId);
        const submissionRef = formRef.collection("submissions").doc();
        const regNumber = generateRegistrationNumber();

        const result = await db.runTransaction(async (tx) => {
          const existingIdem = await tx.get(idemRef);
          if (existingIdem.exists) {
            const existing = existingIdem.data();
            return {
              duplicate: true,
              submissionId: existing.submissionId,
              registrationNumber: existing.registrationNumber,
            };
          }

          const now = admin.firestore.FieldValue.serverTimestamp();
          const submissionDoc = {
            registrationNumber: regNumber,
            formId: form.id,
            formVersion: form.currentVersion || 1,
            idempotencyKey: String(idempotencyKey),
            applicantName: validation.applicantName,
            applicantNameLower: validation.applicantNameLower,
            mobileNumber: validation.mobileNumber,
            sectorId: sectorDoc.id,
            sectorName: sectorDoc.name,
            unitId: unitDoc.id,
            unitName: unitDoc.name,
            classFilterValue: validation.classFilterValue || null,
            data: validation.sanitizedData,
            status: "pending",
            submittedAt: now,
            updatedAt: now,
            editHistory: [],
          };

          tx.set(submissionRef, submissionDoc);
          tx.set(idemRef, {
            formId: form.id,
            submissionId: submissionRef.id,
            registrationNumber: regNumber,
            createdAt: now,
          });

          const shardUpdate = {
            total: admin.firestore.FieldValue.increment(1),
            [`bySector.${sectorDoc.id}`]: admin.firestore.FieldValue.increment(1),
            [`byUnit.${unitDoc.id}`]: admin.firestore.FieldValue.increment(1),
            "byStatus.pending": admin.firestore.FieldValue.increment(1),
            updatedAt: now,
          };
          if (validation.classFilterValue) {
            const safeClassKey = validation.classFilterValue.replace(/[.$/[\]#]/g, "_");
            shardUpdate[`byClass.${safeClassKey}`] = admin.firestore.FieldValue.increment(1);
          }
          tx.set(shardRef, shardUpdate, { merge: true });

          return {
            duplicate: false,
            submissionId: submissionRef.id,
            registrationNumber: regNumber,
          };
        });

        return res.status(200).json(result);
      } catch (err) {
        console.error("submitRegistration error:", err);
        return res.status(500).json({ error: "Internal server error while submitting registration." });
      }
    });
  }
);
