import { ref, deleteObject } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";
import { CLOUD_FUNCTIONS_ENABLED, storage } from "../config/firebase-config.js";
import {
  getCached,
  setCached,
  invalidateCache,
  getLocalCollection,
  setLocalCollection,
  mergeLocalCollectionDelta,
  removeLocalCollectionItem,
  clearLocalCollection,
  toFirestoreTimestamp,
} from "../core/cache.js";
import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  serverTimestamp,
  runTransaction,
  dedupedRead,
  callFunction,
} from "../core/db.js";

const AGG_CACHE_TTL_MS = 3 * 60 * 1000;

const PAGE_SIZE = 25;

export async function fetchSubmissionsPage(formId, filters = {}, cursorDoc = null) {
  const colRef = collection(db, "registrationForms", formId, "submissions");
  const constraints = [];

  if (filters.sectorId) {
    constraints.push(where("sectorId", "==", filters.sectorId));
  }
  if (filters.unitId) {
    constraints.push(where("unitId", "==", filters.unitId));
  }
  if (filters.classFilterValue) {
    constraints.push(where("classFilterValue", "==", filters.classFilterValue));
  }
  if (filters.status) {
    constraints.push(where("status", "==", filters.status));
  }

  const searchTerm = String(filters.search || "").trim();
  if (searchTerm) {
    const digitsOnly = searchTerm.replace(/\D/g, "");
    if (digitsOnly.length >= 4 && /^\d+$/.test(searchTerm)) {
      constraints.push(where("mobileNumber", ">=", digitsOnly));
      constraints.push(where("mobileNumber", "<=", `${digitsOnly}\uf8ff`));
      constraints.push(orderBy("mobileNumber", "asc"));
    } else {
      const lower = searchTerm.toLowerCase();
      constraints.push(where("applicantNameLower", ">=", lower));
      constraints.push(where("applicantNameLower", "<=", `${lower}\uf8ff`));
      constraints.push(orderBy("applicantNameLower", "asc"));
    }
  } else {
    constraints.push(orderBy("submittedAt", "desc"));
  }

  if (cursorDoc) {
    constraints.push(startAfter(cursorDoc));
  }
  constraints.push(limit(PAGE_SIZE + 1));

  let snap = await getDocs(query(colRef, ...constraints));

  // Fallback: if page 1 with orderBy("submittedAt") is empty (e.g. docs missing submittedAt),
  // query without orderBy and sort in memory so valid submissions are never hidden.
  if (snap.empty && !cursorDoc && !searchTerm) {
    const baseConstraints = [];
    if (filters.sectorId) baseConstraints.push(where("sectorId", "==", filters.sectorId));
    if (filters.unitId) baseConstraints.push(where("unitId", "==", filters.unitId));
    if (filters.classFilterValue) baseConstraints.push(where("classFilterValue", "==", filters.classFilterValue));
    if (filters.status) baseConstraints.push(where("status", "==", filters.status));
    baseConstraints.push(limit(PAGE_SIZE + 1));

    const fallbackSnap = await getDocs(query(colRef, ...baseConstraints));
    if (!fallbackSnap.empty) {
      const getMs = (ts) => (ts?.toMillis ? ts.toMillis() : ts ? new Date(ts).getTime() || 0 : 0);
      const sortedDocs = [...fallbackSnap.docs].sort((a, b) => {
        const da = a.data() || {};
        const dbData = b.data() || {};
        return (getMs(dbData.submittedAt) || getMs(dbData.createdAt)) - (getMs(da.submittedAt) || getMs(da.createdAt));
      });
      const hasMore = sortedDocs.length > PAGE_SIZE;
      const docs = hasMore ? sortedDocs.slice(0, PAGE_SIZE) : sortedDocs;
      return {
        items: docs.map((d) => ({ id: d.id, ...d.data() })),
        lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
        hasMore,
      };
    }
  }

  const hasMore = snap.docs.length > PAGE_SIZE;
  const docs = hasMore ? snap.docs.slice(0, PAGE_SIZE) : snap.docs;

  return {
    items: docs.map((d) => ({ id: d.id, ...d.data() })),
    lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
    hasMore,
  };
}

