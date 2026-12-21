import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { getCached, setCached, invalidateCache, clearLocalCollection } from "./cache.js";
import { auth, db, DIVISION_ID } from "../config/firebase-config.js";

const ALLOWED_ADMIN_ROLES = ["super_admin", "division_admin"];
const AUTH_CACHE_TTL_MS = 5 * 60 * 1000;

let activeSessionState = { role: null, divisionId: DIVISION_ID };

export function getActiveAdminRole() {
  return activeSessionState.role;
}

export function getActiveDivisionId() {
  return activeSessionState.divisionId || DIVISION_ID;
}

export function formatAuthError(err) {
  const code = err?.code || "";
  switch (code) {
    case "auth/invalid-credential":
      return "Invalid email or password. Please verify your credentials or reset your password in Firebase Authentication.";
    case "auth/user-not-found":
      return "No Firebase Authentication account was found for this email.";
    case "auth/wrong-password":
      return "Incorrect password. Please try again or reset your password in Firebase Authentication.";
    case "auth/too-many-requests":
      return "Too many failed sign-in attempts. Please wait a few minutes before trying again.";
    case "auth/user-disabled":
      return "This account has been disabled in Firebase Authentication.";
    case "auth/network-request-failed":
      return "Network error while contacting Firebase Authentication. Check your connection and try again.";
    case "permission-denied":
      return "Permission denied while verifying your admin profile in Firestore. Ensure Security Rules are deployed and your account is provisioned.";
    case "profile-missing":
      return "Admin profile not found in Firestore (adminUsers). Run the initial Super Admin setup before signing in.";
    case "profile-inactive":
      return "Your admin profile is inactive. Contact a Super Admin to activate your account.";
    case "role-unauthorized":
      return "Access denied. This account does not have Division or Super Admin permissions.";
    default:
      return err?.message || "Unable to sign in. Please try again.";
  }
}

function createCodedError(code) {
  const err = new Error(formatAuthError({ code }));
  err.code = code;
  return err;
}

export async function resolveAdminRole(user, forceRefresh = false) {
  const tokenResult = await user.getIdTokenResult(forceRefresh);
  const claimRole = tokenResult.claims?.role;
  const cacheKey = `admin_role_${user.uid}`;

  // Super Admin can resolve immediately from active custom claims
  if (claimRole === "super_admin" && tokenResult.claims?.active !== false) {
    return {
      role: "super_admin",
      divisionId: tokenResult.claims?.divisionId || DIVISION_ID,
      claims: tokenResult.claims,
    };
  }

  if (!forceRefresh) {
    const cached = getCached(cacheKey);
    if (cached) return cached;
  }

  // Check adminUsers/{uid} for up-to-date active status, role, and assigned divisionId
  let snap;
  try {
    snap = await getDoc(doc(db, "adminUsers", user.uid));
  } catch (err) {
    // On transient network failure during refresh, fall back to valid cached role if available
    const fallbackCached = getCached(cacheKey);
    if (
      fallbackCached &&
      err?.code !== "permission-denied"
    ) {
      return fallbackCached;
    }
    if (err?.code === "permission-denied") {
      throw createCodedError("permission-denied");
    }
    throw err;
  }

  if (!snap.exists()) {
    return { errorCode: "profile-missing" };
  }

  const data = snap.data();
  if (data.active !== true) {
    return { errorCode: "profile-inactive" };
  }
  if (!ALLOWED_ADMIN_ROLES.includes(data.role)) {
    return { errorCode: "role-unauthorized" };
  }

  const resolved = {
    role: data.role,
    divisionId: data.divisionId || tokenResult.claims?.divisionId || DIVISION_ID,
    claims: data,
  };
  setCached(cacheKey, resolved, AUTH_CACHE_TTL_MS);
  return resolved;
}

export async function loginAdmin(email, password) {
  let cred;
  try {
    await setPersistence(auth, browserLocalPersistence);
    cred = await signInWithEmailAndPassword(auth, String(email || "").trim(), password);
  } catch (err) {
    const mapped = new Error(formatAuthError(err));
    mapped.code = err?.code || "auth/unknown";
    throw mapped;
  }

  try {
    const resolved = await resolveAdminRole(cred.user, true);
    if (!resolved || resolved.errorCode) {
      await signOut(auth);
      throw createCodedError(resolved?.errorCode || "role-unauthorized");
    }
    return { user: cred.user, role: resolved.role, claims: resolved.claims };
  } catch (err) {
    await signOut(auth).catch(() => {});
    if (err?.code) {
      throw err;
    }
    throw new Error(formatAuthError(err));
  }
}

export async function logoutAdmin() {
  activeSessionState = { role: null, divisionId: DIVISION_ID };
  invalidateCache("admin_role_");
  invalidateCache("division_info");
  invalidateCache("division_ensured");
  invalidateCache("sectors");
  invalidateCache("units");
  invalidateCache("forms_");
  clearLocalCollection("sectors");
  clearLocalCollection("units");
  clearLocalCollection("registrationForms");
  await signOut(auth);
}

export function watchAdminAuth(callback) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      activeSessionState = { role: null, divisionId: DIVISION_ID };
      callback(null);
      return;
    }
    try {
      const resolved = await resolveAdminRole(user, false);
      if (!resolved || resolved.errorCode) {
        activeSessionState = { role: null, divisionId: DIVISION_ID };
        const code = resolved?.errorCode || "role-unauthorized";
        callback({ unauthorized: true, user, code, message: formatAuthError({ code }) });
        return;
      }
      activeSessionState = {
        role: resolved.role,
        divisionId: resolved.divisionId || DIVISION_ID,
      };
      callback({
        user,
        role: resolved.role,
        divisionId: activeSessionState.divisionId,
        claims: resolved.claims,
      });
    } catch (err) {
      activeSessionState = { role: null, divisionId: DIVISION_ID };
      callback({
        unauthorized: true,
        user,
        code: err?.code || "permission-denied",
        message: formatAuthError(err),
      });
    }
  });
}
