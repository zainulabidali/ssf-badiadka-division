import { DIVISION_ID } from "../config/firebase-config.js";
import { getActiveAdminRole, getActiveDivisionId } from "../core/auth.js";
import {
  getCached,
  setCached,
  invalidateCache,
  getLocalCollection,
  setLocalCollection,
  mergeLocalCollectionDelta,
  clearLocalCollection,
  toFirestoreTimestamp,
} from "../core/cache.js";
import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  dedupedRead,
  auditAction,
} from "../core/db.js";

const SECTORS_CACHE_KEY = "sectors_all";
const UNITS_CACHE_KEY = "units_all";

export async function getDivisionInfo() {
  const activeDivId = getActiveDivisionId();
  const cacheKey = `division_info_${activeDivId}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  return dedupedRead(cacheKey, async () => {
    const ref = doc(db, "organizations", activeDivId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const raw = snap.data();
      const normalizedName =
        activeDivId === DIVISION_ID && (!raw.name || /badiyadukka|badiyadka/i.test(raw.name))
          ? "BADIADKA Division"
          : raw.name || activeDivId;
      const data = { id: snap.id, ...raw, name: normalizedName };
      setCached(cacheKey, data);
      return data;
    }
    const fallback = {
      id: activeDivId,
      name: activeDivId === DIVISION_ID ? "BADIADKA Division" : activeDivId,
      logoUrl: "",
      active: true,
    };
    return fallback;
  });
}

export async function ensureDivisionExists() {
  const activeDivId = getActiveDivisionId();
  const ensuredKey = `division_ensured_${activeDivId}`;
  if (getCached(ensuredKey)) return;
  const ref = doc(db, "organizations", activeDivId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      name: activeDivId === DIVISION_ID ? "BADIADKA Division" : activeDivId,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    invalidateCache(`division_info_${activeDivId}`);
  }
  setCached(ensuredKey, true, 30 * 60 * 1000);
}

export async function getAllSectors(forceRefresh = false, fullResync = false) {
  if (fullResync) {
    clearLocalCollection("sectors");
    invalidateCache("sectors");
  }
  if (!forceRefresh && !fullResync) {
    const cached = getCached(SECTORS_CACHE_KEY);
    if (cached) return cached;
  }

  return dedupedRead(SECTORS_CACHE_KEY, async () => {
    const local = getLocalCollection("sectors");
    let list;
    const syncTime = Date.now();

    if (local && local.lastSyncedAt > 0 && !fullResync) {
      if (!forceRefresh) {
        // Cache-first: return immediately
        setCached(SECTORS_CACHE_KEY, local.items);
        return local.items;
      }
      // Delta sync: fetch only updated/new sectors
      const isDivScoped = getActiveAdminRole() === "division_admin";
      const qDelta = isDivScoped
        ? query(
            collection(db, "sectors"),
            where("divisionId", "==", getActiveDivisionId()),
            where("updatedAt", ">", toFirestoreTimestamp(local.lastSyncedAt))
          )
        : query(
            collection(db, "sectors"),
            where("updatedAt", ">", toFirestoreTimestamp(local.lastSyncedAt))
          );
      const snap = await getDocs(qDelta);
      const delta = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list = mergeLocalCollectionDelta("sectors", delta, syncTime).sort((a, b) =>
        (a.name || "").localeCompare(b.name || "")
      );
    } else {
      const isDivScoped = getActiveAdminRole() === "division_admin";
      const q = isDivScoped
        ? query(collection(db, "sectors"), where("divisionId", "==", getActiveDivisionId()))
        : query(collection(db, "sectors"), orderBy("name", "asc"));
      const snap = await getDocs(q);
      list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      setLocalCollection("sectors", list, syncTime);
    }

    setCached(SECTORS_CACHE_KEY, list);
    return list;
  });
}

export async function getActiveSectors(forceRefresh = false) {
  if (!forceRefresh) {
    const allCached = getCached(SECTORS_CACHE_KEY);
    if (allCached) {
      return allCached.filter((s) => s.active !== false);
    }
    const cached = getCached("sectors_active");
    if (cached) return cached;
  }
  return dedupedRead("sectors_active", async () => {
    const q = query(
      collection(db, "sectors"),
      where("active", "==", true),
      orderBy("name", "asc")
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    setCached("sectors_active", list);
    return list;
  });
}

export async function getAllUnits(forceRefresh = false, fullResync = false) {
  if (fullResync) {
    clearLocalCollection("units");
    invalidateCache("units");
  }
  if (!forceRefresh && !fullResync) {
    const cached = getCached(UNITS_CACHE_KEY);
    if (cached) return cached;
  }

  return dedupedRead(UNITS_CACHE_KEY, async () => {
    const local = getLocalCollection("units");
    let list;
    const syncTime = Date.now();

    if (local && local.lastSyncedAt > 0 && !fullResync) {
      if (!forceRefresh) {
        setCached(UNITS_CACHE_KEY, local.items);
        return local.items;
      }
      // Delta sync: fetch only updated/new units
      const isDivScoped = getActiveAdminRole() === "division_admin";
      const qDelta = isDivScoped
        ? query(
            collection(db, "units"),
            where("divisionId", "==", getActiveDivisionId()),
            where("updatedAt", ">", toFirestoreTimestamp(local.lastSyncedAt))
          )
        : query(
            collection(db, "units"),
            where("updatedAt", ">", toFirestoreTimestamp(local.lastSyncedAt))
          );
      const snap = await getDocs(qDelta);
      const delta = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list = mergeLocalCollectionDelta("units", delta, syncTime).sort((a, b) =>
        (a.name || "").localeCompare(b.name || "")
      );
    } else {
      const isDivScoped = getActiveAdminRole() === "division_admin";
      const q = isDivScoped
        ? query(collection(db, "units"), where("divisionId", "==", getActiveDivisionId()))
        : query(collection(db, "units"), orderBy("name", "asc"));
      const snap = await getDocs(q);
      list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      setLocalCollection("units", list, syncTime);
    }

    setCached(UNITS_CACHE_KEY, list);
    return list;
  });
}

export async function getActiveUnitsBySector(sectorId) {
  const key = `units_active_${sectorId}`;
  const cached = getCached(key);
  if (cached) return cached;

  return dedupedRead(key, async () => {
    const q = query(
      collection(db, "units"),
      where("active", "==", true),
      where("sectorId", "==", sectorId),
      orderBy("name", "asc")
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    setCached(key, list);
    return list;
  });
}

export async function createSector({ name, code = "" }) {
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("Sector name is required.");

  const existing = await getAllSectors();
  if (existing.some((s) => s.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error(`Sector "${cleanName}" already exists.`);
  }

  const activeDivId = getActiveDivisionId();
  const payload = {
    divisionId: activeDivId,
    name: cleanName,
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const cleanCode = String(code || "").trim();
  if (cleanCode) payload.code = cleanCode;

  const ref = await addDoc(collection(db, "sectors"), payload);

  mergeLocalCollectionDelta(
    "sectors",
    [{ id: ref.id, divisionId: activeDivId, name: cleanName, ...(cleanCode ? { code: cleanCode } : {}), active: true, updatedAt: new Date() }],
    Date.now()
  );
  invalidateCache("sectors");
  await auditAction("SECTOR_CREATE", "sector", ref.id, { name: cleanName });
  return ref.id;
}

export async function updateSector(sectorId, { name, code = "" }) {
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("Sector name is required.");

  const existing = await getAllSectors();
  if (existing.some((s) => s.id !== sectorId && s.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error(`Another Sector named "${cleanName}" already exists.`);
  }

  const patch = {
    name: cleanName,
    updatedAt: serverTimestamp(),
  };
  const cleanCode = String(code || "").trim();
  if (cleanCode) patch.code = cleanCode;

  await updateDoc(doc(db, "sectors", sectorId), patch);

  const prev = existing.find((s) => s.id === sectorId) || {};
  mergeLocalCollectionDelta(
    "sectors",
    [{ ...prev, id: sectorId, name: cleanName, ...(cleanCode ? { code: cleanCode } : {}), updatedAt: new Date() }],
    Date.now()
  );
  invalidateCache("sectors");
  await auditAction("SECTOR_UPDATE", "sector", sectorId, { name: cleanName });
}

export async function toggleSectorStatus(sectorId, active) {
  await updateDoc(doc(db, "sectors", sectorId), {
    active: Boolean(active),
    updatedAt: serverTimestamp(),
  });
  const existing = await getAllSectors();
  const prev = existing.find((s) => s.id === sectorId);
  if (prev) {
    mergeLocalCollectionDelta("sectors", [{ ...prev, active: Boolean(active), updatedAt: new Date() }], Date.now());
  }
  invalidateCache("sectors");
  await auditAction(active ? "SECTOR_ACTIVATE" : "SECTOR_DEACTIVATE", "sector", sectorId);
}

export async function createUnit({ name, sectorId }) {
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("Unit name is required.");
  if (!sectorId) throw new Error("Sector selection is required.");

  const [sectors, units] = await Promise.all([getAllSectors(), getAllUnits()]);
  const sector = sectors.find((s) => s.id === sectorId);
  if (!sector) throw new Error("Selected Sector does not exist.");

  if (
    units.some(
      (u) => u.sectorId === sectorId && u.name.toLowerCase() === cleanName.toLowerCase()
    )
  ) {
    throw new Error(`Unit "${cleanName}" already exists in ${sector.name}.`);
  }

  const activeDivId = getActiveDivisionId();
  const ref = await addDoc(collection(db, "units"), {
    divisionId: activeDivId,
    sectorId,
    sectorName: sector.name,
    name: cleanName,
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  mergeLocalCollectionDelta(
    "units",
    [{ id: ref.id, divisionId: activeDivId, sectorId, sectorName: sector.name, name: cleanName, active: true, updatedAt: new Date() }],
    Date.now()
  );
  invalidateCache("units");
  await auditAction("UNIT_CREATE", "unit", ref.id, { name: cleanName, sectorId });
  return ref.id;
}

export async function updateUnit(unitId, { name, sectorId }) {
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("Unit name is required.");
  if (!sectorId) throw new Error("Sector selection is required.");

  const [sectors, units] = await Promise.all([getAllSectors(), getAllUnits()]);
  const sector = sectors.find((s) => s.id === sectorId);
  if (!sector) throw new Error("Selected Sector does not exist.");

  if (
    units.some(
      (u) =>
        u.id !== unitId &&
        u.sectorId === sectorId &&
        u.name.toLowerCase() === cleanName.toLowerCase()
    )
  ) {
    throw new Error(`Unit "${cleanName}" already exists in ${sector.name}.`);
  }

  await updateDoc(doc(db, "units", unitId), {
    name: cleanName,
    sectorId,
    sectorName: sector.name,
    updatedAt: serverTimestamp(),
  });

  const prev = units.find((u) => u.id === unitId) || {};
  mergeLocalCollectionDelta(
    "units",
    [{ ...prev, id: unitId, name: cleanName, sectorId, sectorName: sector.name, updatedAt: new Date() }],
    Date.now()
  );
  invalidateCache("units");
  await auditAction("UNIT_UPDATE", "unit", unitId, { name: cleanName, sectorId });
}

export async function toggleUnitStatus(unitId, active) {
  await updateDoc(doc(db, "units", unitId), {
    active: Boolean(active),
    updatedAt: serverTimestamp(),
  });
  const units = await getAllUnits();
  const prev = units.find((u) => u.id === unitId);
  if (prev) {
    mergeLocalCollectionDelta("units", [{ ...prev, active: Boolean(active), updatedAt: new Date() }], Date.now());
  }
  invalidateCache("units");
  await auditAction(active ? "UNIT_ACTIVATE" : "UNIT_DEACTIVATE", "unit", unitId);
}

async function countSubmissionLinks(field, value) {
  const isOtherDivAdmin =
    getActiveAdminRole() === "division_admin" && getActiveDivisionId() !== DIVISION_ID;
  const formsQuery = isOtherDivAdmin
    ? query(collection(db, "registrationForms"), where("divisionId", "==", getActiveDivisionId()))
    : collection(db, "registrationForms");
  const formsSnap = await getDocs(formsQuery);
  const linkedFormTitles = [];
  let submissionCount = 0;

  for (const formDoc of formsSnap.docs) {
    const f = formDoc.data() || {};
    const listField = field === "sectorId" ? "allowedSectorIds" : "allowedUnitIds";
    const legacyField = field === "sectorId" ? "selectedSectorIds" : "selectedUnitIds";
    const inScopeList =
      (Array.isArray(f[listField]) && f[listField].includes(value)) ||
      (Array.isArray(f[legacyField]) && f[legacyField].includes(value));

    const subSnap = await getDocs(
      query(
        collection(db, "registrationForms", formDoc.id, "submissions"),
        where(field, "==", value),
        limit(100)
      )
    );
    submissionCount += subSnap.size;
    if (inScopeList || subSnap.size > 0) {
      linkedFormTitles.push(f.title || formDoc.id);
    }
  }

  return {
    formCount: linkedFormTitles.length,
    submissionCount,
    linkedFormTitles,
  };
}

export async function checkSectorDependencies(sectorId) {
  const units = await getAllUnits();
  const unitCount = units.filter((u) => u.sectorId === sectorId).length;
  const { formCount, submissionCount, linkedFormTitles } = await countSubmissionLinks("sectorId", sectorId);
  return { unitCount, formCount, submissionCount, linkedFormTitles };
}

export async function checkUnitDependencies(unitId) {
  return countSubmissionLinks("unitId", unitId);
}

function removeFromLocalCollection(name, id) {
  const local = getLocalCollection(name);
  if (!local || !Array.isArray(local.items)) return;
  const filtered = local.items.filter((item) => item.id !== id);
  setLocalCollection(name, filtered, local.lastSyncedAt || Date.now());
}

export async function deleteSector(sectorId) {
  await deleteDoc(doc(db, "sectors", sectorId));
  removeFromLocalCollection("sectors", sectorId);
  invalidateCache("sectors");
  await auditAction("SECTOR_DELETE", "sector", sectorId);
}

export async function deleteUnit(unitId) {
  await deleteDoc(doc(db, "units", unitId));
  removeFromLocalCollection("units", unitId);
  invalidateCache("units");
  await auditAction("UNIT_DELETE", "unit", unitId);
}