export async function performSubmissionAction(formId, submissionId, action, updates = null) {
  if (CLOUD_FUNCTIONS_ENABLED) {
    return callFunction("adminSubmissionAction", { formId, submissionId, action, updates });
  }

  const subRef = doc(db, "registrationForms", formId, "submissions", submissionId);
  if (action === "delete") {
    const subSnap = await getDoc(subRef);
    const subData = subSnap.exists() ? subSnap.data() : null;
    if (subData?.data && typeof subData.data === "object") {
      const uploadPrefix = `public-uploads/${formId}/`;
      for (const val of Object.values(subData.data)) {
        if (val && typeof val === "object" && typeof val.path === "string" && val.path.startsWith(uploadPrefix)) {
          await deleteObject(ref(storage, val.path)).catch(() => {});
        }
      }
    }

    await deleteDoc(subRef);
    removeLocalCollectionItem(`submissions_${formId}`, submissionId);
    invalidateCache(`aggregates_${formId}`);
    invalidateCache("forms_");
    await syncFormAggregates(formId, true);
    return { ok: true };
  }

  const patch = { updatedAt: serverTimestamp() };
  if (action === "approve" || action === "reject") {
    patch.status = action === "approve" ? "approved" : "rejected";
  } else if (action === "update" && updates && typeof updates === "object") {
    if (updates.applicantName) {
      patch.applicantName = String(updates.applicantName).trim();
      patch.applicantNameLower = patch.applicantName.toLowerCase();
    }
    if (updates.mobileNumber) {
      patch.mobileNumber = String(updates.mobileNumber).replace(/\D/g, "");
    }
    if (updates.data && typeof updates.data === "object") {
      patch.data = updates.data;
    }
  }

  await updateDoc(subRef, patch);
  const local = getLocalCollection(`submissions_${formId}`);
  const prev = local?.items?.find((x) => x.id === submissionId);
  if (prev) {
    mergeLocalCollectionDelta(
      `submissions_${formId}`,
      [{ ...prev, ...patch, updatedAt: new Date() }],
      Date.now()
    );
  }
  invalidateCache(`aggregates_${formId}`);
  return { ok: true };
}

export async function bulkApproveSubmissions(formId, submissionIds = []) {
  if (!submissionIds || submissionIds.length === 0) return 0;
  const CHUNK = 400;
  let approvedCount = 0;

  for (let i = 0; i < submissionIds.length; i += CHUNK) {
    const chunk = submissionIds.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const id of chunk) {
      const ref = doc(db, "registrationForms", formId, "submissions", id);
      batch.update(ref, {
        status: "approved",
        updatedAt: serverTimestamp(),
      });
      approvedCount++;
    }
    await batch.commit();
  }

  // Update localStorage cache immediately
  const local = getLocalCollection(`submissions_${formId}`);
  if (local) {
    const idSet = new Set(submissionIds);
    const updatedItems = local.items
      .filter((x) => idSet.has(x.id))
      .map((x) => ({ ...x, status: "approved", updatedAt: new Date() }));
    if (updatedItems.length > 0) {
      mergeLocalCollectionDelta(`submissions_${formId}`, updatedItems, Date.now());
    }
  }
  invalidateCache(`aggregates_${formId}`);
  return approvedCount;
}

export async function getFormAggregateSummary(formId, forceRefresh = false) {
  const cacheKey = `aggregates_${formId}`;
  if (!forceRefresh) {
    const cached = getCached(cacheKey);
    if (cached) return cached;
  }
  if (CLOUD_FUNCTIONS_ENABLED) {
    return dedupedRead(cacheKey, async () => {
      const snap = await getDoc(doc(db, "registrationForms", formId, "aggregates", "summary"));
      if (snap.exists()) {
        const data = snap.data();
        setCached(cacheKey, data, AGG_CACHE_TTL_MS);
        return data;
      }
      return syncFormAggregates(formId);
    });
  }
  return syncFormAggregates(formId);
}

export async function syncFormAggregates(formId, fullResync = false) {
  const cacheKey = `aggregates_${formId}`;
  const localKey = `submissions_${formId}`;
  if (fullResync) {
    clearLocalCollection(localKey);
    invalidateCache(cacheKey);
  }
  if (CLOUD_FUNCTIONS_ENABLED) {
    const res = await callFunction("syncFormAggregates", { formId });
    setCached(cacheKey, res, AGG_CACHE_TTL_MS);
    invalidateCache("forms_");
    return res;
  }

  return dedupedRead(`sync_${formId}`, async () => {
    const local = getLocalCollection(localKey);
    const colRef = collection(db, "registrationForms", formId, "submissions");
    const syncTime = Date.now();
    let allDocs = [];

    if (local && local.lastSyncedAt > 0 && !fullResync) {
      // Delta sync: fetch only new/updated submissions since lastSyncedAt
      const qDelta = query(
        colRef,
        where("updatedAt", ">", toFirestoreTimestamp(local.lastSyncedAt))
      );
      const snap = await getDocs(qDelta);
      const delta = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      allDocs = mergeLocalCollectionDelta(localKey, delta, syncTime);
    } else {
      let lastDoc = null;
      while (true) {
        const constraints = [limit(500)];
        if (lastDoc) constraints.push(startAfter(lastDoc));
        const snap = await getDocs(query(colRef, ...constraints));
        if (snap.empty) break;
        snap.docs.forEach((d) => allDocs.push({ id: d.id, ...d.data() }));
        if (snap.size < 500) break;
        lastDoc = snap.docs[snap.docs.length - 1];
      }
      setLocalCollection(localKey, allDocs, syncTime);
    }

    const summary = {
      total: 0,
      bySector: {},
      byUnit: {},
      byClass: {},
      byStatus: { pending: 0, approved: 0, rejected: 0 },
      lastSyncedAt: new Date(syncTime),
    };

    for (const s of allDocs) {
      summary.total += 1;
      if (s.sectorId) {
        summary.bySector[s.sectorId] = (summary.bySector[s.sectorId] || 0) + 1;
      }
      if (s.unitId) {
        summary.byUnit[s.unitId] = (summary.byUnit[s.unitId] || 0) + 1;
      }
      if (s.classFilterValue) {
        summary.byClass[s.classFilterValue] = (summary.byClass[s.classFilterValue] || 0) + 1;
      }
      const st = s.status || "pending";
      summary.byStatus[st] = (summary.byStatus[st] || 0) + 1;
    }

    try {
      await updateDoc(doc(db, "registrationForms", formId), {
        submissionCount: summary.total,
      });
    } catch {
      // Ignore if form doc was deleted
    }

    setCached(cacheKey, summary, AGG_CACHE_TTL_MS);
    invalidateCache("forms_");
    return summary;
  });
}

