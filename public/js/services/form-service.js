import {
  ref,
  uploadBytes,
  getDownloadURL,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";
import { storage, DIVISION_ID } from "../config/firebase-config.js";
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
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  dedupedRead,
  auditAction,
} from "../core/db.js";

const FORMS_CACHE_TTL_MS = 5 * 60 * 1000;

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

export async function listRegistrationForms(maxItems = 50, forceRefresh = false, fullResync = false) {
  const key = `forms_list_${maxItems}`;
  if (fullResync) {
    clearLocalCollection("registrationForms");
    invalidateCache("forms_");
  }
  if (!forceRefresh && !fullResync) {
    const cached = getCached(key);
    if (cached) return cached;
  }
  return dedupedRead(key, async () => {
    const local = getLocalCollection("registrationForms");
    let list;
    const syncTime = Date.now();

    if (local && local.lastSyncedAt > 0 && !fullResync) {
      if (!forceRefresh) {
        setCached(key, local.items, FORMS_CACHE_TTL_MS);
        return local.items;
      }
      // Delta sync: fetch only updated/new forms
      const qDelta = query(
        collection(db, "registrationForms"),
        where("updatedAt", ">", toFirestoreTimestamp(local.lastSyncedAt))
      );
      const snap = await getDocs(qDelta);
      const delta = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list = mergeLocalCollectionDelta("registrationForms", delta, syncTime).sort(
        (a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)
      );
    } else {
      const isOtherDivAdmin =
        getActiveAdminRole() === "division_admin" && getActiveDivisionId() !== DIVISION_ID;
      const q = isOtherDivAdmin
        ? query(
            collection(db, "registrationForms"),
            where("divisionId", "==", getActiveDivisionId()),
            limit(maxItems)
          )
        : query(
            collection(db, "registrationForms"),
            orderBy("createdAt", "desc"),
            limit(maxItems)
          );
      const snap = await getDocs(q);
      list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setLocalCollection("registrationForms", list, syncTime);
    }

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

  if (!formData.id) {
    const status = publish ? "published" : "draft";
    const docPayload = {
      title,
      slug,
      divisionId: formData.divisionId || getActiveDivisionId(),
      instructions: String(formData.instructions || "").trim(),
      logoUrl: String(formData.logoUrl || "").trim(),
      logoPath: String(formData.logoPath || "").trim(),
      status,
      scopeType,
      organizationPosition,
      allowedSectorIds,
      allowedUnitIds,
      fields,
      ...(sections ? { sections } : {}),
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
        logoUrl: docPayload.logoUrl,
        logoPath: docPayload.logoPath,
        scopeType,
        organizationPosition,
        fields,
        ...(sections ? { sections } : {}),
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
    return ref.id;
  }

  const existing = await getRegistrationForm(formData.id);
  if (!existing) throw new Error("Registration form not found.");

  const nextVersion =
    existing.status === "published" || publish
      ? Number(existing.currentVersion || 1) + (existing.status === "published" ? 1 : 0)
      : Number(existing.currentVersion || 1);

  const nextStatus = publish ? "published" : existing.status || "draft";

  await updateDoc(doc(db, "registrationForms", formData.id), {
    title,
    slug,
    instructions: String(formData.instructions || "").trim(),
    logoUrl: String(formData.logoUrl || "").trim(),
    logoPath: String(formData.logoPath || "").trim(),
    status: nextStatus,
    scopeType,
    organizationPosition,
    allowedSectorIds,
    allowedUnitIds,
    fields,
    ...(sections ? { sections } : {}),
    currentVersion: nextVersion,
    updatedAt: serverTimestamp(),
    ...(publish && !existing.publishedAt ? { publishedAt: serverTimestamp() } : {}),
  });

  if (nextStatus === "published") {
    await setDoc(doc(db, "registrationForms", formData.id, "versions", String(nextVersion)), {
      version: nextVersion,
      title,
      instructions: String(formData.instructions || "").trim(),
      logoUrl: String(formData.logoUrl || "").trim(),
      logoPath: String(formData.logoPath || "").trim(),
      scopeType,
      organizationPosition,
      fields,
      ...(sections ? { sections } : {}),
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
        logoUrl: String(formData.logoUrl || "").trim(),
        logoPath: String(formData.logoPath || "").trim(),
        status: nextStatus,
        scopeType,
        organizationPosition,
        allowedSectorIds,
        allowedUnitIds,
        fields,
        ...(sections ? { sections } : {}),
        currentVersion: nextVersion,
        updatedAt: new Date(),
      },
    ],
    Date.now()
  );
  invalidateCache("forms_");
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
    logoUrl: source.logoUrl || "",
    logoPath: source.logoPath || "",
    status: "draft",
    scopeType: source.scopeType || "all_sectors",
    organizationPosition: source.organizationPosition === "bottom" ? "bottom" : "top",
    allowedSectorIds: source.allowedSectorIds || [],
    allowedUnitIds: source.allowedUnitIds || [],
    fields: source.fields || [],
    ...(Array.isArray(source.sections) ? { sections: source.sections } : {}),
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

export async function deleteRegistrationForm(formId) {
  await deleteDoc(doc(db, "registrationForms", formId));
  removeLocalCollectionItem("registrationForms", formId);
  invalidateCache("forms_");
  await auditAction("FORM_DELETE", "registrationForm", formId, {});
}
