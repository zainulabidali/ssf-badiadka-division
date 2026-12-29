import {
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";
import { storage, DIVISION_ID } from "../config/firebase-config.js";
import { normalizeEPassConfig, deleteEPassTemplate } from "./epass-service.js";
import { getActiveAdminRole, getActiveDivisionId } from "../core/session-state.js";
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
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  dedupedRead,
  auditAction,
} from "../core/db.js";

const FORMS_CACHE_TTL_MS = 2 * 60 * 1000;

export async function uploadRegistrationLogo(file) {
  if (!file) throw new Error("No logo file selected.");
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!allowedTypes.includes(file.type)) {
    throw new Error("Invalid logo format. Please upload a JPG, JPEG, PNG, or WebP image.");
  }
  const maxBytes = 2 * 1024 * 1024; // 2 MB
  if (file.size > maxBytes) {
    throw new Error("Logo file size must be 2 MB or less.");
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const logoPath = `org-assets/registration-logos/${Date.now()}_${safeName}`;
  const storageRef = ref(storage, logoPath);
  await uploadBytes(storageRef, file, { contentType: file.type });
  const logoUrl = await getDownloadURL(storageRef);
  return { logoUrl, logoPath };
}
export function getSafeRedirectUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname) {
      return parsed.href;
    }
  } catch {
    // Invalid URL
  }
  return null;
}

export function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/**
 * Generates a public registration URL compatible with both:
 * - Firebase Hosting / local dev server (/register/<slug>)
 * - VS Code Live Server served from workspace root (/public/register.html?form=<slug>)
 */
export function buildPublicFormUrl(slug, { sectorId = "", unitId = "", lock = false } = {}) {
  const isLiveServerPublic = window.location.pathname.startsWith("/public/");
  const params = new URLSearchParams();

  let base;
  if (isLiveServerPublic) {
    base = `${window.location.origin}/public/register.html`;
    params.set("form", slug);
  } else {
    base = `${window.location.origin}/register/${encodeURIComponent(slug)}`;
  }

  if (sectorId) params.set("sector", sectorId);
  if (unitId) params.set("unit", unitId);
  if ((sectorId || unitId) && lock) params.set("lock", "1");

  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

/**
 * Normalizes a form's sections & fields for backward compatibility.
 * If a form only has legacy `fields`, wraps them into a default section.
 */
export function normalizeFormSections(form) {
  if (Array.isArray(form?.sections) && form.sections.length > 0) {
    return form.sections.map((sec, sIdx) => ({
      id: sec.id || `sec_${sIdx + 1}`,
      title: sec.title || `Section ${sIdx + 1}`,
      description: sec.description || "",
      order: sIdx + 1,
      fields: Array.isArray(sec.fields) ? sec.fields : [],
    }));
  }

  const legacyFields = Array.isArray(form?.fields) ? form.fields : [];
  return [
    {
      id: "sec_default",
      title: "General Information",
      description: "",
      order: 1,
      fields: legacyFields,
    },
  ];
}

/**
 * Flattens structured sections into the `fields` array so existing validation,
 * submission table, and Excel export continue to work seamlessly.
 */
export function flattenSectionsToFields(sections) {
  const flat = [];
  let order = 1;
  for (const sec of sections) {
    flat.push({
      id: sec.id,
      type: "section_heading",
      label: sec.title,
      helpText: sec.description || "",
      visible: true,
      order: order++,
    });
    for (const f of sec.fields || []) {
      flat.push({ ...f, sectionId: sec.id, order: order++ });
    }
  }
  return flat;
}

export async function listRegistrationForms(maxItems = 100, forceRefresh = false, fullResync = false) {
  const role = getActiveAdminRole() || "anon";
  const activeDivId = getActiveDivisionId();
  const key = `forms_list_${role}_${activeDivId}_${maxItems}`;

  // Purge legacy localStorage snapshot so Super Admin & Division Admins always see newly created forms
  clearLocalCollection("registrationForms");

  if (forceRefresh || fullResync) {
    invalidateCache("forms_");
  } else {
    const cached = getCached(key);
    if (cached) return cached;
  }

  return dedupedRead(key, async () => {
    const isOtherDivAdmin = role === "division_admin" && activeDivId !== DIVISION_ID;
    const q = isOtherDivAdmin
      ? query(
          collection(db, "registrationForms"),
          where("divisionId", "==", activeDivId),
          limit(maxItems)
        )
      : query(collection(db, "registrationForms"), limit(maxItems));

    const snap = await getDocs(q);
    const getMs = (ts) => (ts?.toMillis ? ts.toMillis() : ts ? new Date(ts).getTime() || 0 : 0);
    const list = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (getMs(b.createdAt) || getMs(b.updatedAt)) - (getMs(a.createdAt) || getMs(a.updatedAt)));

    setCached(key, list, FORMS_CACHE_TTL_MS);
    return list;
  });
}

