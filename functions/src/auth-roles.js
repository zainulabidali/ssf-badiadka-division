const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { admin, db, assertSuperAdmin, logAudit } = require("./shared");

/**
 * Super Admin function to assign/update admin roles (Custom Claims + adminUsers doc).
 */
exports.manageAdminRole = onCall({ region: "asia-south1" }, async (request) => {
  await assertSuperAdmin(request);

  const { email, role, active = true, sectorId = null, unitId = null } = request.data || {};
  if (!email || !["super_admin", "division_admin", "sector_admin", "unit_admin"].includes(role)) {
    throw new HttpsError("invalid-argument", "Valid email and role are required.");
  }

  let userRecord;
  try {
    userRecord = await admin.auth().getUserByEmail(String(email).trim());
  } catch (err) {
    throw new HttpsError("not-found", `No Firebase Auth user found for ${email}.`);
  }

  const claims = active ? { role, sectorId, unitId, active: true } : { role: null, active: false };
  await admin.auth().setCustomUserClaims(userRecord.uid, claims);

  await db
    .collection("adminUsers")
    .doc(userRecord.uid)
    .set(
      {
        email: userRecord.email,
        displayName: userRecord.displayName || userRecord.email,
        role,
        sectorId,
        unitId,
        active: Boolean(active),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

  await logAudit(
    {
      uid: request.auth.uid,
      email: request.auth.token.email || "",
      role: "super_admin",
    },
    "ADMIN_ROLE_UPDATE",
    "adminUser",
    userRecord.uid,
    { email: userRecord.email, role, active }
  );

  return { ok: true, uid: userRecord.uid };
});
