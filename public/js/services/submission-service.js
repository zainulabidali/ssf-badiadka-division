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