export async function getRegistrationForm(formId, forceRefresh = false) {
  const key = `forms_item_${formId}`;
  if (!forceRefresh) {
    const cached = getCached(key);
    if (cached) return cached;
  }
  return dedupedRead(key, async () => {
    const snap = await getDoc(doc(db, "registrationForms", formId));
    if (!snap.exists()) return null;
    const item = { id: snap.id, ...snap.data() };
    setCached(key, item, FORMS_CACHE_TTL_MS);
    return item;
  });
}

/**
 * Looks up a public registration form by `slug` (or document ID fallback).
 * Returns forms with status `'published'` or `'closed'` so the public page
 * can show a clear "Closed" message instead of "Not Found".
 */
export async function getPublicFormBySlugOrId(slugOrId, forceRefresh = false) {
  const clean = String(slugOrId || "").trim();
  if (!clean) return null;

  const cacheKey = `public_form_${clean}`;
  if (!forceRefresh) {
    const cached = getCached(cacheKey);
    if (cached) return cached;
  }

  return dedupedRead(cacheKey, async () => {
    const q = query(
      collection(db, "registrationForms"),
      where("slug", "==", clean),
      where("status", "in", ["published", "closed"]),
      limit(1)
    );
    const snap = await getDocs(q);
    if (!snap.empty) {
      const d = snap.docs[0];
      const item = { id: d.id, ...d.data() };
      setCached(cacheKey, item, FORMS_CACHE_TTL_MS);
      return item;
    }

    // Fallback: check if caller passed the Firestore document ID directly
    try {
      const byId = await getDoc(doc(db, "registrationForms", clean));
      if (byId.exists()) {
        const data = byId.data();
        if (["published", "closed"].includes(data.status)) {
          const item = { id: byId.id, ...data };
          setCached(cacheKey, item, FORMS_CACHE_TTL_MS);
          return item;
        }
      }
    } catch {
      // Ignore permission-denied on draft/non-existent IDs for unauthenticated public users
    }
    return null;
  });
}

// Keep alias for any callers
export const getPublishedFormBySlug = getPublicFormBySlugOrId;

async function assertUniqueSlug(slug, excludeFormId = null) {
  const q = query(collection(db, "registrationForms"), where("slug", "==", slug), limit(2));
  const snap = await getDocs(q);
  for (const d of snap.docs) {
    if (d.id !== excludeFormId) {
      throw new Error(`Public URL slug "${slug}" is already used by another registration.`);
    }
  }
}

