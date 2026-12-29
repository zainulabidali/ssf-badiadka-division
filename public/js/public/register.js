import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";
import {
  storage,
  SUBMIT_ENDPOINT,
  CLOUD_FUNCTIONS_ENABLED,
  FUNCTIONS_REGION,
  firebaseConfig,
  getAppCheckHeader,
} from "../config/firebase-config.js";
import { getDivisionInfo, getActiveSectors, getActiveUnitsBySector } from "../services/org-service.js";
import { getPublicFormBySlugOrId, normalizeFormSections, getSafeRedirectUrl } from "../services/form-service.js";
import {
  downloadSingleEPassPng,
  saveLocalEPassReceipt,
  findLocalEPassReceipt,
} from "../services/epass-service.js";
import {
  db,
  collection,
  query,
  where,
  getDocs,
  addDoc,
  serverTimestamp,
} from "../core/db.js";
import { esc } from "../core/ui.js";

const appEl = document.getElementById("public-app");

function getSlugFromLocation() {
  const parts = window.location.pathname.split("/").filter(Boolean);
  const regIdx = parts.indexOf("register");
  if (regIdx !== -1 && parts[regIdx + 1]) {
    return decodeURIComponent(parts[regIdx + 1]);
  }
  const search = new URLSearchParams(window.location.search);
  if (search.get("form")) return search.get("form");
  if (search.get("id")) return search.get("id");
  const hashMatch = window.location.hash.match(/register\/([^/?#]+)/);
  if (hashMatch) return decodeURIComponent(hashMatch[1]);
  return "";
}

async function fetchUnitsByIds(unitIds) {
  if (!unitIds || unitIds.length === 0) return [];
  const results = [];
  for (let i = 0; i < unitIds.length; i += 30) {
    const chunk = unitIds.slice(i, i + 30);
    const q = query(
      collection(db, "units"),
      where("__name__", "in", chunk),
      where("active", "==", true)
    );
    const snap = await getDocs(q);
    snap.docs.forEach((d) => results.push({ id: d.id, ...d.data() }));
  }
  return results.sort((a, b) => a.name.localeCompare(b.name));
}

function withTimeout(promise, ms = 12000, message = "Request timed out. Please check your internet connection and retry.") {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function init() {
  const slugOrId = getSlugFromLocation();
  if (!slugOrId) {
    renderMessage("Invalid Link", "No registration form was specified in this URL.");
    return;
  }

  try {
    // Fetch division info, form config, and active sectors in a single parallel batch
    let [division, form, allSectors] = await withTimeout(
      Promise.all([
        getDivisionInfo(),
        getPublicFormBySlugOrId(slugOrId),
        getActiveSectors(),
      ]),
      12000
    );

    if (form?.settings?.ePass?.enabled && !form?.settings?.ePass?.templateDataUrl) {
      form = (await getPublicFormBySlugOrId(slugOrId, true)) || form;
    }

    if (!form) {
      renderMessage(
        "Registration Unavailable",
        "This registration form is not yet published or does not exist."
      );
      return;
    }

    if (form.status === "closed") {
      document.title = `${form.title} — Closed`;
      renderMessage(
        "Registration Closed",
        `"${form.title}" is now closed and no longer accepting public submissions.`
      );
      return;
    }

    document.title = `${form.title} — ${division.name}`;

    const urlParams = new URLSearchParams(window.location.search);
    const preSectorId = urlParams.get("sector") || "";
    const preUnitId = urlParams.get("unit") || "";
    const isLocked = urlParams.get("lock") === "1";

    let allowedSectors = [];
    let allowedUnits = [];

    if (form.scopeType === "selected_units") {
      allowedUnits = await withTimeout(fetchUnitsByIds(form.allowedUnitIds || []), 10000);
      const sectorIds = new Set(allowedUnits.map((u) => u.sectorId));
      allowedSectors = allSectors.filter((s) => sectorIds.has(s.id));
    } else {
      allowedSectors =
        form.scopeType === "selected_sectors"
          ? allSectors.filter((s) => (form.allowedSectorIds || []).includes(s.id))
          : allSectors;
    }

    renderForm({
      division,
      form,
      allowedSectors,
      allowedUnits,
      preSectorId,
      preUnitId,
      isLocked,
    });
  } catch (err) {
    renderMessage(
      "Unable to Load Form",
      err.message || "Please check your connection and try again.",
      true
    );
  }
}

function renderMessage(title, text, showRetry = false) {
  appEl.innerHTML = `
    <div class="card public-card public-header p-4 text-center">
      <div class="small text-uppercase fw-semibold text-brand mb-1">BADIADKA Division</div>
      <h1 class="h4 classic-heading fw-bold mb-2">${esc(title)}</h1>
      <p class="text-muted mb-0">${esc(text)}</p>
      ${
        showRetry
          ? `<div class="mt-3"><button type="button" class="btn btn-primary btn-sm px-4" id="pub-retry-btn">Retry</button></div>`
          : ""
      }
    </div>
  `;
  document.getElementById("pub-retry-btn")?.addEventListener("click", () => {
    appEl.innerHTML = `
      <div class="card public-card public-header p-4 text-center text-muted">
        <div class="spinner-border spinner-border-sm mx-auto mb-2" role="status"></div>
        <div class="small">Loading registration form...</div>
      </div>
    `;
    init();
  });
}

function generateLocalRegNumber() {
  const year = new Date().getFullYear();
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `BDK-${year}-${rand}`;
}

function extractApplicantSummary(fields, data) {
  let applicantName = "";
  let mobileNumber = "";
  let classFilterValue = null;

  for (const f of fields) {
    if (["section_heading", "instructions"].includes(f.type)) continue;
    const val = data[f.id];
    if (!applicantName && /name/i.test(f.label || "") && typeof val === "string" && val.trim()) {
      applicantName = val.trim();
    }
    if (!mobileNumber && f.type === "phone" && val) {
      mobileNumber = String(val).replace(/\D/g, "");
    }
    if (!classFilterValue && /^(class|grade|category)$/i.test((f.label || "").trim()) && val) {
      classFilterValue = String(val);
    }
  }
  return {
    applicantName: applicantName || "Applicant",
    applicantNameLower: (applicantName || "Applicant").toLowerCase(),
    mobileNumber: mobileNumber || "0000000000",
    classFilterValue,
  };
}

function renderForm({
  division,
  form,
  allowedSectors,
  allowedUnits,
  preSectorId,
  preUnitId,
  isLocked,
}) {
  let idempotencyKey = crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const isUnitMode = form.scopeType === "selected_units";
  const effectivePreSector =
    preSectorId || (!isUnitMode && allowedSectors.length === 1 ? allowedSectors[0].id : "");
  const effectivePreUnit =
    preUnitId || (isUnitMode && allowedUnits.length === 1 ? allowedUnits[0].id : "");
  const sections = normalizeFormSections(form);
  const allFields = sections.flatMap((s) => s.fields || []);

  const logoSrc = form.logoUrl || division.logoUrl || "";
  const orgPosition = form.organizationPosition === "bottom" ? "bottom" : "top";
  const ePassCfg = form.settings?.ePass;
  const hasEPass = Boolean(ePassCfg?.enabled && ePassCfg?.templateUrl);

  const orgSectionHtml = `
    <div id="pub-org-section" class="${orgPosition === "bottom" ? "pub-section-block" : ""}">
      <h2 class="h6 public-section-header ${orgPosition === "top" ? "mt-0" : ""}">Organization Selection</h2>
      ${
        isUnitMode
          ? `
        <div class="mb-3">
          <label class="form-label required-asterisk" for="pub-unit">Select Unit</label>
          <select class="form-select" id="pub-unit" required ${(isLocked && preUnitId) || allowedUnits.length === 1 ? "disabled" : ""}>
            ${allowedUnits.length === 1 ? "" : `<option value="">Choose Unit...</option>`}
            ${allowedUnits
              .map(
                (u) =>
                  `<option value="${esc(u.id)}" data-sector="${esc(u.sectorId)}" data-sector-name="${esc(u.sectorName || "")}" ${effectivePreUnit === u.id ? "selected" : ""}>${esc(u.name)} (${esc(u.sectorName || "")})</option>`
              )
              .join("")}
          </select>
          <input type="hidden" id="pub-sector-auto" value="${esc(effectivePreSector)}" />
        </div>
      `
          : `
        <div class="row g-3 mb-3">
          <div class="col-md-6">
            <label class="form-label required-asterisk" for="pub-sector">Select Sector</label>
            <select class="form-select" id="pub-sector" required ${(isLocked && preSectorId) || allowedSectors.length === 1 ? "disabled" : ""}>
              ${allowedSectors.length === 1 ? "" : `<option value="">Choose Sector...</option>`}
              ${allowedSectors
                .map(
                  (s) =>
                    `<option value="${esc(s.id)}" ${effectivePreSector === s.id ? "selected" : ""}>${esc(s.name)}</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="col-md-6">
            <label class="form-label required-asterisk" for="pub-unit">Select Unit</label>
            <select class="form-select" id="pub-unit" required ${isLocked && preUnitId ? "disabled" : ""}>
              <option value="">Select Sector first...</option>
            </select>
          </div>
        </div>
      `
      }
    </div>
  `;

  const dynamicSectionsHtml = `
    <div id="pub-dynamic-sections">
      ${sections
        .map(
          (sec, idx) => `
        <div class="pub-section-block">
          <h2 class="h6 public-section-header ${orgPosition === "bottom" && idx === 0 ? "mt-0" : ""}">${esc(sec.title)}</h2>
          ${sec.description ? `<p class="small text-muted mb-3">${esc(sec.description)}</p>` : ""}
          ${(sec.fields || []).filter((f) => f.visible !== false).map(renderFieldHtml).join("")}
        </div>
      `
        )
        .join("")}
    </div>
  `;

  appEl.innerHTML = `
    <div class="card public-card public-header p-4 mb-3">
      ${logoSrc ? `<img src="${esc(logoSrc)}" alt="${esc(form.title)}" class="public-logo" decoding="async" />` : ""}
      <div>
        <span class="public-division-badge">${esc(division.name)}</span>
      </div>
      <h1 class="public-title">${esc(form.title)}</h1>
      ${form.instructions ? `<p class="text-muted small mb-0 mt-2 mx-auto" style="max-width: 560px;">${esc(form.instructions)}</p>` : ""}
      ${
        hasEPass
          ? `<div class="mt-3">
              <button type="button" class="btn btn-sm btn-outline-primary" id="pub-open-epass-lookup">
                Already Registered? Re-download E-Pass
              </button>
            </div>`
          : ""
      }
    </div>

    <form id="public-reg-form" class="card public-card p-3 p-md-4" novalidate>
      <div id="pub-error-box" class="alert alert-danger d-none" role="alert"></div>

      ${orgPosition === "bottom" ? dynamicSectionsHtml + orgSectionHtml : orgSectionHtml + dynamicSectionsHtml}

      <div class="d-grid mt-4">
        <button type="submit" class="btn btn-primary public-submit-btn" id="pub-submit-btn">
          Submit Registration
        </button>
      </div>
    </form>
  `;

  const sectorSel = document.getElementById("pub-sector");
  const unitSel = document.getElementById("pub-unit");

  document.getElementById("pub-open-epass-lookup")?.addEventListener("click", () => {
    renderEPassRetrievalView({
      division,
      form,
      onBack: () =>
        renderForm({
          division,
          form,
          allowedSectors,
          allowedUnits,
          preSectorId,
          preUnitId,
          isLocked,
        }),
    });
  });

  const loadUnitsForSector = async (sectorId, selectedUnit = "") => {
    if (!unitSel || isUnitMode) return;
    unitSel.value = "";
    if (!sectorId) {
      unitSel.innerHTML = `<option value="">Select Sector first...</option>`;
      return;
    }
    unitSel.innerHTML = `<option value="">Loading units...</option>`;
    const units = await getActiveUnitsBySector(sectorId);
    const autoUnit = selectedUnit || (units.length === 1 ? units[0].id : "");
    unitSel.innerHTML =
      (units.length === 1 ? "" : `<option value="">Choose Unit...</option>`) +
      units
        .map(
          (u) =>
            `<option value="${esc(u.id)}" ${autoUnit === u.id ? "selected" : ""}>${esc(u.name)}</option>`
        )
        .join("");
  };

  if (!isUnitMode && sectorSel) {
    sectorSel.addEventListener("change", () => loadUnitsForSector(sectorSel.value, ""));
    if (effectivePreSector) {
      loadUnitsForSector(effectivePreSector, preUnitId);
    }
  }

  if (isUnitMode && unitSel) {
    const syncAutoSector = () => {
      const opt = unitSel.options[unitSel.selectedIndex];
      document.getElementById("pub-sector-auto").value = opt?.dataset?.sector || "";
    };
    unitSel.addEventListener("change", syncAutoSector);
    syncAutoSector();
  }

  const formEl = document.getElementById("public-reg-form");
  let isSubmitting = false;
  const evaluateConditionals = () => {
    const values = collectFormValues(formEl, allFields);
    allFields.forEach((f) => {
      if (!f.conditional?.fieldId) return;
      const wrap = document.getElementById(`wrap-${f.id}`);
      if (!wrap) return;
      const targetVal = values[f.conditional.fieldId];
      const match = Array.isArray(targetVal)
        ? targetVal.includes(f.conditional.value)
        : String(targetVal ?? "") === String(f.conditional.value ?? "");
      wrap.classList.toggle("d-none", !match);
    });
  };
  formEl.addEventListener("change", evaluateConditionals);
  formEl.addEventListener("input", evaluateConditionals);
  evaluateConditionals();

  formEl.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    const errBox = document.getElementById("pub-error-box");
    const submitBtn = document.getElementById("pub-submit-btn");
    errBox.classList.add("d-none");

    const sectorId = isUnitMode
      ? document.getElementById("pub-sector-auto").value
      : sectorSel?.value || effectivePreSector;
    const unitId = unitSel?.value || effectivePreUnit;

    if (!sectorId || !unitId) {
      errBox.textContent = "Please select both Sector and Unit.";
      errBox.classList.remove("d-none");
      errBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }

    // Client-side required validation for visible fields
    const data = collectFormValues(formEl, allFields);
    for (const f of allFields) {
      if (["section_heading", "instructions", "file"].includes(f.type)) continue;
      if (f.visible === false) continue;
      const wrap = document.getElementById(`wrap-${f.id}`);
      if (wrap && wrap.classList.contains("d-none")) continue;
      const val = data[f.id];
      const isEmpty =
        val === undefined ||
        val === null ||
        (typeof val === "string" && val.trim() === "") ||
        (Array.isArray(val) && val.length === 0);
      if (f.required && isEmpty) {
        errBox.textContent = `${f.label} is required.`;
        errBox.classList.remove("d-none");
        errBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
        return;
      }
    }

    isSubmitting = true;
    submitBtn.disabled = true;
    submitBtn.style.pointerEvents = "none";
    submitBtn.classList.add("is-sending");
    submitBtn.innerHTML = `
      <svg class="send-plane-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <line x1="22" y1="2" x2="11" y2="13"></line>
        <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
      </svg>
      <span class="send-btn-text">Submitting...</span>
    `;

    try {
      for (const f of allFields) {
        if (f.type !== "file" || f.visible === false) continue;
        const input = formEl.querySelector(`[data-field-id="${f.id}"]`);
        const file = input?.files?.[0];
        if (f.required && !file) {
          throw new Error(`${f.label} is required.`);
        }
        if (file) {
          if (file.size > 5 * 1024 * 1024) {
            throw new Error(`${f.label} exceeds maximum file size of 5 MB.`);
          }
          const uploadId = crypto.randomUUID ? crypto.randomUUID() : Date.now();
          const path = `public-uploads/${form.id}/${uploadId}/${file.name}`;
          const storageRef = ref(storage, path);
          await uploadBytes(storageRef, file);
          const url = await getDownloadURL(storageRef);
          data[f.id] = { name: file.name, path, url, size: file.size };
        }
      }

      let regNumber = "";
      let submittedViaCloudFunction = false;
      const resolvedSectorName =
        allowedSectors.find((s) => s.id === sectorId)?.name ||
        unitSel?.options?.[unitSel.selectedIndex]?.dataset?.sectorName ||
        "";
      const resolvedUnitName =
        unitSel?.options?.[unitSel.selectedIndex]?.textContent?.split(" (")[0] || "";
      const applicantSummary = extractApplicantSummary(allFields, data);

      if (CLOUD_FUNCTIONS_ENABLED) {
        try {
          const appCheckHeaders = await getAppCheckHeader();
          const resp = await fetch(SUBMIT_ENDPOINT, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...appCheckHeaders,
            },
            body: JSON.stringify({
              formId: form.id,
              idempotencyKey,
              sectorId,
              unitId,
              data,
            }),
          });
          if (resp.ok) {
            const result = await resp.json();
            regNumber = result.registrationNumber;
            submittedViaCloudFunction = true;
          } else if (resp.status === 400) {
            const errRes = await resp.json();
            throw new Error(errRes.error || "Please check your form entries.");
          }
        } catch (netErr) {
          if (netErr.message && netErr.message.includes("required")) throw netErr;
        }
      }

      if (!submittedViaCloudFunction) {
        regNumber = generateLocalRegNumber();

        await addDoc(collection(db, "registrationForms", form.id, "submissions"), {
          registrationNumber: regNumber,
          formId: form.id,
          formVersion: form.currentVersion || 1,
          idempotencyKey,
          applicantName: applicantSummary.applicantName,
          applicantNameLower: applicantSummary.applicantNameLower,
          mobileNumber: applicantSummary.mobileNumber,
          sectorId,
          sectorName: resolvedSectorName,
          unitId,
          unitName: resolvedUnitName,
          classFilterValue: applicantSummary.classFilterValue || "",
          data,
          status: "pending",
          source: "public_web",
          submittedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const submissionForPass = {
        registrationNumber: regNumber,
        applicantName: applicantSummary.applicantName,
        mobileNumber: applicantSummary.mobileNumber,
        sectorName: resolvedSectorName,
        unitName: resolvedUnitName,
        data,
      };

      if (hasEPass) {
        saveLocalEPassReceipt(form.id, submissionForPass);
      }

      const safeRedirectUrl = getSafeRedirectUrl(form.redirectUrl);
      if (safeRedirectUrl && !hasEPass) {
        const textSpan = submitBtn.querySelector(".send-btn-text");
        if (textSpan) textSpan.textContent = "Redirecting...";
        window.location.replace(safeRedirectUrl);
        return;
      }

      const isWhatsAppUrl = safeRedirectUrl && /whatsapp\.com|wa\.me/i.test(safeRedirectUrl);

      appEl.innerHTML = `
        <div class="card public-card success-hero-card text-center success-card-enter">
          <div class="success-check-wrap">
            <svg class="success-check-svg" viewBox="0 0 52 52" aria-hidden="true">
              <circle class="success-check-circle" cx="26" cy="26" r="24" fill="none" />
              <path class="success-check-path" fill="none" d="M15 27l7 7 15-15" />
            </svg>
          </div>

          <div class="mb-3">
            <span class="success-badge-pill">Registration Confirmed</span>
          </div>

          <div class="small text-uppercase fw-semibold text-brand mb-1">${esc(division.name)}</div>
          <h2 class="h3 fw-bold mb-2">${esc(form.title)}</h2>
          <p class="text-muted small mb-3 mx-auto" style="max-width: 440px;">
            Your registration has been successfully recorded. Please save your Unique Registration ID${hasEPass ? " and download your E-Pass" : ""}.
          </p>

          <div class="mb-3">
            <div class="success-participant-meta">
              <strong>${esc(applicantSummary.applicantName)}</strong>
              ${resolvedSectorName ? `<span>&middot;</span><span>${esc(resolvedSectorName)}</span>` : ""}
              ${resolvedUnitName ? `<span>&middot;</span><span>${esc(resolvedUnitName)}</span>` : ""}
            </div>
          </div>

          <div class="success-reg-card reg-number-pop mb-4">
            <div class="success-reg-label mb-1">Unique Registration Number</div>
            <div class="d-flex align-items-center justify-content-center gap-2 flex-wrap">
              <span class="success-reg-code font-monospace" id="success-reg-id-text">${esc(regNumber)}</span>
              <button type="button" class="btn btn-sm btn-light border" id="btn-copy-reg-id" title="Copy Registration Number">
                Copy
              </button>
            </div>
          </div>

          <div class="success-actions-stack">
            ${
              hasEPass
                ? `<button type="button" class="btn btn-primary success-action-btn" id="btn-download-epass">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    <span>Download E-Pass (PNG)</span>
                  </button>`
                : ""
            }
            ${
              safeRedirectUrl
                ? `<a href="${esc(safeRedirectUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-success success-action-btn">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                    <span>${isWhatsAppUrl ? "Join WhatsApp Group" : "Continue"}</span>
                  </a>`
                : ""
            }
            <button type="button" class="btn btn-outline-secondary success-action-btn" id="btn-submit-another">
              Submit Another Registration
            </button>
          </div>
          <div id="epass-dl-status" class="small text-muted mt-3"></div>
        </div>
      `;

      document.getElementById("btn-copy-reg-id")?.addEventListener("click", async (ev) => {
        const copyBtn = ev.currentTarget;
        try {
          await navigator.clipboard.writeText(regNumber);
          copyBtn.textContent = "Copied!";
          setTimeout(() => {
            copyBtn.textContent = "Copy";
          }, 1800);
        } catch {
          // Ignore clipboard errors
        }
      });

      document.getElementById("btn-download-epass")?.addEventListener("click", async (ev) => {
        const dlBtn = ev.currentTarget;
        const statusEl = document.getElementById("epass-dl-status");
        dlBtn.disabled = true;
        dlBtn.querySelector("span").textContent = "Generating E-Pass...";
        if (statusEl) statusEl.textContent = "";
        try {
          await downloadSingleEPassPng(ePassCfg, submissionForPass, form);
          if (statusEl) statusEl.textContent = "E-Pass PNG image downloaded successfully.";
        } catch (dlErr) {
          if (statusEl) statusEl.textContent = dlErr.message || "Failed to generate E-Pass PNG.";
        } finally {
          dlBtn.disabled = false;
          dlBtn.querySelector("span").textContent = "Download E-Pass (PNG)";
        }
      });

      document.getElementById("btn-submit-another")?.addEventListener("click", () => {
        renderForm({
          division,
          form,
          allowedSectors,
          allowedUnits,
          preSectorId,
          preUnitId,
          isLocked,
        });
      });
    } catch (err) {
      isSubmitting = false;
      errBox.textContent = err.message || "Submission failed.";
      errBox.classList.remove("d-none");
      errBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
      submitBtn.disabled = false;
      submitBtn.style.pointerEvents = "";
      submitBtn.classList.remove("is-sending");
      submitBtn.textContent = "Submit Registration";
    }
  });
}

function renderFieldHtml(f) {
  if (f.type === "section_heading") {
    return `<h3 class="h6 public-section-header">${esc(f.label)}</h3>`;
  }
  if (f.type === "instructions") {
    return `<p class="small text-muted mb-3">${esc(f.label)}</p>`;
  }

  const reqAttr = f.required ? "required" : "";
  const reqCls = f.required ? "required-asterisk" : "";
  const id = `fld-${esc(f.id)}`;
  let inputHtml = "";

  switch (f.type) {
    case "long_text":
      inputHtml = `<textarea class="form-control" id="${id}" data-field-id="${esc(f.id)}" rows="3" placeholder="${esc(f.placeholder || "")}" ${reqAttr}></textarea>`;
      break;
    case "phone":
      inputHtml = `<input type="tel" class="form-control" id="${id}" data-field-id="${esc(f.id)}" placeholder="${esc(f.placeholder || "10-digit mobile number")}" ${reqAttr} />`;
      break;
    case "email":
      inputHtml = `<input type="email" class="form-control" id="${id}" data-field-id="${esc(f.id)}" placeholder="${esc(f.placeholder || "")}" ${reqAttr} />`;
      break;
    case "number":
      inputHtml = `<input type="number" class="form-control" id="${id}" data-field-id="${esc(f.id)}" placeholder="${esc(f.placeholder || "")}" ${reqAttr} />`;
      break;
    case "date":
      inputHtml = `<input type="date" class="form-control" id="${id}" data-field-id="${esc(f.id)}" ${reqAttr} />`;
      break;
    case "dropdown":
      inputHtml = `
        <select class="form-select" id="${id}" data-field-id="${esc(f.id)}" ${reqAttr}>
          <option value="">Select...</option>
          ${(f.options || []).map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}
        </select>
      `;
      break;
    case "radio":
      inputHtml = (f.options || [])
        .map(
          (o, i) => `
        <div class="form-check">
          <input class="form-check-input" type="radio" name="radio-${esc(f.id)}" id="${id}-${i}" data-field-id="${esc(f.id)}" value="${esc(o)}" ${reqAttr} />
          <label class="form-check-label" for="${id}-${i}">${esc(o)}</label>
        </div>
      `
        )
        .join("");
      break;
    case "checkboxes":
      inputHtml = (f.options || [])
        .map(
          (o, i) => `
        <div class="form-check">
          <input class="form-check-input" type="checkbox" id="${id}-${i}" data-field-id="${esc(f.id)}" value="${esc(o)}" />
          <label class="form-check-label" for="${id}-${i}">${esc(o)}</label>
        </div>
      `
        )
        .join("");
      break;
    case "file":
      inputHtml = `<input type="file" class="form-control" id="${id}" data-field-id="${esc(f.id)}" accept=".jpg,.jpeg,.png,.webp,.pdf" ${reqAttr} />`;
      break;
    default:
      inputHtml = `<input type="text" class="form-control" id="${id}" data-field-id="${esc(f.id)}" placeholder="${esc(f.placeholder || "")}" ${reqAttr} />`;
  }

  return `
    <div class="mb-3" id="wrap-${esc(f.id)}">
      <label class="form-label ${reqCls}" for="${id}">${esc(f.label)}</label>
      ${inputHtml}
      ${f.helpText ? `<div class="form-text">${esc(f.helpText)}</div>` : ""}
    </div>
  `;
}

function collectFormValues(formEl, fields) {
  const data = {};
  for (const f of fields) {
    if (["section_heading", "instructions", "file"].includes(f.type)) continue;
    if (f.type === "radio") {
      const checked = formEl.querySelector(`input[name="radio-${f.id}"]:checked`);
      data[f.id] = checked ? checked.value : "";
    } else if (f.type === "checkboxes") {
      const checked = Array.from(
        formEl.querySelectorAll(`input[type="checkbox"][data-field-id="${f.id}"]:checked`)
      );
      data[f.id] = checked.map((c) => c.value);
    } else {
      const el = formEl.querySelector(`[data-field-id="${f.id}"]`);
      data[f.id] = el ? el.value : "";
    }
  }
  return data;
}

function renderEPassRetrievalView({ division, form, onBack }) {
  const ePassCfg = form.settings?.ePass;
  appEl.innerHTML = `
    <div class="card public-card public-header p-4 mb-3">
      <div><span class="public-division-badge">${esc(division.name)}</span></div>
      <h1 class="public-title">${esc(form.title)}</h1>
      <p class="text-muted small mb-0 mt-1">Re-download your existing E-Pass without creating a new registration.</p>
    </div>

    <form id="epass-lookup-form" class="card public-card p-3 p-md-4">
      <div id="epass-lookup-err" class="alert alert-danger small d-none"></div>
      <div id="epass-lookup-ok" class="alert alert-success small d-none"></div>

      <div class="mb-3">
        <label class="form-label required-asterisk" for="ep-reg-id">Unique Registration Number</label>
        <input type="text" class="form-control" id="ep-reg-id" placeholder="e.g. BDK-2026-A1B2C3" required />
      </div>
      <div class="mb-3">
        <label class="form-label required-asterisk" for="ep-mobile">Registered Mobile Number</label>
        <input type="tel" class="form-control" id="ep-mobile" placeholder="10-digit registered mobile number" required />
        <div class="form-text">Used to verify ownership before granting access to your E-Pass.</div>
      </div>

      <div class="d-flex flex-wrap gap-2 justify-content-between mt-3">
        <button type="button" class="btn btn-outline-secondary" id="ep-back-btn">Back to Registration Form</button>
        <button type="submit" class="btn btn-primary" id="ep-verify-btn">Verify &amp; Download E-Pass</button>
      </div>
    </form>
  `;

  document.getElementById("ep-back-btn")?.addEventListener("click", onBack);
  document.getElementById("epass-lookup-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("epass-lookup-err");
    const okBox = document.getElementById("epass-lookup-ok");
    const btn = document.getElementById("ep-verify-btn");
    errBox.classList.add("d-none");
    okBox.classList.add("d-none");

    const regId = document.getElementById("ep-reg-id").value.trim().toUpperCase();
    const mobile = document.getElementById("ep-mobile").value.replace(/\D/g, "");
    if (!regId || mobile.length < 10) {
      errBox.textContent = "Please enter a valid Registration Number and 10-digit Mobile Number.";
      errBox.classList.remove("d-none");
      return;
    }

    btn.disabled = true;
    btn.textContent = "Verifying...";
    try {
      let verifiedSub = null;
      if (CLOUD_FUNCTIONS_ENABLED) {
        const endpoint = `https://${FUNCTIONS_REGION}-${firebaseConfig.projectId}.cloudfunctions.net/retrieveEPass`;
        const resp = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ formId: form.id, registrationNumber: regId, mobileNumber: mobile }),
        });
        const payload = await resp.json();
        if (!resp.ok) throw new Error(payload.error || "Verification failed.");
        verifiedSub = payload.submission;
      } else {
        verifiedSub = findLocalEPassReceipt(form.id, regId, mobile);
        if (!verifiedSub) {
          throw new Error(
            "No matching registration found on this device. For cross-device E-Pass retrieval, please contact your Unit/Division Admin or enable Cloud Functions."
          );
        }
      }

      await downloadSingleEPassPng(ePassCfg, verifiedSub, form);
      okBox.textContent = `Verified! E-Pass PNG downloaded for ${verifiedSub.applicantName || regId}.`;
      okBox.classList.remove("d-none");
    } catch (err) {
      errBox.textContent = err.message || "Unable to verify registration.";
      errBox.classList.remove("d-none");
    } finally {
      btn.disabled = false;
      btn.textContent = "Verify & Download E-Pass";
    }
  });
}

init();