async function cleanupSubmissionFiles(formId, subData) {
  if (!subData?.data || typeof subData.data !== "object") return;
  const uploadPrefix = `public-uploads/${formId}/`;
  for (const val of Object.values(subData.data)) {
    if (
      val &&
      typeof val === "object" &&
      typeof val.path === "string" &&
      val.path.startsWith(uploadPrefix)
    ) {
      await deleteObject(ref(storage, val.path)).catch(() => {});
    }
  }
}

/**
 * Safely deletes selected submission records in Firestore batches (<= 400 per batch),
 * cleans up exclusive uploaded files, and reports any partial failures.
 */
export async function bulkDeleteSubmissions(formId, submissionIds = [], onProgress = null) {
  if (!formId || !Array.isArray(submissionIds) || submissionIds.length === 0) {
    return { deletedCount: 0, failedIds: [] };
  }

  const uniqueIds = Array.from(new Set(submissionIds.filter(Boolean)));
  const CHUNK = 300;
  let deletedCount = 0;
  const failedIds = [];

  for (let i = 0; i < uniqueIds.length; i += CHUNK) {
    const chunk = uniqueIds.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    const validChunkIds = [];

    for (const id of chunk) {
      try {
        const subRef = doc(db, "registrationForms", formId, "submissions", id);
        const snap = await getDoc(subRef);
        if (snap.exists()) {
          await cleanupSubmissionFiles(formId, snap.data());
          batch.delete(subRef);
          validChunkIds.push(id);
        }
      } catch {
        failedIds.push(id);
      }
    }

    if (validChunkIds.length > 0) {
      try {
        await batch.commit();
        for (const id of validChunkIds) {
          removeLocalCollectionItem(`submissions_${formId}`, id);
        }
        deletedCount += validChunkIds.length;
      } catch {
        failedIds.push(...validChunkIds);
      }
    }

    if (onProgress) {
      onProgress(Math.min(i + chunk.length, uniqueIds.length), uniqueIds.length);
    }
  }

  invalidateCache(`aggregates_${formId}`);
  invalidateCache("forms_");
  await syncFormAggregates(formId, true).catch(() => {});

  return { deletedCount, failedIds };
}

/**
 * Safely deletes ALL submissions belonging ONLY to the specified registration form.
 * Never touches form configuration, E-Pass templates, other forms, or org data.
 */
export async function deleteAllFormSubmissions(formId, onProgress = null) {
  if (!formId) throw new Error("Form ID is required.");
  const colRef = collection(db, "registrationForms", formId, "submissions");
  let deletedCount = 0;
  const failedIds = [];

  while (true) {
    const snap = await getDocs(query(colRef, limit(300)));
    if (snap.empty) break;

    const batch = writeBatch(db);
    for (const d of snap.docs) {
      await cleanupSubmissionFiles(formId, d.data());
      batch.delete(d.ref);
    }

    try {
      await batch.commit();
      deletedCount += snap.size;
      if (onProgress) onProgress(deletedCount);
    } catch {
      snap.docs.forEach((d) => failedIds.push(d.id));
      break;
    }

    if (snap.size < 300) break;
  }

  clearLocalCollection(`submissions_${formId}`);
  invalidateCache(`aggregates_${formId}`);
  invalidateCache("forms_");
  await syncFormAggregates(formId, true).catch(() => {});

  return { deletedCount, failedIds };
}

/**
 * Queries Firestore directly by unique registrationNumber within the given form.
 * If not found in `formId`, checks whether the ID belongs to another registration
 * without exposing any participant data from other forms.
 */