export async function saveRegistrationForm(formData, publish = false, userUid = "") {
  const title = String(formData.title || "").trim();
  const slug = slugify(formData.slug || title);
  if (!title) throw new Error("Registration Name is required.");
  if (!slug || slug.length < 3) throw new Error("URL Slug must be at least 3 characters.");

  await assertUniqueSlug(slug, formData.id || null);

  const scopeType = formData.scopeType || "all_sectors";
  const organizationPosition = formData.organizationPosition === "bottom" ? "bottom" : "top";
  const redirectUrl = getSafeRedirectUrl(formData.redirectUrl);
  if (redirectUrl === null) {
    throw new Error("After Submission Redirect URL must be a valid http:// or https:// URL.");
  }
  const allowedSectorIds = scopeType === "selected_sectors" ? formData.allowedSectorIds || [] : [];
  const allowedUnitIds = scopeType === "selected_units" ? formData.allowedUnitIds || [] : [];

  if (scopeType === "selected_sectors" && allowedSectorIds.length === 0) {
    throw new Error("Please select at least one Sector.");
  }
  if (scopeType === "selected_units" && allowedUnitIds.length === 0) {
    throw new Error("Please select at least one Unit.");
  }

  const sections = Array.isArray(formData.sections)
    ? formData.sections.map((s, idx) => ({
        id: s.id || `sec_${idx + 1}`,
        title: String(s.title || `Section ${idx + 1}`).trim(),
        description: String(s.description || "").trim(),
        order: idx + 1,
        fields: (s.fields || []).map((f, fIdx) => ({ ...f, order: fIdx + 1 })),
      }))
    : null;

  const fields = sections
    ? flattenSectionsToFields(sections)
    : (formData.fields || []).map((f, idx) => ({ ...f, order: idx + 1 }));

  const ePassSettings = formData.ePassConfig
    ? normalizeEPassConfig(formData.ePassConfig)
    : null;
  const organizationName = String(formData.organizationName || "").trim();

  if (!formData.id) {
    const status = publish ? "published" : "draft";
    const docPayload = {
      title,
      slug,
      divisionId: formData.divisionId || getActiveDivisionId(),
      instructions: String(formData.instructions || "").trim(),
      redirectUrl,
      logoUrl: String(formData.logoUrl || "").trim(),
      logoPath: String(formData.logoPath || "").trim(),
      status,
      scopeType,
      organizationPosition,
      allowedSectorIds,
      allowedUnitIds,
      fields,
      ...(sections ? { sections } : {}),
      settings: {
        ...(ePassSettings ? { ePass: ePassSettings } : {}),
        ...(organizationName ? { organizationName } : {}),
      },
      currentVersion: 1,
      submissionCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (userUid) docPayload.createdBy = userUid;
    if (publish) docPayload.publishedAt = serverTimestamp();

    const ref = await addDoc(collection(db, "registrationForms"), docPayload);
    if (publish) {
      await setDoc(doc(db, "registrationForms", ref.id, "versions", "1"), {
        version: 1,
        title,
        instructions: docPayload.instructions,
        redirectUrl,
        logoUrl: docPayload.logoUrl,
        logoPath: docPayload.logoPath,
        scopeType,
        organizationPosition,
        fields,
        ...(sections ? { sections } : {}),
        settings: {
          ...(ePassSettings ? { ePass: ePassSettings } : {}),
          ...(organizationName ? { organizationName } : {}),
        },
        publishedAt: serverTimestamp(),
      });
    }
    await auditAction(publish ? "FORM_PUBLISH" : "FORM_CREATE", "registrationForm", ref.id, {
      title,
      slug,
    });
    mergeLocalCollectionDelta(
      "registrationForms",
      [{ ...docPayload, id: ref.id, createdAt: new Date(), updatedAt: new Date() }],
      Date.now()
    );
    invalidateCache("forms_");
    invalidateCache("public_form_");
    return ref.id;
  }

  const existing = await getRegistrationForm(formData.id);
  if (!existing) throw new Error("Registration form not found.");

  const nextVersion =
    existing.status === "published" || publish
      ? Number(existing.currentVersion || 1) + (existing.status === "published" ? 1 : 0)
      : Number(existing.currentVersion || 1);

  const nextStatus = publish ? "published" : existing.status || "draft";

  const mergedSettings = {
    ...(existing.settings || {}),
    ...(ePassSettings ? { ePass: ePassSettings } : {}),
  };
  if (organizationName) {
    mergedSettings.organizationName = organizationName;
  } else {
    delete mergedSettings.organizationName;
  }

  await updateDoc(doc(db, "registrationForms", formData.id), {
    title,
    slug,
    instructions: String(formData.instructions || "").trim(),
    redirectUrl,
    logoUrl: String(formData.logoUrl || "").trim(),
    logoPath: String(formData.logoPath || "").trim(),
    status: nextStatus,
    scopeType,
    organizationPosition,
    allowedSectorIds,
    allowedUnitIds,
    fields,
    ...(sections ? { sections } : {}),
    settings: mergedSettings,
    currentVersion: nextVersion,
    updatedAt: serverTimestamp(),
    ...(publish && !existing.publishedAt ? { publishedAt: serverTimestamp() } : {}),
  });

  if (nextStatus === "published") {
    await setDoc(doc(db, "registrationForms", formData.id, "versions", String(nextVersion)), {
      version: nextVersion,
      title,
      instructions: String(formData.instructions || "").trim(),
      redirectUrl,
      logoUrl: String(formData.logoUrl || "").trim(),
      logoPath: String(formData.logoPath || "").trim(),
      scopeType,
      organizationPosition,
      fields,
      ...(sections ? { sections } : {}),
      settings: mergedSettings,
      publishedAt: serverTimestamp(),
    });
  }

  await auditAction(publish ? "FORM_PUBLISH" : "FORM_UPDATE", "registrationForm", formData.id, {
    title,
    version: nextVersion,
  });
  mergeLocalCollectionDelta(
    "registrationForms",
    [
      {
        ...existing,
        id: formData.id,
        title,
        slug,
        instructions: String(formData.instructions || "").trim(),
        redirectUrl,
        logoUrl: String(formData.logoUrl || "").trim(),
        logoPath: String(formData.logoPath || "").trim(),
        status: nextStatus,
        scopeType,
        organizationPosition,
        allowedSectorIds,
        allowedUnitIds,
        fields,
        ...(sections ? { sections } : {}),
        settings: mergedSettings,
        currentVersion: nextVersion,
        updatedAt: new Date(),
      },
    ],
    Date.now()
  );
  invalidateCache("forms_");
  invalidateCache("public_form_");
  return formData.id;
}

export async function updateFormStatus(formId, status) {
  const patch = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (status === "published") {
    patch.publishedAt = serverTimestamp();
  }
  await updateDoc(doc(db, "registrationForms", formId), patch);
  const existing = await getRegistrationForm(formId);
  if (existing) {
    mergeLocalCollectionDelta(
      "registrationForms",
      [{ ...existing, status, updatedAt: new Date() }],
      Date.now()
    );
  }
  invalidateCache("forms_");
  await auditAction("FORM_STATUS_CHANGE", "registrationForm", formId, { status });
}

export async function duplicateRegistrationForm(formId, userUid = "") {
  const source = await getRegistrationForm(formId);
  if (!source) throw new Error("Source registration form not found.");

  const newTitle = `${source.title} (Copy)`;
  const suffix = Math.random().toString(36).slice(2, 6);
  const newSlug = slugify(`${source.slug}-copy-${suffix}`);

  const payload = {
    title: newTitle,
    slug: newSlug,
    instructions: source.instructions || "",
    redirectUrl: source.redirectUrl || "",
    logoUrl: source.logoUrl || "",
    logoPath: source.logoPath || "",
    status: "draft",
    scopeType: source.scopeType || "all_sectors",
    organizationPosition: source.organizationPosition === "bottom" ? "bottom" : "top",
    allowedSectorIds: source.allowedSectorIds || [],
    allowedUnitIds: source.allowedUnitIds || [],
    fields: source.fields || [],
    ...(Array.isArray(source.sections) ? { sections: source.sections } : {}),
    ...(source.settings ? { settings: source.settings } : {}),
    currentVersion: 1,
    submissionCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (userUid) payload.createdBy = userUid;

  const ref = await addDoc(collection(db, "registrationForms"), payload);
  mergeLocalCollectionDelta(
    "registrationForms",
    [{ ...payload, id: ref.id, createdAt: new Date(), updatedAt: new Date() }],
    Date.now()
  );
  invalidateCache("forms_");
  await auditAction("FORM_DUPLICATE", "registrationForm", ref.id, {
    sourceFormId: formId,
    title: newTitle,
  });
  return ref.id;
}

async function deleteSubcollectionBatched(formId, subcollectionName, onDoc) {
  const colRef = collection(db, "registrationForms", formId, subcollectionName);
  while (true) {
    const snap = await getDocs(query(colRef, limit(400)));
    if (snap.empty) break;
    if (onDoc) {
      for (const d of snap.docs) {
        await onDoc(d.data());
      }
    }
    const batch = writeBatch(db);
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit();
    if (snap.size < 400) break;
  }
}

export async function deleteRegistrationForm(formId) {
  const formRef = doc(db, "registrationForms", formId);
  const formSnap = await getDoc(formRef);
  const formData = formSnap.exists() ? formSnap.data() : null;

  // Clean up submissions (and their exclusive uploaded files) + subcollections
  const uploadPrefix = `public-uploads/${formId}/`;
  await deleteSubcollectionBatched(formId, "submissions", async (subData) => {
    if (!subData?.data || typeof subData.data !== "object") return;
    for (const val of Object.values(subData.data)) {
      if (val && typeof val === "object" && typeof val.path === "string" && val.path.startsWith(uploadPrefix)) {
        await deleteObject(ref(storage, val.path)).catch(() => {});
      }
    }
  });

  for (const subCol of ["versions", "shards", "aggregates"]) {
    await deleteSubcollectionBatched(formId, subCol).catch((err) => {
      if (err?.code !== "permission-denied") throw err;
    });
  }

  if (formData?.logoPath && String(formData.logoPath).startsWith("form-logos/")) {
    await deleteObject(ref(storage, formData.logoPath)).catch(() => {});
  }
  if (formData?.settings?.ePass?.templatePath) {
    await deleteEPassTemplate(formData.settings.ePass.templatePath);
  }

  await deleteDoc(formRef);
  clearLocalCollection(`submissions_${formId}`);
  removeLocalCollectionItem("registrationForms", formId);
  invalidateCache("forms_");
  invalidateCache(`aggregates_${formId}`);
  await auditAction("FORM_DELETE", "registrationForm", formId, {});
}

function generateSecureTokenHex(byteLen = 16) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Returns or creates a unique, unguessable scannerToken for a specific registration form.
 */
export async function getOrCreateScannerToken(formId) {
  if (!formId) throw new Error("Form ID is required.");
  const form = await getRegistrationForm(formId, true);
  if (!form) throw new Error("Registration form not found.");

  const existingToken = form.settings?.scannerToken;
  if (typeof existingToken === "string" && existingToken.length >= 24) {
    return existingToken;
  }

  const newToken = generateSecureTokenHex(16);
  const nextSettings = { ...(form.settings || {}), scannerToken: newToken };
  await updateDoc(doc(db, "registrationForms", formId), {
    settings: nextSettings,
    updatedAt: serverTimestamp(),
  });
  invalidateCache("forms_");
  return newToken;
}

/**
 * Resolves a registration form exclusively from its unique scannerToken.
 */
export async function getFormByScannerToken(token) {
  const clean = String(token || "").trim();
  if (!clean || clean.length < 24) return null;

  const q = query(
    collection(db, "registrationForms"),
    where("settings.scannerToken", "==", clean),
    limit(1)
  );
  const snap = await getDocs(q);
  if (snap.empty) return null;
  const d = snap.docs[0];
  return { id: d.id, ...d.data() };
}
