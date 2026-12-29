const cors = require("cors")({ origin: true });
const { onRequest } = require("firebase-functions/v2/https");
const { db } = require("./shared");

/**
 * Secure participant E-Pass retrieval endpoint.
 * Verifies formId + registrationNumber + registered mobileNumber (last 10 digits)
 * before returning only the fields needed to render the participant's E-Pass.
 */
exports.retrieveEPass = onRequest(
  {
    region: "asia-south1",
    maxInstances: 20,
    timeoutSeconds: 15,
  },
  (req, res) => {
    cors(req, res, async () => {
      if (req.method !== "POST") {
        return res.status(405).json({ error: "Method not allowed" });
      }

      try {
        const { formId, registrationNumber, mobileNumber } = req.body || {};
        const cleanFormId = String(formId || "").trim();
        const cleanRegId = String(registrationNumber || "").trim().toUpperCase();
        const cleanDigits = String(mobileNumber || "").replace(/\D/g, "");

        if (!cleanFormId || !cleanRegId || cleanDigits.length < 10) {
          return res.status(400).json({
            error: "Registration Number and 10-digit Mobile Number are required.",
          });
        }

        const formSnap = await db.collection("registrationForms").doc(cleanFormId).get();
        if (!formSnap.exists) {
          return res.status(404).json({ error: "Registration form not found." });
        }

        const form = formSnap.data();
        if (!form?.settings?.ePass?.enabled) {
          return res.status(400).json({ error: "E-Pass is not enabled for this registration." });
        }

        const subSnap = await db
          .collection("registrationForms")
          .doc(cleanFormId)
          .collection("submissions")
          .where("registrationNumber", "==", cleanRegId)
          .limit(1)
          .get();

        if (subSnap.empty) {
          return res.status(404).json({ error: "No matching registration found." });
        }

        const docSnap = subSnap.docs[0];
        const sub = docSnap.data();
        if (sub.status === "rejected") {
          return res.status(403).json({ error: "This registration is not eligible for an E-Pass." });
        }

        const storedDigits = String(sub.mobileNumber || "").replace(/\D/g, "");
        if (!storedDigits || storedDigits.slice(-10) !== cleanDigits.slice(-10)) {
          return res.status(403).json({
            error: "Verification failed. Mobile number does not match this registration.",
          });
        }

        return res.status(200).json({
          submission: {
            id: docSnap.id,
            registrationNumber: sub.registrationNumber,
            applicantName: sub.applicantName || "",
            sectorName: sub.sectorName || "",
            unitName: sub.unitName || "",
            data: sub.data || {},
          },
        });
      } catch (err) {
        console.error("retrieveEPass error:", err);
        return res.status(500).json({ error: "Internal server error." });
      }
    });
  }
);
