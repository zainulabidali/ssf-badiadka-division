import {
  getRegistrationForm,
  saveRegistrationForm,
  uploadRegistrationLogo,
  normalizeFormSections,
  slugify,
} from "../services/form-service.js";
import { getActiveSectors, getAllUnits } from "../services/org-service.js";
import { createDefaultEPassConfig, normalizeEPassConfig } from "../services/epass-service.js";
import { mountEPassEditor } from "./epass-editor.js";
import { esc, showToast, renderLoading, renderError } from "../core/ui.js";

const FIELD_TYPES = [
  { value: "short_text", label: "Short Text" },
  { value: "long_text", label: "Long Text" },
  { value: "phone", label: "Phone Number" },
  { value: "email", label: "Email" },
  { value: "number", label: "Number" },
  { value: "dropdown", label: "Dropdown" },
  { value: "radio", label: "Radio Buttons" },
  { value: "checkboxes", label: "Checkboxes" },
  { value: "date", label: "Date" },
  { value: "file", label: "File Upload" },
  { value: "instructions", label: "Instructions / Note" },
];

const FIELD_TYPE_LABELS = Object.fromEntries(FIELD_TYPES.map((t) => [t.value, t.label]));

export async function renderFormBuilder(container, params = {}, navigate, currentUser) {
  renderLoading(container, "Loading Form Builder...");

  try {
    const [sectors, allUnits, existingForm] = await Promise.all([
      getActiveSectors(),
      getAllUnits(),
      params.formId ? getRegistrationForm(params.formId) : Promise.resolve(null),
    ]);

    const activeUnits = allUnits.filter((u) => u.active !== false);

    const state = existingForm
      ? {
          id: existingForm.id,
          title: existingForm.title || "",
          organizationName:
            existingForm.settings?.organizationName || existingForm.organizationName || "",
          slug: existingForm.slug || "",
          instructions: existingForm.instructions || "",
          redirectUrl: existingForm.redirectUrl || "",
          logoUrl: existingForm.logoUrl || "",
          logoPath: existingForm.logoPath || "",
          scopeType: existingForm.scopeType || "all_sectors",
          organizationPosition: existingForm.organizationPosition === "bottom" ? "bottom" : "top",
          allowedSectorIds: existingForm.allowedSectorIds || [],
          allowedUnitIds: existingForm.allowedUnitIds || [],
          sections: normalizeFormSections(existingForm),
          status: existingForm.status || "draft",
          currentVersion: existingForm.currentVersion || 1,
          ePassConfig: normalizeEPassConfig(existingForm.settings?.ePass),
        }
      : {
          id: null,
          title: "",
          organizationName: "",
          slug: "",
          instructions: "",
          redirectUrl: "",
          logoUrl: "",
          logoPath: "",
          scopeType: "all_sectors",
          organizationPosition: "top",
          allowedSectorIds: [],
          allowedUnitIds: [],
          sections: [
            {
              id: `sec_${Date.now()}`,
              title: "Personal Information",
              description: "",
              order: 1,
              fields: [
                {
                  id: "full_name",
                  type: "short_text",
                  label: "Full Name",
                  placeholder: "Enter full name",
                  required: true,
                  visible: true,
                  order: 1,
                },
                {
                  id: "mobile_number",
                  type: "phone",
                  label: "Mobile Number",
                  placeholder: "10-digit mobile number",
                  required: true,
                  visible: true,
                  validation: { validatePhone: true },
                  order: 2,
                },
              ],
            },
          ],
          status: "draft",
          currentVersion: 1,
          ePassConfig: createDefaultEPassConfig(),
        };

    let pendingLogoFile = null;
    let pendingLogoPreviewUrl = "";

    const getAllFieldsFlat = () => state.sections.flatMap((s) => s.fields || []);

    const render = () => {
      container.innerHTML = `
        <div class="classic-page-header d-flex flex-wrap justify-content-between align-items-end gap-3">
          <div>
            <h1 class="h3 fw-bold mb-1">
              ${state.id ? "Edit Registration Form" : "Create Registration Form"}
            </h1>
            <p class="text-muted small mb-0">
              Status: <strong class="text-capitalize">${esc(state.status)}</strong> &middot;
              ${state.sections.length} Section(s)
            </p>
          </div>
          <div class="d-flex flex-wrap gap-2">
            <button class="btn btn-outline-secondary btn-sm" id="fb-back-btn">Back to Registrations</button>
            <button class="btn btn-outline-primary btn-sm" id="fb-preview-btn">Preview Form</button>
            <button class="btn btn-outline-dark btn-sm" id="fb-save-draft-btn">Save Draft</button>
            <button class="btn btn-primary btn-sm" id="fb-publish-btn">Publish Form</button>
          </div>
        </div>

        <div class="row g-4">
          <!-- Simplified Registration Details Panel -->
          <div class="col-lg-4">
            <div class="card p-3 p-md-4 mb-3">
              <h2 class="h6 fw-bold border-bottom pb-2 mb-3">Registration Details</h2>
              <div class="mb-3">
                <label class="form-label small fw-semibold required-asterisk" for="fb-title">Registration Name</label>
                <input type="text" class="form-control form-control-sm" id="fb-title" value="${esc(state.title)}" placeholder="e.g. Student Conference 2027" />
              </div>
              <div class="mb-3">
                <label class="form-label small fw-semibold" for="fb-org-name">Organization / Department Name</label>
                <input type="text" class="form-control form-control-sm" id="fb-org-name" value="${esc(state.organizationName)}" maxlength="80" placeholder="e.g. HSS, SMILE, HS, SSF" />
                <div class="form-text">Optional. Used in WhatsApp report footer (e.g. &copy; HSS BADIADKA). Defaults to SMILE if blank.</div>
              </div>
              <div class="mb-3">
                <label class="form-label small fw-semibold required-asterisk" for="fb-slug">Public URL Slug</label>
                <div class="input-group input-group-sm">
                  <span class="input-group-text">/register/</span>
                  <input type="text" class="form-control" id="fb-slug" value="${esc(state.slug)}" placeholder="student-conference-2027" />
                </div>
                <div class="form-text">Lowercase letters, numbers, and hyphens only.</div>
              </div>
              <div class="mb-3">
                <label class="form-label small fw-semibold" for="fb-instructions">Registration Instructions</label>
                <textarea class="form-control form-control-sm" id="fb-instructions" rows="2" placeholder="Optional instructions shown at the top of the public form">${esc(state.instructions)}</textarea>
              </div>
              <div class="mb-3">
                <label class="form-label small fw-semibold" for="fb-redirect-url">After Submission Redirect URL (Optional)</label>
                <input type="url" class="form-control form-control-sm" id="fb-redirect-url" value="${esc(state.redirectUrl)}" placeholder="https://chat.whatsapp.com/... or https://example.com" />
                <div class="form-text">Optional. Redirects applicants here (e.g. WhatsApp group link) after submitting.</div>
              </div>
              <div class="mb-3">
                <label class="form-label small fw-semibold">Registration Logo (Optional)</label>
                <input type="file" class="d-none" id="fb-logo-input" accept=".jpg,.jpeg,.png,.webp" />
                ${
                  pendingLogoPreviewUrl || state.logoUrl
                    ? `
                  <div class="border rounded p-2 bg-light text-center">
                    <img src="${esc(pendingLogoPreviewUrl || state.logoUrl)}" alt="Registration Logo Preview" style="max-height: 76px; max-width: 100%; object-fit: contain;" class="mb-2 d-block mx-auto rounded" />
                    <div class="d-flex justify-content-center gap-2">
                      <button type="button" class="btn btn-sm btn-outline-primary" id="fb-logo-replace-btn">Replace</button>
                      <button type="button" class="btn btn-sm btn-outline-danger" id="fb-logo-remove-btn">Remove</button>
                    </div>
                  </div>
                `
                    : `
                  <button type="button" class="btn btn-sm btn-outline-secondary w-100" id="fb-logo-upload-btn">
                    Upload Logo (JPG, PNG, WebP · Max 2 MB)
                  </button>
                `
                }
              </div>
              <div class="mb-3">
                <label class="form-label small fw-semibold required-asterisk" for="fb-scope">Registration Scope</label>
                <select class="form-select form-select-sm" id="fb-scope">
                  <option value="all_sectors" ${state.scopeType === "all_sectors" ? "selected" : ""}>All Sectors</option>
                  <option value="selected_sectors" ${state.scopeType === "selected_sectors" ? "selected" : ""}>Selected Sectors</option>
                  <option value="selected_units" ${state.scopeType === "selected_units" ? "selected" : ""}>Selected Units</option>
                </select>
              </div>

              <div class="mb-3">
                <label class="form-label small fw-semibold" for="fb-org-position">Organization Section Position</label>
                <select class="form-select form-select-sm" id="fb-org-position">
                  <option value="top" ${state.organizationPosition !== "bottom" ? "selected" : ""}>Top of Form</option>
                  <option value="bottom" ${state.organizationPosition === "bottom" ? "selected" : ""}>Bottom of Form</option>
                </select>
                <div class="form-text">Choose whether Sector &amp; Unit selection appears at the top or before Submit.</div>
              </div>

              ${
                state.scopeType === "selected_sectors"
                  ? `
                <div class="mb-1">
                  <label class="form-label small fw-semibold">Assign Sectors (${state.allowedSectorIds.length} selected)</label>
                  <div class="border rounded p-2 bg-light" style="max-height: 200px; overflow-y: auto;">
                    ${
                      sectors.length === 0
                        ? `<div class="small text-muted p-1">No active sectors found.</div>`
                        : sectors
                            .map(
                              (s) => `
                        <div class="form-check">
                          <input class="form-check-input fb-scope-sector" type="checkbox" value="${esc(s.id)}" id="sc-${esc(s.id)}" ${state.allowedSectorIds.includes(s.id) ? "checked" : ""}>
                          <label class="form-check-label small" for="sc-${esc(s.id)}">${esc(s.name)}</label>
                        </div>
                      `
                            )
                            .join("")
                    }
                  </div>
                </div>
              `
                  : ""
              }

              ${
                state.scopeType === "selected_units"
                  ? `
                <div class="mb-1">
                  <label class="form-label small fw-semibold">Assign Units (${state.allowedUnitIds.length} selected)</label>
                  <div class="border rounded p-2 bg-light" style="max-height: 220px; overflow-y: auto;">
                    ${
                      activeUnits.length === 0
                        ? `<div class="small text-muted p-1">No active units found.</div>`
                        : activeUnits
                            .map(
                              (u) => `
                        <div class="form-check">
                          <input class="form-check-input fb-scope-unit" type="checkbox" value="${esc(u.id)}" id="un-${esc(u.id)}" ${state.allowedUnitIds.includes(u.id) ? "checked" : ""}>
                          <label class="form-check-label small" for="un-${esc(u.id)}">${esc(u.name)} <span class="text-muted">(${esc(u.sectorName || "")})</span></label>
                        </div>
                      `
                            )
                            .join("")
                    }
                  </div>
                </div>
              `
                  : ""
              }
            </div>
          </div>

          <!-- Sections & Fields Builder -->
          <div class="col-lg-8">
            <div class="d-flex justify-content-between align-items-center mb-3">
              <h2 class="h5 fw-bold mb-0">Form Sections &amp; Fields</h2>
              <button class="btn btn-sm btn-primary" id="fb-add-section-btn">+ Add Section</button>
            </div>

            <div id="fb-sections-list">
              ${
                state.sections.length === 0
                  ? `<div class="card p-4 text-center text-muted">No sections yet. Click "+ Add Section" to begin.</div>`
                  : state.sections
                      .map(
                        (sec, sIdx) => `
                  <div class="builder-section-card" style="overflow: visible;">
                    <div class="builder-section-header d-flex justify-content-between align-items-center gap-2">
                      <div>
                        <div class="small text-uppercase text-brand fw-semibold">Section ${sIdx + 1}</div>
                        <div class="fw-bold fs-5">${esc(sec.title)}</div>
                        ${sec.description ? `<div class="small text-muted">${esc(sec.description)}</div>` : ""}
                      </div>
                      <div class="dropdown">
                        <button class="action-kebab-btn" type="button" data-bs-toggle="dropdown"
                          aria-expanded="false" aria-label="Section actions">
                          &#8942;
                        </button>
                        <ul class="dropdown-menu dropdown-menu-end classic-dropdown-menu">
                          <li><button class="dropdown-item sec-edit" data-sidx="${sIdx}">Rename / Edit Section</button></li>
                          <li><button class="dropdown-item sec-dup" data-sidx="${sIdx}">Duplicate Section</button></li>
                          <li><button class="dropdown-item sec-move-up" data-sidx="${sIdx}" ${sIdx === 0 ? "disabled" : ""}>Move Section Up</button></li>
                          <li><button class="dropdown-item sec-move-down" data-sidx="${sIdx}" ${sIdx === state.sections.length - 1 ? "disabled" : ""}>Move Section Down</button></li>
                          <li><hr class="dropdown-divider" /></li>
                          <li><button class="dropdown-item text-danger sec-del" data-sidx="${sIdx}">Delete Section</button></li>
                        </ul>
                      </div>
                    </div>
                    <div class="p-3">
                      ${
                        (sec.fields || []).length === 0
                          ? `<div class="text-center text-muted small py-3 border rounded mb-2 bg-light">No fields in this section yet.</div>`
                          : sec.fields
                              .map(
                                (f, fIdx) => `
                          <div class="field-builder-item d-flex justify-content-between align-items-center gap-2">
                            <div class="min-w-0">
                              <div class="fw-semibold text-truncate">
                                ${esc(f.label)}
                                ${f.required ? `<span class="text-danger">*</span>` : ""}
                                ${f.visible === false ? `<span class="badge bg-secondary ms-1">Hidden</span>` : ""}
                              </div>
                              <div class="small text-muted">
                                ${esc(FIELD_TYPE_LABELS[f.type] || f.type)}
                                ${f.conditional?.fieldId ? ` &middot; Conditional` : ""}
                              </div>
                            </div>
                            <div class="dropdown">
                              <button class="action-kebab-btn" type="button" data-bs-toggle="dropdown"
                                aria-expanded="false" aria-label="Field actions">
                                &#8942;
                              </button>
                              <ul class="dropdown-menu dropdown-menu-end classic-dropdown-menu">
                                <li><button class="dropdown-item fb-edit-field" data-sidx="${sIdx}" data-fidx="${fIdx}">Edit Field</button></li>
                                <li><button class="dropdown-item fb-dup-field" data-sidx="${sIdx}" data-fidx="${fIdx}">Duplicate Field</button></li>
                                <li><button class="dropdown-item fb-move-up" data-sidx="${sIdx}" data-fidx="${fIdx}" ${fIdx === 0 ? "disabled" : ""}>Move Up</button></li>
                                <li><button class="dropdown-item fb-move-down" data-sidx="${sIdx}" data-fidx="${fIdx}" ${fIdx === sec.fields.length - 1 ? "disabled" : ""}>Move Down</button></li>
                                <li><hr class="dropdown-divider" /></li>
                                <li><button class="dropdown-item text-danger fb-del-field" data-sidx="${sIdx}" data-fidx="${fIdx}">Remove Field</button></li>
                              </ul>
                            </div>
                          </div>
                        `
                              )
                              .join("")
                      }
                      <button class="btn btn-sm btn-outline-primary mt-1 fb-add-field-btn" data-sidx="${sIdx}">
                        + Add Field
                      </button>
                    </div>
                  </div>
                `
                      )
                      .join("")
              }
            </div>
          </div>
        </div>

        <!-- Optional E-Pass Customization Section -->
        <div id="fb-epass-editor-mount"></div>

        <!-- Section Editor Modal -->
        <div class="modal fade" id="sectionModal" tabindex="-1">
          <div class="modal-dialog">
            <form class="modal-content" id="sectionForm">
              <div class="modal-header">
                <h5 class="modal-title fw-bold" id="sectionModalTitle">Section Details</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
              </div>
              <div class="modal-body">
                <input type="hidden" id="sf-sidx" />
                <div class="mb-3">
                  <label class="form-label required-asterisk">Section Title</label>
                  <input type="text" class="form-control" id="sf-title" required maxlength="120" placeholder="e.g. Academic Details" />
                </div>
                <div class="mb-0">
                  <label class="form-label">Description (Optional)</label>
                  <textarea class="form-control" id="sf-desc" rows="2" placeholder="Optional guidance for this section"></textarea>
                </div>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn btn-outline-secondary btn-sm" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" class="btn btn-primary btn-sm">Save Section</button>
              </div>
            </form>
          </div>
        </div>

        <!-- Delete Section Confirmation Modal -->
        <div class="modal fade" id="deleteSectionModal" tabindex="-1">
          <div class="modal-dialog">
            <div class="modal-content">
              <div class="modal-header">
                <h5 class="modal-title text-danger fw-bold">Delete Section</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
              </div>
              <div class="modal-body">
                <p class="mb-2" id="del-sec-msg"></p>
                <div class="alert alert-warning small mb-0">
                  <strong>Important:</strong> All fields inside this section will also be deleted. Other sections and previously submitted records will remain unaffected.
                </div>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn btn-outline-secondary btn-sm" data-bs-dismiss="modal">Cancel</button>
                <button type="button" class="btn btn-danger btn-sm" id="confirm-del-sec-btn">Delete Section &amp; Its Fields</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Intelligent Dynamic Field Editor Modal -->
        <div class="modal fade" id="fieldModal" tabindex="-1">
          <div class="modal-dialog modal-lg">
            <form class="modal-content" id="fieldForm">
              <div class="modal-header">
                <h5 class="modal-title fw-bold" id="fieldModalTitle">Configure Field</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
              </div>
              <div class="modal-body">
                <input type="hidden" id="ff-sidx" />
                <input type="hidden" id="ff-fidx" />
                <div class="row g-3 mb-3">
                  <div class="col-md-6">
                    <label class="form-label small fw-semibold required-asterisk">Field Type</label>
                    <select class="form-select form-select-sm" id="ff-type">
                      ${FIELD_TYPES.map((t) => `<option value="${t.value}">${t.label}</option>`).join("")}
                    </select>
                  </div>
                  <div class="col-md-6">
                    <label class="form-label small fw-semibold required-asterisk" id="ff-label-title">Field Label</label>
                    <input type="text" class="form-control form-control-sm" id="ff-label" required />
                  </div>
                </div>

                <!-- Dynamic Type-Specific Settings Container -->
                <div id="ff-dynamic-settings"></div>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn btn-outline-secondary btn-sm" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" class="btn btn-primary btn-sm">Save Field</button>
              </div>
            </form>
          </div>
        </div>

        <!-- Interactive Form Preview Modal -->
        <div class="modal fade" id="previewModal" tabindex="-1">
          <div class="modal-dialog modal-lg">
            <div class="modal-content">
              <div class="modal-header">
                <h5 class="modal-title fw-bold">Public Form Preview</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
              </div>
              <div class="modal-body" id="preview-body"></div>
            </div>
          </div>
        </div>
      `;

      bindEvents();
    };

    const syncTopInputs = () => {
      state.title = document.getElementById("fb-title")?.value || "";
      state.organizationName = document.getElementById("fb-org-name")?.value || "";
      state.slug = document.getElementById("fb-slug")?.value || "";
      state.instructions = document.getElementById("fb-instructions")?.value || "";
      state.redirectUrl = document.getElementById("fb-redirect-url")?.value || "";
      state.scopeType = document.getElementById("fb-scope")?.value || "all_sectors";
      state.organizationPosition =
        document.getElementById("fb-org-position")?.value === "bottom" ? "bottom" : "top";
      if (state.scopeType === "selected_sectors") {
        state.allowedSectorIds = Array.from(
          document.querySelectorAll(".fb-scope-sector:checked")
        ).map((el) => el.value);
      }
      if (state.scopeType === "selected_units") {
        state.allowedUnitIds = Array.from(
          document.querySelectorAll(".fb-scope-unit:checked")
        ).map((el) => el.value);
      }
    };

    const bindEvents = () => {
      const sectionModal = new window.bootstrap.Modal(document.getElementById("sectionModal"));
      const deleteSectionModal = new window.bootstrap.Modal(document.getElementById("deleteSectionModal"));
      const fieldModal = new window.bootstrap.Modal(document.getElementById("fieldModal"));
      const previewModal = new window.bootstrap.Modal(document.getElementById("previewModal"));

      document.getElementById("fb-back-btn")?.addEventListener("click", () => {
        navigate("registrations");
      });

      document.getElementById("fb-title")?.addEventListener("input", (e) => {
        const slugInput = document.getElementById("fb-slug");
        if (!state.id && slugInput && !slugInput.dataset.touched) {
          slugInput.value = slugify(e.target.value);
        }
      });

      document.getElementById("fb-slug")?.addEventListener("input", (e) => {
        e.target.dataset.touched = "1";
      });

      document.getElementById("fb-redirect-url")?.addEventListener("input", (e) => {
        state.redirectUrl = e.target.value;
      });

      document.getElementById("fb-scope")?.addEventListener("change", () => {
        syncTopInputs();
        render();
      });

      document.getElementById("fb-org-position")?.addEventListener("change", (e) => {
        state.organizationPosition = e.target.value === "bottom" ? "bottom" : "top";
      });

      const logoInput = document.getElementById("fb-logo-input");
      document.getElementById("fb-logo-upload-btn")?.addEventListener("click", () => logoInput?.click());
      document.getElementById("fb-logo-replace-btn")?.addEventListener("click", () => logoInput?.click());
      document.getElementById("fb-logo-remove-btn")?.addEventListener("click", () => {
        syncTopInputs();
        if (pendingLogoPreviewUrl) URL.revokeObjectURL(pendingLogoPreviewUrl);
        pendingLogoFile = null;
        pendingLogoPreviewUrl = "";
        state.logoUrl = "";
        state.logoPath = "";
        render();
      });
      logoInput?.addEventListener("change", (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const allowed = ["image/jpeg", "image/png", "image/webp"];
        if (!allowed.includes(file.type)) {
          showToast("Please select a JPG, JPEG, PNG, or WebP image.", "error");
          logoInput.value = "";
          return;
        }
        if (file.size > 2 * 1024 * 1024) {
          showToast("Logo file size must be 2 MB or less.", "error");
          logoInput.value = "";
          return;
        }
        syncTopInputs();
        if (pendingLogoPreviewUrl) URL.revokeObjectURL(pendingLogoPreviewUrl);
        pendingLogoFile = file;
        pendingLogoPreviewUrl = URL.createObjectURL(file);
        render();
      });

      container.querySelectorAll(".fb-scope-sector, .fb-scope-unit").forEach((cb) => {
        cb.addEventListener("change", () => syncTopInputs());
      });

      // Section Management
      document.getElementById("fb-add-section-btn")?.addEventListener("click", () => {
        syncTopInputs();
        document.getElementById("sectionModalTitle").textContent = "Add New Section";
        document.getElementById("sf-sidx").value = "-1";
        document.getElementById("sf-title").value = "";
        document.getElementById("sf-desc").value = "";
        sectionModal.show();
      });

      container.querySelectorAll(".sec-edit").forEach((btn) => {
        btn.addEventListener("click", () => {
          syncTopInputs();
          const sIdx = Number(btn.dataset.sidx);
          const sec = state.sections[sIdx];
          if (!sec) return;
          document.getElementById("sectionModalTitle").textContent = "Rename / Edit Section";
          document.getElementById("sf-sidx").value = String(sIdx);
          document.getElementById("sf-title").value = sec.title || "";
          document.getElementById("sf-desc").value = sec.description || "";
          sectionModal.show();
        });
      });

      document.getElementById("sectionForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const sIdx = Number(document.getElementById("sf-sidx").value);
        const title = document.getElementById("sf-title").value.trim();
        const description = document.getElementById("sf-desc").value.trim();
        if (!title) return;

        if (sIdx >= 0 && state.sections[sIdx]) {
          state.sections[sIdx].title = title;
          state.sections[sIdx].description = description;
        } else {
          state.sections.push({
            id: `sec_${Date.now()}`,
            title,
            description,
            order: state.sections.length + 1,
            fields: [],
          });
        }
        sectionModal.hide();
        render();
      });

      container.querySelectorAll(".sec-move-up").forEach((btn) => {
        btn.addEventListener("click", () => {
          syncTopInputs();
          const i = Number(btn.dataset.sidx);
          if (i > 0) {
            [state.sections[i - 1], state.sections[i]] = [state.sections[i], state.sections[i - 1]];
            render();
          }
        });
      });

      container.querySelectorAll(".sec-move-down").forEach((btn) => {
        btn.addEventListener("click", () => {
          syncTopInputs();
          const i = Number(btn.dataset.sidx);
          if (i < state.sections.length - 1) {
            [state.sections[i + 1], state.sections[i]] = [state.sections[i], state.sections[i + 1]];
            render();
          }
        });
      });

      container.querySelectorAll(".sec-dup").forEach((btn) => {
        btn.addEventListener("click", () => {
          syncTopInputs();
          const i = Number(btn.dataset.sidx);
          const orig = state.sections[i];
          if (!orig) return;
          const clone = {
            id: `sec_${Date.now()}`,
            title: `${orig.title} (Copy)`,
            description: orig.description || "",
            order: state.sections.length + 1,
            fields: (orig.fields || []).map((f, idx) => ({
              ...f,
              id: `${f.id}_copy_${Date.now()}_${idx}`,
            })),
          };
          state.sections.splice(i + 1, 0, clone);
          render();
        });
      });

      let pendingDeleteSectionIdx = -1;
      container.querySelectorAll(".sec-del").forEach((btn) => {
        btn.addEventListener("click", () => {
          syncTopInputs();
          pendingDeleteSectionIdx = Number(btn.dataset.sidx);
          const sec = state.sections[pendingDeleteSectionIdx];
          if (!sec) return;
          const fieldCount = (sec.fields || []).length;
          document.getElementById("del-sec-msg").innerHTML =
            `Are you sure you want to delete section <strong>"${esc(sec.title)}"</strong> (${fieldCount} field${fieldCount === 1 ? "" : "s"})?`;
          deleteSectionModal.show();
        });
      });

      document.getElementById("confirm-del-sec-btn")?.addEventListener("click", async () => {
        if (pendingDeleteSectionIdx < 0 || !state.sections[pendingDeleteSectionIdx]) return;
        const removed = state.sections.splice(pendingDeleteSectionIdx, 1);
        pendingDeleteSectionIdx = -1;
        deleteSectionModal.hide();

        if (state.id && state.title && slugify(state.slug || state.title).length >= 3) {
          try {
            await saveRegistrationForm(state, state.status === "published", currentUser?.uid || "");
            showToast(`Section "${removed[0].title}" deleted and saved.`);
          } catch (err) {
            showToast(err.message || "Section removed locally; click Save to persist.", "warning");
          }
        } else {
          showToast(`Section "${removed[0].title}" deleted.`);
        }
        render();
      });

      // --- Intelligent Dynamic Field Editor ---
      let editingFieldDraft = null;

      const renderDynamicFieldSettings = () => {
        const type = document.getElementById("ff-type").value;
        const containerEl = document.getElementById("ff-dynamic-settings");
        const labelTitle = document.getElementById("ff-label-title");
        if (labelTitle) {
          labelTitle.textContent = type === "instructions" ? "Instruction Text" : "Field Label";
        }

        const f = editingFieldDraft;
        const val = f.validation || {};
        const hasPlaceholder = ["short_text", "long_text", "number", "phone", "email"].includes(type);
        const hasHelpText = !["radio", "checkboxes", "instructions"].includes(type);
        const hasOptions = ["dropdown", "radio", "checkboxes"].includes(type);
        const hasTextLength = ["short_text", "long_text"].includes(type);
        const hasNumericRange = type === "number";
        const hasDateRange = type === "date";
        const hasFileSettings = type === "file";
        const isInputField = type !== "instructions";

        const otherFields = getAllFieldsFlat().filter(
          (other) => other.id !== f.id && !["section_heading", "instructions"].includes(other.type)
        );
        const condEnabled = Boolean(f.conditional?.fieldId);

        let html = `<div class="row g-3">`;

        if (hasPlaceholder) {
          html += `
            <div class="col-md-6">
              <label class="form-label small fw-semibold">Placeholder</label>
              <input type="text" class="form-control form-control-sm" id="ff-placeholder" value="${esc(f.placeholder || "")}" />
            </div>
          `;
        }

        if (hasHelpText) {
          html += `
            <div class="col-md-${hasPlaceholder ? "6" : "12"}">
              <label class="form-label small fw-semibold">Help Text</label>
              <input type="text" class="form-control form-control-sm" id="ff-help" value="${esc(f.helpText || "")}" placeholder="Optional hint below the field" />
            </div>
          `;
        }

        if (hasTextLength) {
          html += `
            <div class="col-md-6">
              <label class="form-label small fw-semibold">Minimum Length (Optional)</label>
              <input type="number" min="0" class="form-control form-control-sm" id="ff-min-len" value="${esc(val.minLength ?? "")}" />
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold">Maximum Length (Optional)</label>
              <input type="number" min="1" class="form-control form-control-sm" id="ff-max-len" value="${esc(val.maxLength ?? "")}" />
            </div>
          `;
        }

        if (hasNumericRange) {
          html += `
            <div class="col-md-6">
              <label class="form-label small fw-semibold">Minimum Value (Optional)</label>
              <input type="number" class="form-control form-control-sm" id="ff-min-val" value="${esc(val.min ?? "")}" />
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold">Maximum Value (Optional)</label>
              <input type="number" class="form-control form-control-sm" id="ff-max-val" value="${esc(val.max ?? "")}" />
            </div>
          `;
        }

        if (type === "phone") {
          html += `
            <div class="col-12">
              <div class="form-check">
                <input class="form-check-input" type="checkbox" id="ff-val-phone" ${val.validatePhone !== false ? "checked" : ""} />
                <label class="form-check-label small" for="ff-val-phone">Enforce valid phone number validation (10–15 digits)</label>
              </div>
            </div>
          `;
        }

        if (type === "email") {
          html += `
            <div class="col-12">
              <div class="form-check">
                <input class="form-check-input" type="checkbox" id="ff-val-email" ${val.validateEmail !== false ? "checked" : ""} />
                <label class="form-check-label small" for="ff-val-email">Enforce valid email format validation</label>
              </div>
            </div>
          `;
        }

        if (hasDateRange) {
          html += `
            <div class="col-md-6">
              <label class="form-label small fw-semibold">Minimum Date (Optional)</label>
              <input type="date" class="form-control form-control-sm" id="ff-min-date" value="${esc(val.minDate || "")}" />
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold">Maximum Date (Optional)</label>
              <input type="date" class="form-control form-control-sm" id="ff-max-date" value="${esc(val.maxDate || "")}" />
            </div>
          `;
        }

        if (hasFileSettings) {
          const allowedTypes = Array.isArray(val.allowedTypes) ? val.allowedTypes : ["image", "pdf"];
          html += `
            <div class="col-md-6">
              <label class="form-label small fw-semibold">Allowed File Types</label>
              <div class="d-flex gap-3 pt-1">
                <div class="form-check">
                  <input class="form-check-input ff-file-type" type="checkbox" value="image" id="ft-img" ${allowedTypes.includes("image") ? "checked" : ""} />
                  <label class="form-check-label small" for="ft-img">Images (JPG/PNG/WEBP)</label>
                </div>
                <div class="form-check">
                  <input class="form-check-input ff-file-type" type="checkbox" value="pdf" id="ft-pdf" ${allowedTypes.includes("pdf") ? "checked" : ""} />
                  <label class="form-check-label small" for="ft-pdf">PDF</label>
                </div>
              </div>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-semibold">Maximum File Size (MB)</label>
              <input type="number" min="1" max="5" class="form-control form-control-sm" id="ff-max-size" value="${esc(val.maxSizeMb || 5)}" />
            </div>
          `;
        }

        if (hasOptions) {
          const opts = Array.isArray(f.options) && f.options.length > 0 ? f.options : ["Option 1", "Option 2"];
          f.options = [...opts];
          html += `
            <div class="col-12">
              <label class="form-label small fw-semibold required-asterisk">${esc(FIELD_TYPE_LABELS[type])} Options</label>
              <div id="ff-options-list" class="d-flex flex-column gap-2 mb-2">
                ${f.options
                  .map(
                    (opt, oIdx) => `
                  <div class="input-group input-group-sm">
                    <input type="text" class="form-control ff-opt-input" data-oidx="${oIdx}" value="${esc(opt)}" placeholder="Option ${oIdx + 1}" required />
                    ${
                      type === "dropdown"
                        ? `<button type="button" class="btn btn-outline-secondary ff-opt-up" data-oidx="${oIdx}" ${oIdx === 0 ? "disabled" : ""}>&#8593;</button>
                           <button type="button" class="btn btn-outline-secondary ff-opt-down" data-oidx="${oIdx}" ${oIdx === f.options.length - 1 ? "disabled" : ""}>&#8595;</button>`
                        : ""
                    }
                    <button type="button" class="btn btn-outline-danger ff-opt-del" data-oidx="${oIdx}" ${f.options.length <= 1 ? "disabled" : ""}>Remove</button>
                  </div>
                `
                  )
                  .join("")}
              </div>
              <button type="button" class="btn btn-sm btn-outline-primary" id="ff-opt-add">+ Add Option</button>
            </div>
          `;
        }

        // Toggles: Required & Visible
        html += `
          <div class="col-12 pt-2 border-top d-flex flex-wrap gap-4">
            ${
              isInputField
                ? `<div class="form-check">
                    <input class="form-check-input" type="checkbox" id="ff-required" ${f.required ? "checked" : ""} />
                    <label class="form-check-label small fw-semibold" for="ff-required">Required Field</label>
                  </div>`
                : ""
            }
            <div class="form-check">
              <input class="form-check-input" type="checkbox" id="ff-visible" ${f.visible !== false ? "checked" : ""} />
              <label class="form-check-label small fw-semibold" for="ff-visible">Visible to Public</label>
            </div>
            ${
              isInputField && otherFields.length > 0
                ? `<div class="form-check">
                    <input class="form-check-input" type="checkbox" id="ff-cond-enable" ${condEnabled ? "checked" : ""} />
                    <label class="form-check-label small fw-semibold" for="ff-cond-enable">Enable Conditional Visibility</label>
                  </div>`
                : ""
            }
          </div>
        `;

        if (isInputField && otherFields.length > 0) {
          html += `
            <div class="col-12 ${condEnabled ? "" : "d-none"}" id="ff-cond-panel">
              <div class="p-3 rounded border bg-light row g-2">
                <div class="col-md-6">
                  <label class="form-label small fw-semibold">Show only when field</label>
                  <select class="form-select form-select-sm" id="ff-cond-field">
                    <option value="">Select controlling field...</option>
                    ${otherFields
                      .map(
                        (other) =>
                          `<option value="${esc(other.id)}" ${f.conditional?.fieldId === other.id ? "selected" : ""}>${esc(other.label)}</option>`
                      )
                      .join("")}
                  </select>
                </div>
                <div class="col-md-6">
                  <label class="form-label small fw-semibold">Equals value</label>
                  <input type="text" class="form-control form-control-sm" id="ff-cond-val" value="${esc(f.conditional?.value || "")}" placeholder="Expected value" />
                </div>
              </div>
            </div>
          `;
        }

        html += `</div>`;
        containerEl.innerHTML = html;

        // Bind dynamic option handlers
        const syncOptionsFromDom = () => {
          editingFieldDraft.options = Array.from(document.querySelectorAll(".ff-opt-input")).map(
            (inp) => inp.value
          );
        };

        document.getElementById("ff-opt-add")?.addEventListener("click", () => {
          syncOptionsFromDom();
          editingFieldDraft.options.push(`Option ${editingFieldDraft.options.length + 1}`);
          renderDynamicFieldSettings();
        });

        containerEl.querySelectorAll(".ff-opt-del").forEach((btn) => {
          btn.addEventListener("click", () => {
            syncOptionsFromDom();
            editingFieldDraft.options.splice(Number(btn.dataset.oidx), 1);
            renderDynamicFieldSettings();
          });
        });

        containerEl.querySelectorAll(".ff-opt-up").forEach((btn) => {
          btn.addEventListener("click", () => {
            syncOptionsFromDom();
            const i = Number(btn.dataset.oidx);
            if (i > 0) {
              [editingFieldDraft.options[i - 1], editingFieldDraft.options[i]] = [
                editingFieldDraft.options[i],
                editingFieldDraft.options[i - 1],
              ];
              renderDynamicFieldSettings();
            }
          });
        });

        containerEl.querySelectorAll(".ff-opt-down").forEach((btn) => {
          btn.addEventListener("click", () => {
            syncOptionsFromDom();
            const i = Number(btn.dataset.oidx);
            if (i < editingFieldDraft.options.length - 1) {
              [editingFieldDraft.options[i + 1], editingFieldDraft.options[i]] = [
                editingFieldDraft.options[i],
                editingFieldDraft.options[i + 1],
              ];
              renderDynamicFieldSettings();
            }
          });
        });

        document.getElementById("ff-cond-enable")?.addEventListener("change", (e) => {
          const panel = document.getElementById("ff-cond-panel");
          if (panel) panel.classList.toggle("d-none", !e.target.checked);
          if (!e.target.checked) {
            editingFieldDraft.conditional = null;
          }
        });
      };

      const openFieldEditor = (sIdx, fIdx = -1) => {
        syncTopInputs();
        const sec = state.sections[sIdx];
        if (!sec) return;
        const isNew = fIdx === -1;
        editingFieldDraft = isNew
          ? {
              id: `field_${Date.now()}`,
              type: "short_text",
              label: "",
              placeholder: "",
              helpText: "",
              options: ["Option 1", "Option 2"],
              validation: {},
              required: false,
              visible: true,
              conditional: null,
            }
          : JSON.parse(JSON.stringify(sec.fields[fIdx]));

        document.getElementById("fieldModalTitle").textContent = isNew
          ? `Add Field to "${sec.title}"`
          : `Edit Field in "${sec.title}"`;
        document.getElementById("ff-sidx").value = String(sIdx);
        document.getElementById("ff-fidx").value = String(fIdx);
        document.getElementById("ff-type").value = editingFieldDraft.type;
        document.getElementById("ff-label").value = editingFieldDraft.label || "";

        renderDynamicFieldSettings();
        fieldModal.show();
      };

      document.getElementById("ff-type")?.addEventListener("change", (e) => {
        editingFieldDraft.type = e.target.value;
        editingFieldDraft.validation = {};
        renderDynamicFieldSettings();
      });

      container.querySelectorAll(".fb-add-field-btn").forEach((btn) => {
        btn.addEventListener("click", () => openFieldEditor(Number(btn.dataset.sidx), -1));
      });

      container.querySelectorAll(".fb-edit-field").forEach((btn) => {
        btn.addEventListener("click", () =>
          openFieldEditor(Number(btn.dataset.sidx), Number(btn.dataset.fidx))
        );
      });

      container.querySelectorAll(".fb-dup-field").forEach((btn) => {
        btn.addEventListener("click", () => {
          syncTopInputs();
          const sIdx = Number(btn.dataset.sidx);
          const fIdx = Number(btn.dataset.fidx);
          const orig = state.sections[sIdx]?.fields?.[fIdx];
          if (!orig) return;
          const clone = {
            ...JSON.parse(JSON.stringify(orig)),
            id: `${orig.id}_copy_${Date.now()}`,
            label: `${orig.label} (Copy)`,
          };
          state.sections[sIdx].fields.splice(fIdx + 1, 0, clone);
          render();
        });
      });

      container.querySelectorAll(".fb-del-field").forEach((btn) => {
        btn.addEventListener("click", () => {
          syncTopInputs();
          const sIdx = Number(btn.dataset.sidx);
          const fIdx = Number(btn.dataset.fidx);
          const fld = state.sections[sIdx]?.fields?.[fIdx];
          if (!fld) return;
          if (!confirm(`Remove field "${fld.label}" from this section?`)) return;
          state.sections[sIdx].fields.splice(fIdx, 1);
          render();
        });
      });

      container.querySelectorAll(".fb-move-up").forEach((btn) => {
        btn.addEventListener("click", () => {
          syncTopInputs();
          const sIdx = Number(btn.dataset.sidx);
          const fIdx = Number(btn.dataset.fidx);
          const fields = state.sections[sIdx]?.fields;
          if (fields && fIdx > 0) {
            [fields[fIdx - 1], fields[fIdx]] = [fields[fIdx], fields[fIdx - 1]];
            render();
          }
        });
      });

      container.querySelectorAll(".fb-move-down").forEach((btn) => {
        btn.addEventListener("click", () => {
          syncTopInputs();
          const sIdx = Number(btn.dataset.sidx);
          const fIdx = Number(btn.dataset.fidx);
          const fields = state.sections[sIdx]?.fields;
          if (fields && fIdx < fields.length - 1) {
            [fields[fIdx + 1], fields[fIdx]] = [fields[fIdx], fields[fIdx + 1]];
            render();
          }
        });
      });

      document.getElementById("fieldForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const sIdx = Number(document.getElementById("ff-sidx").value);
        const fIdx = Number(document.getElementById("ff-fidx").value);
        const sec = state.sections[sIdx];
        if (!sec) return;

        const type = document.getElementById("ff-type").value;
        const label = document.getElementById("ff-label").value.trim();
        const existingId =
          fIdx >= 0
            ? sec.fields[fIdx].id
            : `f_${slugify(label) || Date.now()}_${Math.floor(Math.random() * 1000)}`;

        // Save ONLY properties relevant to the selected field type
        const fieldObj = {
          id: existingId,
          type,
          label,
          visible: document.getElementById("ff-visible")?.checked ?? true,
        };

        if (type !== "instructions") {
          fieldObj.required = Boolean(document.getElementById("ff-required")?.checked);
        }

        const ph = document.getElementById("ff-placeholder")?.value?.trim();
        if (ph) fieldObj.placeholder = ph;

        const ht = document.getElementById("ff-help")?.value?.trim();
        if (ht) fieldObj.helpText = ht;

        const validation = {};
        if (["short_text", "long_text"].includes(type)) {
          const minL = document.getElementById("ff-min-len")?.value;
          const maxL = document.getElementById("ff-max-len")?.value;
          if (minL !== "" && minL !== undefined) validation.minLength = Number(minL);
          if (maxL !== "" && maxL !== undefined) validation.maxLength = Number(maxL);
        } else if (type === "number") {
          const minV = document.getElementById("ff-min-val")?.value;
          const maxV = document.getElementById("ff-max-val")?.value;
          if (minV !== "" && minV !== undefined) validation.min = Number(minV);
          if (maxV !== "" && maxV !== undefined) validation.max = Number(maxV);
        } else if (type === "phone") {
          validation.validatePhone = Boolean(document.getElementById("ff-val-phone")?.checked);
        } else if (type === "email") {
          validation.validateEmail = Boolean(document.getElementById("ff-val-email")?.checked);
        } else if (type === "date") {
          const minD = document.getElementById("ff-min-date")?.value;
          const maxD = document.getElementById("ff-max-date")?.value;
          if (minD) validation.minDate = minD;
          if (maxD) validation.maxDate = maxD;
        } else if (type === "file") {
          const allowedTypes = Array.from(document.querySelectorAll(".ff-file-type:checked")).map(
            (cb) => cb.value
          );
          if (allowedTypes.length > 0) validation.allowedTypes = allowedTypes;
          const maxSize = Number(document.getElementById("ff-max-size")?.value || 5);
          validation.maxSizeMb = Math.min(5, Math.max(1, maxSize));
        }

        if (Object.keys(validation).length > 0) {
          fieldObj.validation = validation;
        }

        if (["dropdown", "radio", "checkboxes"].includes(type)) {
          const opts = Array.from(document.querySelectorAll(".ff-opt-input"))
            .map((inp) => inp.value.trim())
            .filter(Boolean);
          if (opts.length === 0) {
            showToast("Please add at least one option.", "warning");
            return;
          }
          fieldObj.options = opts;
        }

        const condEnabled = document.getElementById("ff-cond-enable")?.checked;
        if (condEnabled) {
          const condField = document.getElementById("ff-cond-field")?.value;
          const condVal = document.getElementById("ff-cond-val")?.value?.trim() || "";
          if (condField) {
            fieldObj.conditional = { fieldId: condField, value: condVal };
          }
        }

        if (fIdx >= 0) {
          sec.fields[fIdx] = fieldObj;
        } else {
          sec.fields.push(fieldObj);
        }
        fieldModal.hide();
        render();
      });

      // Realistic Interactive Form Preview
      document.getElementById("fb-preview-btn")?.addEventListener("click", () => {
        syncTopInputs();
        const body = document.getElementById("preview-body");

        const allowedSectors =
          state.scopeType === "selected_sectors"
            ? sectors.filter((s) => state.allowedSectorIds.includes(s.id))
            : state.scopeType === "selected_units"
              ? sectors.filter((s) =>
                  activeUnits
                    .filter((u) => state.allowedUnitIds.includes(u.id))
                    .some((u) => u.sectorId === s.id)
                )
              : sectors;

        const scopedUnits =
          state.scopeType === "selected_units"
            ? activeUnits.filter((u) => state.allowedUnitIds.includes(u.id))
            : activeUnits;

        const renderPreviewField = (f) => {
          if (f.type === "instructions") {
            return `<p class="small text-muted mb-3">${esc(f.label)}</p>`;
          }
          const reqCls = f.required ? "required-asterisk" : "";
          let ctrl = "";
          if (f.type === "long_text") {
            ctrl = `<textarea class="form-control form-control-sm" rows="2" placeholder="${esc(f.placeholder || "")}"></textarea>`;
          } else if (f.type === "dropdown") {
            ctrl = `<select class="form-select form-select-sm prev-input" data-fid="${esc(f.id)}">
              <option value="">Select...</option>
              ${(f.options || []).map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}
            </select>`;
          } else if (f.type === "radio") {
            ctrl = (f.options || [])
              .map(
                (o, i) => `<div class="form-check">
                  <input class="form-check-input prev-input" type="radio" name="prev-${esc(f.id)}" data-fid="${esc(f.id)}" id="pr-${esc(f.id)}-${i}" value="${esc(o)}">
                  <label class="form-check-label small" for="pr-${esc(f.id)}-${i}">${esc(o)}</label>
                </div>`
              )
              .join("");
          } else if (f.type === "checkboxes") {
            ctrl = (f.options || [])
              .map(
                (o, i) => `<div class="form-check">
                  <input class="form-check-input prev-input" type="checkbox" data-fid="${esc(f.id)}" id="pc-${esc(f.id)}-${i}" value="${esc(o)}">
                  <label class="form-check-label small" for="pc-${esc(f.id)}-${i}">${esc(o)}</label>
                </div>`
              )
              .join("");
          } else {
            const inpType =
              f.type === "phone"
                ? "tel"
                : f.type === "email"
                  ? "email"
                  : f.type === "number"
                    ? "number"
                    : f.type === "date"
                      ? "date"
                      : f.type === "file"
                        ? "file"
                        : "text";
            ctrl = `<input type="${inpType}" class="form-control form-control-sm prev-input" data-fid="${esc(f.id)}" placeholder="${esc(f.placeholder || "")}" />`;
          }

          return `
            <div class="mb-3" id="prev-wrap-${esc(f.id)}">
              <label class="form-label small fw-semibold ${reqCls}">${esc(f.label)}</label>
              ${ctrl}
              ${f.helpText ? `<div class="form-text">${esc(f.helpText)}</div>` : ""}
            </div>
          `;
        };

        const previewLogoSrc = pendingLogoPreviewUrl || state.logoUrl || "";
        const previewOrgHtml = `
          <h6 class="fw-bold border-bottom pb-2 mb-3">Organization Selection</h6>
          <div class="row g-3 mb-3">
            <div class="col-12">
              <label class="form-label small fw-semibold required-asterisk">Select Sector</label>
              <select class="form-select" id="prev-sector">
                ${allowedSectors.length === 1 ? "" : `<option value="">Choose Sector...</option>`}
                ${allowedSectors.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}
              </select>
            </div>
            <div class="col-12">
              <label class="form-label small fw-semibold required-asterisk">Select Unit</label>
              <select class="form-select" id="prev-unit">
                <option value="">Choose Unit...</option>
              </select>
            </div>
          </div>
        `;
        const previewSectionsHtml = state.sections
          .map(
            (sec) => `
          <div class="mb-3">
            <h6 class="fw-bold border-bottom pb-2 mt-3 mb-3">${esc(sec.title)}</h6>
            ${sec.description ? `<p class="small text-muted mb-2">${esc(sec.description)}</p>` : ""}
            ${(sec.fields || []).filter((f) => f.visible !== false).map(renderPreviewField).join("")}
          </div>
        `
          )
          .join("");
        const previewBodyContent =
          state.organizationPosition === "bottom"
            ? previewSectionsHtml + previewOrgHtml
            : previewOrgHtml + previewSectionsHtml;

        body.innerHTML = `
          <div class="p-3 rounded" style="background-color: #f4f5f9;">
            <div class="card p-4 mb-3 text-center" style="border-top: 5px solid var(--primary-purple); border-radius: 1rem;">
              ${
                previewLogoSrc
                  ? `<img src="${esc(previewLogoSrc)}" alt="${esc(state.title || "Logo")}" style="max-height: 84px; max-width: 180px; object-fit: contain;" class="mx-auto mb-3 rounded" />`
                  : ""
              }
              <div>
                <span class="badge rounded-pill mb-2" style="background-color: var(--primary-purple-soft); color: var(--primary-purple); font-size: 0.72rem; letter-spacing: 0.06em;">BADIADKA DIVISION</span>
              </div>
              <h4 class="fw-bold mb-1">${esc(state.title || "Untitled Registration")}</h4>
              ${state.instructions ? `<p class="small text-muted mb-0 mt-1">${esc(state.instructions)}</p>` : ""}
            </div>

            <div class="card p-3 p-md-4" style="border-radius: 1rem;">
              ${previewBodyContent}
              <div class="d-grid mt-3">
                <button type="button" class="btn btn-primary py-2 fw-semibold">Submit Registration</button>
              </div>
            </div>
          </div>
        `;

        const prevSector = document.getElementById("prev-sector");
        const prevUnit = document.getElementById("prev-unit");
        const populatePreviewUnits = () => {
          const secId = prevSector.value;
          const unitsForSec = secId ? scopedUnits.filter((u) => u.sectorId === secId) : [];
          prevUnit.innerHTML =
            (unitsForSec.length === 1 ? "" : `<option value="">Choose Unit...</option>`) +
            unitsForSec.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("");
        };
        prevSector.addEventListener("change", populatePreviewUnits);
        populatePreviewUnits();

        const evalPreviewConditionals = () => {
          const allF = getAllFieldsFlat();
          const vals = {};
          allF.forEach((f) => {
            if (f.type === "radio") {
              vals[f.id] = body.querySelector(`input[name="prev-${f.id}"]:checked`)?.value || "";
            } else if (f.type === "checkboxes") {
              vals[f.id] = Array.from(
                body.querySelectorAll(`input[type="checkbox"][data-fid="${f.id}"]:checked`)
              ).map((c) => c.value);
            } else {
              vals[f.id] = body.querySelector(`[data-fid="${f.id}"]`)?.value || "";
            }
          });
          allF.forEach((f) => {
            if (!f.conditional?.fieldId) return;
            const w = document.getElementById(`prev-wrap-${f.id}`);
            if (!w) return;
            const tv = vals[f.conditional.fieldId];
            const match = Array.isArray(tv)
              ? tv.includes(f.conditional.value)
              : String(tv ?? "") === String(f.conditional.value ?? "");
            w.classList.toggle("d-none", !match);
          });
        };
        body.addEventListener("change", evalPreviewConditionals);
        body.addEventListener("input", evalPreviewConditionals);
        evalPreviewConditionals();

        previewModal.show();
      });

      const handleSave = async (publish, stayOnPage = false) => {
        syncTopInputs();
        const btn = document.getElementById(publish ? "fb-publish-btn" : "fb-save-draft-btn");
        if (btn) btn.disabled = true;
        try {
          if (pendingLogoFile) {
            const uploaded = await uploadRegistrationLogo(pendingLogoFile);
            state.logoUrl = uploaded.logoUrl;
            state.logoPath = uploaded.logoPath;
            if (pendingLogoPreviewUrl) URL.revokeObjectURL(pendingLogoPreviewUrl);
            pendingLogoFile = null;
            pendingLogoPreviewUrl = "";
          }
          const id = await saveRegistrationForm(state, publish, currentUser?.uid || "");
          state.id = id;
          showToast(
            stayOnPage
              ? "E-Pass template & form saved."
              : publish
                ? "Registration form published."
                : "Draft saved."
          );
          if (!stayOnPage) {
            navigate("registrations");
          }
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          if (btn) btn.disabled = false;
        }
      };

      document.getElementById("fb-save-draft-btn")?.addEventListener("click", () => handleSave(false));
      document.getElementById("fb-publish-btn")?.addEventListener("click", () => handleSave(true));

      mountEPassEditor(document.getElementById("fb-epass-editor-mount"), {
        formState: state,
        getFormFields: getAllFieldsFlat,
        onSaveTemplate: () => handleSave(state.status === "published", true),
      });
    };

    render();
  } catch (err) {
    renderError(container, err.message || "Failed to open Form Builder.");
  }
}
