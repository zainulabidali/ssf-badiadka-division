import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut,
  sendPasswordResetEmail,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  db,
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  callFunction,
} from "../core/db.js";
import {
  auth,
  firebaseConfig,
  DIVISION_ID,
  CLOUD_FUNCTIONS_ENABLED,
} from "../config/firebase-config.js";

function mapCallableError(err, fallback) {
  const code = err?.code || "";
  if (code === "functions/not-found" || code === "functions/unavailable") {
    return new Error(
      "Division Admin Cloud Functions are not deployed or reachable. Deploy functions (`firebase deploy --only functions`) and try again."
    );
  }
  return new Error(err?.message || fallback);
}

/**
 * Lists all Divisions from organizations collection (Super Admin view).
 */
export async function listAllDivisions() {
  const snap = await getDocs(collection(db, "organizations"));
  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (items.length === 0) {
    return [{ id: DIVISION_ID, name: "BADIADKA Division", active: true }];
  }
  return items.sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
}

/**
 * Lists all admin accounts from adminUsers (Super Admin only via Firestore Rules).
 */
export async function listAdminUsers() {
  const snap = await getDocs(collection(db, "adminUsers"));
  return snap.docs
    .map((d) => ({ uid: d.id, ...d.data() }))
    .sort((a, b) => {
      if (a.role === "super_admin" && b.role !== "super_admin") return -1;
      if (b.role === "super_admin" && a.role !== "super_admin") return 1;
      return (a.name || a.displayName || a.email || "").localeCompare(
        b.name || b.displayName || b.email || ""
      );
    });
}

/**
 * Creates a Division Admin account.
 * - When CLOUD_FUNCTIONS_ENABLED is true, uses the secure Admin SDK callable.
 * - When CLOUD_FUNCTIONS_ENABLED is false, uses a secondary Firebase App instance
 *   so the currently logged-in Super Admin session is never replaced.
 */
export async function createDivisionAdminAccount({ divisionId, name, email, password, active = true }) {
  if (CLOUD_FUNCTIONS_ENABLED) {
    try {
      return await callFunction("createDivisionAdmin", {
        divisionId,
        name,
        email,
        password,
        active,
      });
    } catch (err) {
      throw mapCallableError(err, "Failed to create Division Admin account.");
    }
  }

  const cleanName = String(name || "").trim();
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanPassword = String(password || "");
  if (!divisionId) throw new Error("Please select a Division.");
  if (!cleanName) throw new Error("Admin name is required.");
  if (!cleanEmail) throw new Error("Valid email address is required.");
  if (cleanPassword.length < 6) throw new Error("Password must be at least 6 characters.");

  const secondaryApp = initializeApp(firebaseConfig, `admin-provision-${Date.now()}`);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, cleanPassword);
    await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
    const newUid = cred.user.uid;
    await signOut(secondaryAuth).catch(() => {});

    const actorUid = auth.currentUser?.uid || "";
    await setDoc(doc(db, "adminUsers", newUid), {
      uid: newUid,
      email: cleanEmail,
      name: cleanName,
      displayName: cleanName,
      role: "division_admin",
      divisionId,
      active: Boolean(active),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...(actorUid ? { createdBy: actorUid, updatedBy: actorUid } : {}),
    });

    return {
      ok: true,
      uid: newUid,
      email: cleanEmail,
      name: cleanName,
      divisionId,
      role: "division_admin",
      active: Boolean(active),
    };
  } catch (err) {
    if (err?.code === "auth/email-already-in-use") {
      throw new Error(`An account with email ${cleanEmail} already exists in Firebase Authentication.`);
    }
    throw new Error(err?.message || "Failed to create Division Admin account.");
  } finally {
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export async function updateDivisionAdminAccount({ uid, divisionId, name, email, active }) {
  if (CLOUD_FUNCTIONS_ENABLED) {
    try {
      return await callFunction("updateDivisionAdmin", {
        uid,
        divisionId,
        name,
        email,
        active,
      });
    } catch (err) {
      throw mapCallableError(err, "Failed to update Division Admin account.");
    }
  }

  const cleanName = String(name || "").trim();
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!uid) throw new Error("Admin UID is required.");
  if (!divisionId) throw new Error("Division is required.");
  if (!cleanName) throw new Error("Admin name is required.");

  const actorUid = auth.currentUser?.uid || "";
  await updateDoc(doc(db, "adminUsers", uid), {
    email: cleanEmail,
    name: cleanName,
    displayName: cleanName,
    divisionId,
    active: Boolean(active),
    updatedAt: serverTimestamp(),
    ...(actorUid ? { updatedBy: actorUid } : {}),
  });

  return { ok: true, uid };
}

export async function resetDivisionAdminPassword({ uid, email, newPassword }) {
  if (CLOUD_FUNCTIONS_ENABLED) {
    try {
      return await callFunction("resetDivisionAdminPassword", {
        uid,
        newPassword,
      });
    } catch (err) {
      throw mapCallableError(err, "Failed to reset password.");
    }
  }

  const cleanEmail = String(email || "").trim();
  if (!cleanEmail) throw new Error("Admin email is required to send a password reset link.");
  await sendPasswordResetEmail(auth, cleanEmail);
  return { ok: true, uid, method: "email", email: cleanEmail };
}

export async function deleteDivisionAdminAccount({ uid }) {
  if (CLOUD_FUNCTIONS_ENABLED) {
    try {
      return await callFunction("deleteDivisionAdmin", { uid });
    } catch (err) {
      throw mapCallableError(err, "Failed to delete Division Admin account.");
    }
  }

  if (!uid) throw new Error("Admin UID is required.");
  await deleteDoc(doc(db, "adminUsers", uid));
  return { ok: true, uid };
}
