const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { admin, db, assertSuperAdmin, logAudit } = require("./shared");

/**
 * Super Admin function to assign/update admin roles (Custom Claims + adminUsers doc).
 */
exports.manageAdminRole = onCall({ region: "asia-south1", cors: true }, async (request) => {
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

function validateEmail(email) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new HttpsError("invalid-argument", "A valid email address is required.");
  }
  return normalized;
}

function validatePassword(password) {
  const pwd = String(password || "");
  if (pwd.length < 6) {
    throw new HttpsError("invalid-argument", "Password must be at least 6 characters long.");
  }
  return pwd;
}

async function assertDivisionExists(divisionId) {
  const divId = String(divisionId || "").trim();
  if (!divId) {
    throw new HttpsError("invalid-argument", "A valid Division ID is required.");
  }
  const snap = await db.collection("organizations").doc(divId).get();
  if (!snap.exists) {
    throw new HttpsError("not-found", `Division "${divId}" does not exist.`);
  }
  return { id: snap.id, ...snap.data() };
}

/**
 * Super Admin: Create a new Division Admin in Firebase Auth + adminUsers.
 */
exports.createDivisionAdmin = onCall({ region: "asia-south1", cors: true }, async (request) => {
  const actor = await assertSuperAdmin(request);
  const { divisionId, name, email, password, active = true } = request.data || {};

  const division = await assertDivisionExists(divisionId);
  const cleanName = String(name || "").trim();
  if (!cleanName || cleanName.length > 120) {
    throw new HttpsError("invalid-argument", "Admin name (1–120 characters) is required.");
  }
  const cleanEmail = validateEmail(email);
  const cleanPassword = validatePassword(password);
  const isActive = Boolean(active);

  let userRecord;
  try {
    userRecord = await admin.auth().createUser({
      email: cleanEmail,
      password: cleanPassword,
      displayName: cleanName,
      disabled: !isActive,
    });
  } catch (err) {
    if (err?.code === "auth/email-already-exists") {
      throw new HttpsError("already-exists", `An account with email ${cleanEmail} already exists.`);
    }
    throw new HttpsError("internal", err?.message || "Failed to create Firebase Auth user.");
  }

  const claims = {
    role: "division_admin",
    divisionId: division.id,
    active: isActive,
  };
  await admin.auth().setCustomUserClaims(userRecord.uid, claims);

  const now = admin.firestore.FieldValue.serverTimestamp();
  await db
    .collection("adminUsers")
    .doc(userRecord.uid)
    .set({
      uid: userRecord.uid,
      email: cleanEmail,
      name: cleanName,
      displayName: cleanName,
      role: "division_admin",
      divisionId: division.id,
      active: isActive,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.uid,
      updatedBy: actor.uid,
    });

  await logAudit(actor, "DIVISION_ADMIN_CREATE", "adminUser", userRecord.uid, {
    email: cleanEmail,
    name: cleanName,
    divisionId: division.id,
    active: isActive,
  });

  return {
    ok: true,
    uid: userRecord.uid,
    email: cleanEmail,
    name: cleanName,
    divisionId: division.id,
    role: "division_admin",
    active: isActive,
  };
});

/**
 * Super Admin: Update a Division Admin's details, assigned division, or active status.
 */
