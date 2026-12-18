const admin = require("firebase-admin");
const { HttpsError } = require("firebase-functions/v2/https");

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();
const SHARD_COUNT = 10;

async function resolveAuthorizedAdmin(request, allowedRoles) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Authentication required.");
  }

  const claimRole = request.auth.token?.role;
  if (allowedRoles.includes(claimRole) && request.auth.token?.active !== false) {
    return {
      uid: request.auth.uid,
      email: request.auth.token.email || "",
      role: claimRole,
    };
  }

  const adminSnap = await db.collection("adminUsers").doc(request.auth.uid).get();
  if (adminSnap.exists) {
    const data = adminSnap.data() || {};
    if (data.active === true && allowedRoles.includes(data.role)) {
      return {
        uid: request.auth.uid,
        email: data.email || request.auth.token.email || "",
        role: data.role,
      };
    }
  }

  throw new HttpsError("permission-denied", "Insufficient permissions. Admin role required.");
}

/**
 * Verifies that the callable request comes from an active Division or Super Admin.
 */
async function assertDivisionAdmin(request) {
  return resolveAuthorizedAdmin(request, ["super_admin", "division_admin"]);
}

/**
 * Verifies that the callable request comes from an active Super Admin.
 */
async function assertSuperAdmin(request) {
  return resolveAuthorizedAdmin(request, ["super_admin"]);
}

/**
 * Writes an immutable audit log entry.
 */
async function logAudit(actor, action, targetType, targetId, details = {}) {
  await db.collection("auditLogs").add({
    actorUid: actor.uid,
    actorEmail: actor.email || "",
    actorRole: actor.role || "",
    action,
    targetType,
    targetId: String(targetId || ""),
    details,
    timestamp: admin.firestore.FieldValue.serverTimestamp(),
  });
}

module.exports = {
  admin,
  db,
  SHARD_COUNT,
  assertDivisionAdmin,
  assertSuperAdmin,
  logAudit,
};
