import {
  listRegistrationForms,
  updateFormStatus,
  duplicateRegistrationForm,
  deleteRegistrationForm,
  buildPublicFormUrl,
  normalizeFormSections,
} from "../services/form-service.js";
import { getActiveSectors, getAllUnits } from "../services/org-service.js";
import { setSelectedRegistrationId } from "../core/session-state.js";
import { esc, formatDate, debounce, showToast, renderLoading, renderEmpty, renderError } from "../core/ui.js";

const SCOPE_LABELS = {
  all_sectors: "All Sectors",
  selected_sectors: "Selected Sectors",
  selected_units: "Selected Units",
};

export async function renderRegistrations(container, navigate, currentUser = null) {
  renderLoading(container, "Loading registrations...");

  try {
    const [forms, sectors, units] = await Promise.all([
      listRegistrationForms(),
      getActiveSectors(),
      getAllUnits(),
    ]);

    const activeUnits = units.filter((u) => u.active !== false);
    let activeStatusFilter = "all";
    let searchQuery = "";
    let sortBy = "newest";

    const getTimestampMs = (ts) => {
      if (!ts) return 0;
      if (ts.toMillis) return ts.toMillis();
      const d = new Date(ts);
      return Number.isNaN(d.getTime()) ? 0 : d.getTime();
    };

    const render = () => {
      const filteredForms = forms
        .filter((f) => {
          const matchesStatus =
            activeStatusFilter === "all" || (f.status || "draft") === activeStatusFilter;
          const q = searchQuery.trim().toLowerCase();
          const matchesSearch =
            !q ||
            (f.title || "").toLowerCase().includes(q) ||
            (f.slug || "").toLowerCase().includes(q) ||
            (f.id || "").toLowerCase().includes(q);
          return matchesStatus && matchesSearch;
        })
        .sort((a, b) => {
          if (sortBy === "oldest") return getTimestampMs(a.createdAt) - getTimestampMs(b.createdAt);
          if (sortBy === "name_asc") return (a.title || "").localeCompare(b.title || "");
          if (sortBy === "submissions_desc") {
            return Number(b.submissionCount || 0) - Number(a.submissionCount || 0);
          }
          return getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt);
        });

      const publishedCount = forms.filter((f) => f.status === "published").length;
      const closedCount = forms.filter((f) => f.status === "closed").length;
      const draftCount = forms.filter((f) => (f.status || "draft") === "draft").length;
      const totalSubmissions = forms.reduce((acc, f) => acc + Number(f.submissionCount || 0), 0);

      container.innerHTML = `
        <div class="classic-page-header d-flex flex-wrap justify-content-between align-items-center gap-3">
          <div>
            <h1 class="h3 fw-bold mb-1">Registration Management</h1>
            <p class="text-muted small mb-0">
              Create, publish, and manage all division registration forms from one centralized dashboard.
            </p>
          </div>
          <button class="btn btn-primary px-3" id="btn-new-registration">+ New Registration</button>
        </div>

        <!-- Summary Cards -->
        <div class="row g-3 mb-4">
          <div class="col-6 col-lg-3">
            <div class="card stat-card h-100">
              <div class="d-flex justify-content-between align-items-start mb-2">
                <div class="stat-card-label">Total Registration Forms</div>
                <span class="stat-icon-badge">F</span>
              </div>
              <div class="stat-card-value">${forms.length}</div>
              <div class="small text-muted mt-1">${draftCount} draft(s)</div>
            </div>
          </div>
          <div class="col-6 col-lg-3">
            <div class="card stat-card h-100">
              <div class="d-flex justify-content-between align-items-start mb-2">
                <div class="stat-card-label">Published Forms</div>
                <span class="stat-icon-badge stat-icon-success">&#10003;</span>
              </div>
              <div class="stat-card-value">${publishedCount}</div>
              <div class="small text-muted mt-1">Accepting responses</div>
            </div>
          </div>
          <div class="col-6 col-lg-3">
            <div class="card stat-card h-100">
              <div class="d-flex justify-content-between align-items-start mb-2">
                <div class="stat-card-label">Closed Forms</div>
                <span class="stat-icon-badge stat-icon-danger">&#215;</span>
              </div>
              <div class="stat-card-value">${closedCount}</div>
              <div class="small text-muted mt-1">Public submissions off</div>
            </div>
          </div>
          <div class="col-6 col-lg-3">
            <div class="card stat-card h-100">
              <div class="d-flex justify-content-between align-items-start mb-2">
                <div class="stat-card-label">Total Submissions</div>
                <span class="stat-icon-badge stat-icon-info">&#9776;</span>
              </div>
              <div class="stat-card-value">${totalSubmissions}</div>
              <div class="small text-muted mt-1">Across all forms</div>
            </div>
          </div>
        </div>

        <!-- Search, Filter & Sort Bar -->
        <div class="classic-filter-bar mb-3">
          <div class="row g-2 align-items-center">
            <div class="col-12 col-md-6 col-lg-5">
              <input type="search" class="form-control form-control-sm" id="reg-search-input"
                placeholder="Search forms by name, slug, or ID..." value="${esc(searchQuery)}" />
            </div>
            <div class="col-6 col-md-3 col-lg-auto ms-lg-auto">
              <select class="form-select form-select-sm w-100" id="reg-status-filter">
                <option value="all" ${activeStatusFilter === "all" ? "selected" : ""}>All Statuses</option>
                <option value="published" ${activeStatusFilter === "published" ? "selected" : ""}>Published</option>
                <option value="draft" ${activeStatusFilter === "draft" ? "selected" : ""}>Draft</option>
                <option value="closed" ${activeStatusFilter === "closed" ? "selected" : ""}>Closed</option>
              </select>
            </div>
            <div class="col-6 col-md-3 col-lg-auto">
              <select class="form-select form-select-sm w-100" id="reg-sort-select">
                <option value="newest" ${sortBy === "newest" ? "selected" : ""}>Newest First</option>
                <option value="oldest" ${sortBy === "oldest" ? "selected" : ""}>Oldest First</option>
                <option value="name_asc" ${sortBy === "name_asc" ? "selected" : ""}>Name (A–Z)</option>
                <option value="submissions_desc" ${sortBy === "submissions_desc" ? "selected" : ""}>Most Submissions</option>
              </select>
            </div>
          </div>
        </div>

        <!-- Registration Table -->
        <div class="card">
          ${
            filteredForms.length === 0
              ? `<div id="registrations-empty"></div>`
              : `
            <div class="table-responsive" style="overflow: visible;">
              <table class="table table-hover align-middle mb-0">
                <thead>
                  <tr>
                    <th class="col-sl-num" style="width: 56px;">Sl.</th>
                    <th>Registration Name</th>
                    <th class="d-none d-md-table-cell">Registration ID</th>
                    <th class="d-none d-lg-table-cell">Scope</th>
                    <th class="text-end d-none d-md-table-cell">Total Submissions</th>
                    <th class="d-none d-lg-table-cell">Created Date</th>
                    <th>Status</th>
                    <th class="text-end" style="width: 56px;">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${filteredForms
                    .map((f, idx) => {
                      const status = f.status || "draft";
                      return `
                    <tr>
                      <td class="text-muted small fw-semibold">${idx + 1}</td>
                      <td>
                        <div class="fw-semibold text-dark">
                          ${esc(f.title)}
                          ${f.settings?.ePass?.enabled ? `<span class="badge bg-primary-subtle text-primary ms-1" style="font-size: 0.7rem;">E-Pass</span>` : ""}
                        </div>
                        <div class="small text-muted font-monospace d-none d-md-block">/register/${esc(f.slug)}</div>
                        <div class="small text-muted d-md-none">${Number(f.submissionCount || 0)} submissions</div>
                      </td>
                      <td class="small font-monospace text-muted d-none d-md-table-cell">${esc(f.id)}</td>
                      <td class="small d-none d-lg-table-cell">${esc(SCOPE_LABELS[f.scopeType] || f.scopeType)}</td>
                      <td class="text-end fw-semibold d-none d-md-table-cell">${Number(f.submissionCount || 0)}</td>
                      <td class="text-muted small d-none d-lg-table-cell">${formatDate(f.createdAt)}</td>
                      <td>
                        <span class="badge badge-status-${esc(status)} text-capitalize">
                          ${esc(status)}
                        </span>
                      </td>
                      <td class="text-end">
                        <div class="dropdown">
                          <button class="action-kebab-btn" type="button" data-bs-toggle="dropdown"
                            data-bs-boundary="window" aria-expanded="false" aria-label="Actions for ${esc(f.title)}">
                            &#8942;
                          </button>
                          <ul class="dropdown-menu dropdown-menu-end classic-dropdown-menu">
                            <li>
                              <button class="dropdown-item act-view-form" data-id="${esc(f.id)}">
                                View Registration
                              </button>
                            </li>
                            <li>
                              <button class="dropdown-item act-edit-form" data-id="${esc(f.id)}">
                                Edit Registration
                              </button>
                            </li>
                            <li>
                              <button class="dropdown-item act-preview-public" data-id="${esc(f.id)}">
                                Preview Public Form
                              </button>
                            </li>
                            <li>
                              <button class="dropdown-item act-copy-link" data-id="${esc(f.id)}" data-slug="${esc(f.slug)}" data-status="${esc(status)}">
                                Copy Registration Link
                              </button>
                            </li>
                            <li>
                              <button class="dropdown-item act-view-subs" data-id="${esc(f.id)}">
                                View Submissions
                              </button>
                            </li>
                            <li><hr class="dropdown-divider" /></li>
                            ${
                              status !== "published"
                                ? `<li><button class="dropdown-item act-publish" data-id="${esc(f.id)}">Publish Registration</button></li>`
                                : ""
                            }
                            ${
                              status === "published"
                                ? `<li><button class="dropdown-item act-close" data-id="${esc(f.id)}">Close Registration</button></li>`
                                : ""
                            }
                            <li>
                              <button class="dropdown-item act-duplicate" data-id="${esc(f.id)}">
                                Duplicate Registration
                              </button>
                            </li>
                            <li><hr class="dropdown-divider" /></li>
                            <li>
                              <button class="dropdown-item text-danger act-delete" data-id="${esc(f.id)}" data-title="${esc(f.title)}" data-subs="${Number(f.submissionCount || 0)}">
                                Delete Registration
                              </button>
                            </li>
                          </ul>
                        </div>
                      </td>
                    </tr>
                  `;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>
          `
          }
        </div>

        <!-- View Form Modal -->
        <div class="modal fade" id="viewRegModal" tabindex="-1">
          <div class="modal-dialog modal-lg">
            <div class="modal-content">
              <div class="modal-header">
                <h5 class="modal-title fw-bold" id="viewRegModalTitle">Registration Details</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
              </div>
              <div class="modal-body" id="viewRegModalBody"></div>
              <div class="modal-footer">
                <button type="button" class="btn btn-outline-secondary btn-sm" data-bs-dismiss="modal">Close</button>
                <button type="button" class="btn btn-primary btn-sm" id="viewRegEditBtn">Edit Registration</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Share & Preselected Link Modal -->
        <div class="modal fade" id="shareLinkModal" tabindex="-1">
          <div class="modal-dialog">
            <div class="modal-content">
              <div class="modal-header">
                <h5 class="modal-title fw-bold">Copy Registration Link</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
              </div>
              <div class="modal-body">
                <div class="mb-3">
                  <label class="form-label small fw-semibold">Public Registration URL</label>
                  <div class="input-group">
                    <input type="text" class="form-control form-control-sm font-monospace" id="share-url-output" readonly />
                    <button class="btn btn-primary btn-sm" id="btn-copy-share-url" type="button">Copy</button>
                  </div>
                </div>
                <hr />
                <p class="small fw-semibold mb-2">Optional: Preselect Sector / Unit Context</p>
                <div class="row g-2 mb-2">
                  <div class="col-6">
                    <select class="form-select form-select-sm" id="share-sector-select">
                      <option value="">Any Sector</option>
                      ${sectors.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}
                    </select>
                  </div>
                  <div class="col-6">
                    <select class="form-select form-select-sm" id="share-unit-select">
                      <option value="">Any Unit</option>
                      ${activeUnits.map((u) => `<option value="${esc(u.id)}" data-sector="${esc(u.sectorId)}">${esc(u.name)}</option>`).join("")}
                    </select>
                  </div>
                </div>
                <div class="form-check">
                  <input class="form-check-input" type="checkbox" id="share-lock-check" checked />
                  <label class="form-check-label small" for="share-lock-check">
                    Lock preselected Sector / Unit so public users cannot change it
                  </label>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;

      if (filteredForms.length === 0) {
        renderEmpty(
          document.getElementById("registrations-empty"),
          forms.length === 0 ? "No registrations created yet" : "No matching registrations",
          forms.length === 0
            ? 'Click "+ New Registration" to create your first registration form.'
            : "Try clearing the search box or changing the status filter."
        );
      }

      bindEvents();
    };

    const bindEvents = () => {
      document.getElementById("btn-new-registration")?.addEventListener("click", () => {
        navigate("form-builder", {});
      });

      document.getElementById("reg-status-filter")?.addEventListener("change", (e) => {
        activeStatusFilter = e.target.value;
        render();
      });

      document.getElementById("reg-sort-select")?.addEventListener("change", (e) => {
        sortBy = e.target.value;
        render();
      });

      document.getElementById("reg-search-input")?.addEventListener(
        "input",
        debounce((e) => {
          searchQuery = e.target.value;
          render();
          const inp = document.getElementById("reg-search-input");
          if (inp) {
            inp.focus();
            inp.setSelectionRange(inp.value.length, inp.value.length);
          }
        }, 180)
      );

      const viewModalEl = document.getElementById("viewRegModal");
      const viewModal = new window.bootstrap.Modal(viewModalEl);
      let viewingFormId = null;

      document.getElementById("viewRegEditBtn")?.addEventListener("click", () => {
        if (viewingFormId) {
          viewModal.hide();
          navigate("form-builder", { formId: viewingFormId });
        }
      });

      // 1. View Registration
      container.querySelectorAll(".act-view-form").forEach((btn) => {
        btn.addEventListener("click", () => {
          const f = forms.find((x) => x.id === btn.dataset.id);
          if (!f) return;
          viewingFormId = f.id;
          const sections = normalizeFormSections(f);
          document.getElementById("viewRegModalTitle").textContent = f.title;
          document.getElementById("viewRegModalBody").innerHTML = `
            <div class="row g-2 small mb-3 pb-2 border-bottom">
              <div class="col-md-4"><strong>Status:</strong> <span class="text-capitalize">${esc(f.status || "draft")}</span></div>
              <div class="col-md-4"><strong>Scope:</strong> ${esc(SCOPE_LABELS[f.scopeType] || f.scopeType)}</div>
              <div class="col-md-4"><strong>Version:</strong> v${Number(f.currentVersion || 1)}</div>
              <div class="col-12"><strong>Public URL:</strong> <code>${esc(buildPublicFormUrl(f.slug))}</code></div>
            </div>
            ${f.instructions ? `<p class="small text-muted mb-3">${esc(f.instructions)}</p>` : ""}
            ${sections
              .map(
                (sec) => `
              <div class="mb-3">
                <h6 class="fw-bold border-bottom pb-1 mb-2">${esc(sec.title)}</h6>
                ${
                  sec.fields.length === 0
                    ? `<div class="small text-muted">No fields in this section.</div>`
                    : `<ul class="list-group list-group-flush">
                        ${sec.fields
                          .map(
                            (fld) => `
                          <li class="list-group-item px-0 py-1 d-flex justify-content-between small">
                            <span>${esc(fld.label)} ${fld.required ? '<span class="text-danger">*</span>' : ""}</span>
                            <span class="text-muted">${esc(fld.type)}</span>
                          </li>
                        `
                          )
                          .join("")}
                      </ul>`
                }
              </div>
            `
              )
              .join("")}
          `;
          viewModal.show();
        });
      });

      // 2. Edit Registration
      container.querySelectorAll(".act-edit-form").forEach((btn) => {
        btn.addEventListener("click", () => {
          setSelectedRegistrationId(btn.dataset.id);
          navigate("form-builder", { formId: btn.dataset.id });
        });
      });

      // 3. Preview Public Form
      container.querySelectorAll(".act-preview-public").forEach((btn) => {
        btn.addEventListener("click", () => {
          const f = forms.find((x) => x.id === btn.dataset.id);
          if (!f) return;
          if (f.status !== "published") {
            showToast("Publish this registration first to open its live public page.", "warning");
            return;
          }
          window.open(buildPublicFormUrl(f.slug), "_blank", "noopener");
        });
      });

      // 4. Copy Registration Link
      const shareModal = new window.bootstrap.Modal(document.getElementById("shareLinkModal"));
      let currentShareSlug = "";

      const updateShareUrl = () => {
        const sectorId = document.getElementById("share-sector-select").value;
        const unitId = document.getElementById("share-unit-select").value;
        const lock = document.getElementById("share-lock-check").checked;
        document.getElementById("share-url-output").value = buildPublicFormUrl(currentShareSlug, {
          sectorId,
          unitId,
          lock,
        });
      };

      document.getElementById("share-sector-select")?.addEventListener("change", (e) => {
        const secId = e.target.value;
        const unitSel = document.getElementById("share-unit-select");
        unitSel.value = "";
        Array.from(unitSel.options).forEach((opt) => {
          if (!opt.value) return;
          opt.hidden = secId ? opt.dataset.sector !== secId : false;
        });
        updateShareUrl();
      });
      document.getElementById("share-unit-select")?.addEventListener("change", updateShareUrl);
      document.getElementById("share-lock-check")?.addEventListener("change", updateShareUrl);

      document.getElementById("btn-copy-share-url")?.addEventListener("click", async () => {
        const val = document.getElementById("share-url-output").value;
        await navigator.clipboard.writeText(val);
        showToast("Public registration link copied.");
      });

      container.querySelectorAll(".act-copy-link").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (btn.dataset.status !== "published") {
            showToast("Publish this registration first before sharing its public link.", "warning");
            return;
          }
          currentShareSlug = btn.dataset.slug;
          document.getElementById("share-sector-select").value = "";
          document.getElementById("share-unit-select").value = "";
          updateShareUrl();
          shareModal.show();
        });
      });

      // 5. View Submissions
      container.querySelectorAll(".act-view-subs").forEach((btn) => {
        btn.addEventListener("click", () => {
          setSelectedRegistrationId(btn.dataset.id);
          navigate("submissions", { formId: btn.dataset.id });
        });
      });

      // 6. Publish Registration
      container.querySelectorAll(".act-publish").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await updateFormStatus(btn.dataset.id, "published");
            showToast("Registration published and now open to the public.");
            renderRegistrations(container, navigate, currentUser);
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });

      // 7. Close Registration
      container.querySelectorAll(".act-close").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (
            !confirm(
              "Close this registration? Public submissions will be disabled, while existing submissions remain visible to admins."
            )
          ) {
            return;
          }
          try {
            await updateFormStatus(btn.dataset.id, "closed");
            showToast("Registration closed.");
            renderRegistrations(container, navigate, currentUser);
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });

      // 8. Duplicate Registration
      container.querySelectorAll(".act-duplicate").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await duplicateRegistrationForm(btn.dataset.id, currentUser?.uid || "");
            showToast("Registration duplicated as a new draft.");
            renderRegistrations(container, navigate, currentUser);
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });

      // 9. Delete Registration
      container.querySelectorAll(".act-delete").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const title = btn.dataset.title || "this registration";
          const subCount = Number(btn.dataset.subs || 0);
          const msg =
            subCount > 0
              ? `Delete "${title}"? It has ${subCount} recorded submission(s). Deleting this form removes it from the registry and disables its public link. This action cannot be undone.`
              : `Are you sure you want to permanently delete "${title}"? This action cannot be undone.`;
          if (!confirm(msg)) return;
          try {
            await deleteRegistrationForm(btn.dataset.id);
            showToast("Registration deleted.");
            renderRegistrations(container, navigate, currentUser);
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
    };

    render();
  } catch (err) {
    renderError(container, err.message || "Failed to load registrations.");
  }
}