exports.updateDivisionAdmin = onCall({ region: "asia-south1", cors: true }, async (request) => {
  const actor = await assertSuperAdmin(request);
  const { uid, divisionId, name, email, active } = request.data || {};
  const targetUid = String(uid || "").trim();
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "Target admin UID is required.");
  }

  const adminRef = db.collection("adminUsers").doc(targetUid);
  const existingSnap = await adminRef.get();
  if (!existingSnap.exists) {
    throw new HttpsError("not-found", "Admin profile not found.");
  }
  const existing = existingSnap.data() || {};
  if (existing.role === "super_admin") {
    throw new HttpsError("permission-denied", "Super Admin accounts cannot be modified here.");
  }

  const division = await assertDivisionExists(divisionId || existing.divisionId);
  const cleanName = String(name ?? existing.name ?? existing.displayName ?? "").trim();
  if (!cleanName || cleanName.length > 120) {
    throw new HttpsError("invalid-argument", "Admin name (1–120 characters) is required.");
  }
  const cleanEmail = validateEmail(email ?? existing.email);
  const isActive = active === undefined ? Boolean(existing.active) : Boolean(active);

  await admin.auth().updateUser(targetUid, {
    email: cleanEmail,
    displayName: cleanName,
    disabled: !isActive,
  });

  await admin.auth().setCustomUserClaims(targetUid, {
    role: "division_admin",
    divisionId: division.id,
    active: isActive,
  });

  if (!isActive) {
    await admin.auth().revokeRefreshTokens(targetUid);
  }

  await adminRef.set(
    {
      email: cleanEmail,
      name: cleanName,
      displayName: cleanName,
      role: "division_admin",
      divisionId: division.id,
      active: isActive,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedBy: actor.uid,
    },
    { merge: true }
  );

  await logAudit(actor, "DIVISION_ADMIN_UPDATE", "adminUser", targetUid, {
    email: cleanEmail,
    name: cleanName,
    divisionId: division.id,
    active: isActive,
  });

  return { ok: true, uid: targetUid };
});

/**
 * Super Admin: Reset a Division Admin's password without storing plain-text passwords in Firestore.
 */
exports.resetDivisionAdminPassword = onCall({ region: "asia-south1", cors: true }, async (request) => {
  const actor = await assertSuperAdmin(request);
  const { uid, newPassword } = request.data || {};
  const targetUid = String(uid || "").trim();
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "Target admin UID is required.");
  }

  const existingSnap = await db.collection("adminUsers").doc(targetUid).get();
  if (!existingSnap.exists) {
    throw new HttpsError("not-found", "Admin profile not found.");
  }
  if (existingSnap.data()?.role === "super_admin") {
    throw new HttpsError("permission-denied", "Cannot reset Super Admin password from this action.");
  }

  const cleanPassword = validatePassword(newPassword);
  await admin.auth().updateUser(targetUid, { password: cleanPassword });
  await admin.auth().revokeRefreshTokens(targetUid);

  await logAudit(actor, "DIVISION_ADMIN_PASSWORD_RESET", "adminUser", targetUid, {
    email: existingSnap.data()?.email || "",
  });

  return { ok: true, uid: targetUid };
});

/**
 * Super Admin: Delete a Division Admin account from Firebase Auth and adminUsers.
 */
exports.deleteDivisionAdmin = onCall({ region: "asia-south1", cors: true }, async (request) => {
  const actor = await assertSuperAdmin(request);
  const { uid } = request.data || {};
  const targetUid = String(uid || "").trim();
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "Target admin UID is required.");
  }
  if (targetUid === actor.uid) {
    throw new HttpsError("permission-denied", "You cannot delete your own active Super Admin account.");
  }

  const adminRef = db.collection("adminUsers").doc(targetUid);
  const existingSnap = await adminRef.get();
  if (existingSnap.exists && existingSnap.data()?.role === "super_admin") {
    throw new HttpsError("permission-denied", "Super Admin accounts cannot be deleted.");
  }

  try {
    await admin.auth().deleteUser(targetUid);
  } catch (err) {
    if (err?.code !== "auth/user-not-found") {
      throw new HttpsError("internal", err?.message || "Failed to delete Firebase Auth user.");
    }
  }

  await adminRef.delete();

  await logAudit(actor, "DIVISION_ADMIN_DELETE", "adminUser", targetUid, {
    email: existingSnap.data()?.email || "",
    divisionId: existingSnap.data()?.divisionId || "",
  });

  return { ok: true, uid: targetUid };
});