export async function verifyRegistrationForScanner(formId, registrationNumber) {
  const cleanFormId = String(formId || "").trim();
  const cleanRegId = String(registrationNumber || "").trim().toUpperCase();
  if (!cleanFormId || !cleanRegId) return { status: "not_found", submission: null };

  const colRef = collection(db, "registrationForms", cleanFormId, "submissions");
  const snap = await getDocs(
    query(colRef, where("registrationNumber", "==", cleanRegId), limit(1))
  );
  if (!snap.empty) {
    const d = snap.docs[0];
    return { status: "found", submission: { id: d.id, ...d.data() } };
  }

  // Fallback: check by document ID within the assigned form
  const byId = await getDoc(doc(db, "registrationForms", cleanFormId, "submissions", cleanRegId));
  if (byId.exists()) {
    return { status: "found", submission: { id: byId.id, ...byId.data() } };
  }

  // Check if this registration ID belongs to another registration form (boolean existence check only)
  try {
    const formsSnap = await getDocs(query(collection(db, "registrationForms"), limit(50)));
    for (const fDoc of formsSnap.docs) {
      if (fDoc.id === cleanFormId) continue;
      const otherSnap = await getDocs(
        query(
          collection(db, "registrationForms", fDoc.id, "submissions"),
          where("registrationNumber", "==", cleanRegId),
          limit(1)
        )
      );
      if (!otherSnap.empty) {
        return { status: "wrong_form", submission: null };
      }
    }
  } catch {
    // Ignore permission errors on other divisions' forms
  }

  return { status: "not_found", submission: null };
}

/**
 * Atomic transaction-safe entry check-in.
 * Prevents duplicate check-ins when multiple scanners scan simultaneously.
 */
export async function confirmParticipantCheckIn(
  formId,
  submissionId,
  adminUser,
  allowUnapproved = false
) {
  if (!formId || !submissionId) throw new Error("Missing form or submission ID.");
  if (!adminUser?.uid) throw new Error("Authorized admin session is required.");

  const subRef = doc(db, "registrationForms", formId, "submissions", submissionId);

  const txResult = await runTransaction(db, async (tx) => {
    const snap = await tx.get(subRef);
    if (!snap.exists()) {
      throw new Error("Invalid QR Code – Registration Not Found.");
    }
    const data = snap.data();

    if (data.formId && data.formId !== formId) {
      throw new Error("Invalid E-Pass – This pass belongs to another registration.");
    }
    if (data.status === "rejected") {
      throw new Error("This registration was rejected and cannot be checked in.");
    }
    if (data.status !== "approved" && !allowUnapproved) {
      throw new Error("Registration is not approved yet. Admin override is required.");
    }
    if (data.checkedIn === true) {
      return {
        alreadyCheckedIn: true,
        submission: { id: snap.id, ...data },
      };
    }

    const now = serverTimestamp();
    const patch = {
      checkedIn: true,
      checkedInAt: now,
      checkedInBy: adminUser.uid,
      checkedInByEmail: adminUser.email || "",
      updatedAt: now,
    };
    tx.update(subRef, patch);

    return {
      alreadyCheckedIn: false,
      submission: {
        id: snap.id,
        ...data,
        checkedIn: true,
        checkedInAt: new Date(),
        checkedInBy: adminUser.uid,
        checkedInByEmail: adminUser.email || "",
      },
    };
  });

  // Update local cache
  const local = getLocalCollection(`submissions_${formId}`);
  if (local && txResult.submission) {
    mergeLocalCollectionDelta(`submissions_${formId}`, [txResult.submission], Date.now());
  }

  return txResult;
}

/**
 * Computes live scanner statistics from actual Firestore submission records.
 */
export async function getScannerStats(formId, forceSync = false) {
  if (!formId) return { totalRegistered: 0, totalCheckedIn: 0, remaining: 0, todayCheckIns: 0 };
  if (forceSync || !getLocalCollection(`submissions_${formId}`)) {
    await syncFormAggregates(formId, forceSync);
  }
  const local = getLocalCollection(`submissions_${formId}`);
  const items = (local?.items || []).filter((s) => s.status !== "rejected");

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startMs = startOfToday.getTime();

  let totalCheckedIn = 0;
  let todayCheckIns = 0;

  for (const s of items) {
    if (s.checkedIn === true) {
      totalCheckedIn++;
      const ms = s.checkedInAt?.toMillis
        ? s.checkedInAt.toMillis()
        : s.checkedInAt
          ? new Date(s.checkedInAt).getTime() || 0
          : 0;
      if (ms >= startMs) {
        todayCheckIns++;
      }
    }
  }

  return {
    totalRegistered: items.length,
    totalCheckedIn,
    remaining: Math.max(0, items.length - totalCheckedIn),
    todayCheckIns,
  };
}
