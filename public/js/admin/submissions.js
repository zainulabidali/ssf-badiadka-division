import { listRegistrationForms, getRegistrationForm } from "../services/form-service.js";
import { getAllSectors, getAllUnits } from "../services/org-service.js";
import {
  fetchSubmissionsPage,
  performSubmissionAction,
  bulkApproveSubmissions,
  getFormAggregateSummary,
  syncFormAggregates,
} from "../services/submission-service.js";
import {
  esc,
  formatDate,
  debounce,
  showToast,
  renderLoading,
  renderError,
} from "../core/ui.js";
import { exportRegistrationsServer } from "../services/excel-service.js";

export async function renderSubmissions(container, params = {}, navigate) {
  renderLoading(container, "Loading submissions...");

  try {
    const [forms, sectors, units] = await Promise.all([
      listRegistrationForms(),
      getAllSectors(),
      getAllUnits(),
    ]);

    if (forms.length === 0) {
      container.innerHTML = `
        <h1 class="h4 fw-bold mb-3">Registration Submissions</h1>
        <div class="card p-4 text-center text-muted">
          No registration forms exist yet. Create a registration form first.
        </div>
      `;
      return;
    }

    const defaultForm = forms.find((f) => Number(f.submissionCount || 0) > 0) || forms[0];
    let selectedFormId = params.formId || defaultForm.id;
    let currentForm = await getRegistrationForm(selectedFormId);
    let filters = { search: "", sectorId: "", unitId: "", classFilterValue: "" };
    let cursorStack = [];
    let currentCursor = null;
    let pageData = { items: [], lastDoc: null, hasMore: false };
    let summary = null;
    let selectedIds = new Set();
    let queryError = "";

    const loadPageOnly = async (resetPagination = true) => {
      if (resetPagination) {
        cursorStack = [];
        currentCursor = null;
      }
      queryError = "";
      try {
        pageData = await fetchSubmissionsPage(selectedFormId, filters, currentCursor);
      } catch (err) {
        queryError = err.message || "Failed to load submissions.";
        pageData = { items: [], lastDoc: null, hasMore: false };
      }
    };

    const loadPageAndSummary = async (resetPagination = true) => {
      if (resetPagination) {
        cursorStack = [];
        currentCursor = null;
      }
      queryError = "";
      const [pageRes, aggRes] = await Promise.allSettled([
        fetchSubmissionsPage(selectedFormId, filters, currentCursor),
        getFormAggregateSummary(selectedFormId),
      ]);
      if (pageRes.status === "fulfilled") {
        pageData = pageRes.value;
      } else {
        queryError = pageRes.reason?.message || "Failed to load submissions.";
        pageData = { items: [], lastDoc: null, hasMore: false };
      }
      if (aggRes.status === "fulfilled") {
        summary = aggRes.value;
      } else if (!queryError) {
        queryError = aggRes.reason?.message || "Failed to load submission summary.";
      }

      // Guard against stale localStorage summary when live page 1 (unfiltered) has 0 docs
      const hasActiveFilters = Boolean(
        filters.search || filters.sectorId || filters.unitId || filters.classFilterValue
      );
      if (
        !queryError &&
        !hasActiveFilters &&
        !currentCursor &&
        pageData.items.length === 0 &&
        Number(summary?.total || 0) > 0
      ) {
        try {
          summary = await syncFormAggregates(selectedFormId, true);
        } catch {
          // Keep existing summary if resync fails
        }
      }
    };

    await loadPageAndSummary(true);

    const render = () => {
      const classField = (currentForm?.fields || []).find((f) =>
        /^(class|grade|category)$/i.test(String(f.label || "").trim())
      );

      const filteredUnits = filters.sectorId
        ? units.filter((u) => u.sectorId === filters.sectorId)
        : units;

      const totalCount = summary?.total ?? currentForm?.submissionCount ?? 0;

      container.innerHTML = `
        <div class="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
          <div>
            <h1 class="h4 fw-bold mb-1">Registration Submissions</h1>
            <p class="text-muted small mb-0">View, filter, verify, and export submitted records</p>
          </div>
          <div class="d-flex flex-wrap align-items-center gap-2 w-100 w-lg-auto" style="max-width: 100%;">
            <select class="form-select form-select-sm flex-grow-1 flex-lg-grow-0" id="sub-form-select" style="min-width: 140px;">
              ${forms
                .map(
                  (f) =>
                    `<option value="${esc(f.id)}" ${f.id === selectedFormId ? "selected" : ""}>${esc(f.title)}</option>`
                )
                .join("")}
            </select>
            <button class="btn btn-outline-primary btn-sm text-nowrap" id="sub-analytics-btn">Analytics</button>
            <button class="btn btn-outline-secondary btn-sm text-nowrap" id="sub-export-btn">Export Excel</button>
          </div>
        </div>

        <div class="row g-3 mb-3">
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Total Registrations</div>
              <div class="stat-card-value">${Number(totalCount)}</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Active Sectors</div>
              <div class="stat-card-value">${Object.keys(summary?.bySector || {}).length}</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Active Units</div>
              <div class="stat-card-value">${Object.keys(summary?.byUnit || {}).length}</div>
            </div>
          </div>
          <div class="col-6 col-md-3 d-flex align-items-stretch">
            <button class="btn btn-sm btn-outline-dark w-100" id="sub-sync-counts-btn">
              Sync Live Counts
            </button>
          </div>
        </div>

        <div class="card p-2 p-md-3 mb-3">
          <div class="row g-2">
            <div class="col-12 col-md-4">
              <input type="text" class="form-control form-control-sm" id="sub-search-input"
                placeholder="Search by Name or Mobile Number..." value="${esc(filters.search)}" />
            </div>
            <div class="col-6 col-md-3">
              <select class="form-select form-select-sm" id="sub-sector-filter">
                <option value="">All Sectors</option>
                ${sectors
                  .map(
                    (s) =>
                      `<option value="${esc(s.id)}" ${filters.sectorId === s.id ? "selected" : ""}>${esc(s.name)}</option>`
                  )
                  .join("")}
              </select>
            </div>
            <div class="col-6 col-md-3">
              <select class="form-select form-select-sm" id="sub-unit-filter">
                <option value="">All Units</option>
                ${filteredUnits
                  .map(
                    (u) =>
                      `<option value="${esc(u.id)}" ${filters.unitId === u.id ? "selected" : ""}>${esc(u.name)}</option>`
                  )
                  .join("")}
              </select>
            </div>
            ${
              classField && Array.isArray(classField.options) && classField.options.length > 0
                ? `
              <div class="col-12 col-md-2">
                <select class="form-select form-select-sm" id="sub-class-filter">
                  <option value="">All ${esc(classField.label)}</option>
                  ${classField.options
                    .map(
                      (opt) =>
                        `<option value="${esc(opt)}" ${filters.classFilterValue === opt ? "selected" : ""}>${esc(opt)}</option>`
                    )
                    .join("")}
                </select>
              </div>
            `
                : ""
            }
          </div>
        </div>

        <div id="sub-bulk-bar" class="classic-filter-bar mb-3 d-flex flex-wrap justify-content-between align-items-center gap-2 ${selectedIds.size === 0 ? "d-none" : ""}" style="border-color: #c4b5fd; background-color: #f5f3ff;">
          <div class="fw-semibold small text-brand">
            <span id="sub-selected-count">${selectedIds.size}</span> selected
          </div>
          <div class="d-flex gap-2">
            <button class="btn btn-sm btn-success" id="sub-bulk-approve-btn">Approve Selected</button>
            <button class="btn btn-sm btn-outline-secondary" id="sub-bulk-clear-btn">Clear Selection</button>
          </div>
        </div>

        ${
          queryError
            ? `<div class="alert alert-danger small mb-3" role="alert"><strong>Error loading submissions:</strong> ${esc(queryError)}</div>`
            : ""
        }

        <div class="card">
          <div class="table-responsive">
            <table class="table table-hover align-middle mb-0">
              <thead>
                <tr>
                  <th style="width: 36px;">
                    <input type="checkbox" class="form-check-input" id="sub-select-all" aria-label="Select all on page" />
                  </th>
                  <th class="col-sl-num" style="width: 48px;">Sl.</th>
                  <th class="d-none d-lg-table-cell">Registration ID</th>
                  <th>Participant</th>
                  <th class="d-none d-md-table-cell">Mobile Number</th>
                  <th class="d-none d-md-table-cell">Sector</th>
                  <th class="d-none d-md-table-cell">Unit</th>
                  <th class="d-none d-lg-table-cell">Submission Date</th>
                  <th class="d-none d-md-table-cell">Status</th>
                  <th class="text-end">Details</th>
                </tr>
              </thead>
              <tbody>
                ${
                  pageData.items.length === 0
                    ? `<tr><td colspan="10" class="text-center text-muted py-4">No submissions match your filters.</td></tr>`
                    : pageData.items
                        .map(
                          (item, idx) => `
                    <tr>
                      <td>
                        <input type="checkbox" class="form-check-input sub-row-check" data-id="${esc(item.id)}" ${selectedIds.has(item.id) ? "checked" : ""} aria-label="Select ${esc(item.applicantName)}" />
                      </td>
                      <td class="text-muted small fw-semibold">${cursorStack.length * 25 + idx + 1}</td>
                      <td class="font-monospace small d-none d-lg-table-cell">${esc(item.registrationNumber || item.id)}</td>
                      <td>
                        <div class="fw-semibold text-dark">${esc(item.applicantName)}</div>
                        <div class="d-md-none small text-muted mt-1" style="line-height: 1.35;">
                          <div>${esc(item.mobileNumber || "—")}${item.classFilterValue ? ` · <strong>${esc(item.classFilterValue)}</strong>` : ""}</div>
                          <div>${esc(item.sectorName || "—")} · ${esc(item.unitName || "—")}</div>
                          <div class="mt-1">
                            <span class="badge badge-status-${esc(item.status || "pending")} text-capitalize">
                              ${esc(item.status || "pending")}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td class="d-none d-md-table-cell">${esc(item.mobileNumber || "—")}</td>
                      <td class="d-none d-md-table-cell">${esc(item.sectorName || "—")}</td>
                      <td class="d-none d-md-table-cell">${esc(item.unitName || "—")}</td>
                      <td class="small text-muted d-none d-lg-table-cell">${formatDate(item.submittedAt)}</td>
                      <td class="d-none d-md-table-cell">
                        <span class="badge badge-status-${esc(item.status || "pending")} text-capitalize">
                          ${esc(item.status || "pending")}
                        </span>
                      </td>
                      <td class="text-end">
                        <button class="btn btn-sm btn-outline-primary btn-view-sub text-nowrap" data-id="${esc(item.id)}">
                          <span class="d-none d-md-inline">View Details</span>
                          <span class="d-md-none">View</span>
                        </button>
                      </td>
                    </tr>
                  `
                        )
                        .join("")
                }
              </tbody>
            </table>
          </div>
          <div class="card-footer bg-white d-flex justify-content-between align-items-center">
            <button class="btn btn-sm btn-outline-secondary" id="sub-prev-btn" ${cursorStack.length === 0 ? "disabled" : ""}>
              Previous
            </button>
            <span class="small text-muted">Page ${cursorStack.length + 1}</span>
            <button class="btn btn-sm btn-outline-secondary" id="sub-next-btn" ${!pageData.hasMore ? "disabled" : ""}>
              Next
            </button>
          </div>
        </div>

        <!-- Submission Detail Modal -->
        <div class="modal fade" id="subDetailModal" tabindex="-1">
          <div class="modal-dialog modal-lg">
            <div class="modal-content">
              <div class="modal-header">
                <h5 class="modal-title" id="sub-modal-title">Submission Details</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
              </div>
              <div class="modal-body" id="sub-modal-body"></div>
              <div class="modal-footer justify-content-between">
                <button class="btn btn-outline-danger btn-sm" id="sub-delete-btn">Delete</button>
                <div class="d-flex gap-2">
                  <button class="btn btn-outline-secondary btn-sm" id="sub-edit-save-btn">Save Edits</button>
                  <button class="btn btn-danger btn-sm" id="sub-reject-btn">Reject</button>
                  <button class="btn btn-success btn-sm" id="sub-approve-btn">Approve</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;

      bindEvents();
    };

    const bindEvents = () => {
      document.getElementById("sub-form-select")?.addEventListener("change", async (e) => {
        selectedFormId = e.target.value;
        currentForm = await getRegistrationForm(selectedFormId);
        filters = { search: "", sectorId: "", unitId: "", classFilterValue: "" };
        await loadPageAndSummary(true);
        render();
      });

      document.getElementById("sub-analytics-btn")?.addEventListener("click", () => {
        navigate("analytics", { formId: selectedFormId });
      });

      document.getElementById("sub-sync-counts-btn")?.addEventListener("click", async (e) => {
        e.target.disabled = true;
        try {
          summary = await syncFormAggregates(selectedFormId, true);
          await loadPageOnly(true);
          showToast("Live counts synced from Firestore.");
          render();
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          e.target.disabled = false;
        }
      });

      const updateBulkBar = () => {
        const bar = document.getElementById("sub-bulk-bar");
        const countEl = document.getElementById("sub-selected-count");
        if (countEl) countEl.textContent = String(selectedIds.size);
        if (bar) bar.classList.toggle("d-none", selectedIds.size === 0);
        const selectAll = document.getElementById("sub-select-all");
        const rowChecks = Array.from(document.querySelectorAll(".sub-row-check"));
        if (selectAll && rowChecks.length > 0) {
          selectAll.checked = rowChecks.every((cb) => cb.checked);
        }
      };

      document.getElementById("sub-select-all")?.addEventListener("change", (e) => {
        const checked = e.target.checked;
        document.querySelectorAll(".sub-row-check").forEach((cb) => {
          cb.checked = checked;
          if (checked) selectedIds.add(cb.dataset.id);
          else selectedIds.delete(cb.dataset.id);
        });
        updateBulkBar();
      });

      container.querySelectorAll(".sub-row-check").forEach((cb) => {
        cb.addEventListener("change", () => {
          if (cb.checked) selectedIds.add(cb.dataset.id);
          else selectedIds.delete(cb.dataset.id);
          updateBulkBar();
        });
      });

      document.getElementById("sub-bulk-clear-btn")?.addEventListener("click", () => {
        selectedIds.clear();
        document.querySelectorAll(".sub-row-check").forEach((cb) => {
          cb.checked = false;
        });
        const selectAll = document.getElementById("sub-select-all");
        if (selectAll) selectAll.checked = false;
        updateBulkBar();
      });

      document.getElementById("sub-bulk-approve-btn")?.addEventListener("click", async (e) => {
        const ids = Array.from(selectedIds);
        if (ids.length === 0) return;
        const btn = e.target;
        btn.disabled = true;
        btn.textContent = "Approving...";
        try {
          const count = await bulkApproveSubmissions(selectedFormId, ids);
          // Immediately update current page items in memory
          pageData.items.forEach((item) => {
            if (selectedIds.has(item.id)) item.status = "approved";
          });
          selectedIds.clear();
          showToast(`Approved ${count} submission(s).`);
          render();
        } catch (err) {
          showToast(err.message || "Bulk approval failed.", "error");
          btn.disabled = false;
          btn.textContent = "Approve Selected";
        }
      });

      updateBulkBar();

      document.getElementById("sub-export-btn")?.addEventListener("click", async () => {
        try {
          showToast("Preparing Excel export...");
          const rowCount = await exportRegistrationsServer({
            formId: selectedFormId,
            sectorId: filters.sectorId || undefined,
            unitId: filters.unitId || undefined,
            classFilterValue: filters.classFilterValue || undefined,
            format: "xlsx",
          });
          showToast(`Exported ${rowCount} records.`);
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      const onFilterChange = async () => {
        await loadPageOnly(true);
        render();
      };

      document.getElementById("sub-search-input")?.addEventListener(
        "input",
        debounce(async (e) => {
          filters.search = e.target.value;
          await onFilterChange();
        }, 350)
      );

      document.getElementById("sub-sector-filter")?.addEventListener("change", async (e) => {
        filters.sectorId = e.target.value;
        filters.unitId = "";
        await onFilterChange();
      });

      document.getElementById("sub-unit-filter")?.addEventListener("change", async (e) => {
        filters.unitId = e.target.value;
        await onFilterChange();
      });

      document.getElementById("sub-class-filter")?.addEventListener("change", async (e) => {
        filters.classFilterValue = e.target.value;
        await onFilterChange();
      });

      document.getElementById("sub-next-btn")?.addEventListener("click", async () => {
        if (!pageData.hasMore || !pageData.lastDoc) return;
        cursorStack.push(currentCursor);
        currentCursor = pageData.lastDoc;
        await loadPageOnly(false);
        render();
      });

      document.getElementById("sub-prev-btn")?.addEventListener("click", async () => {
        if (cursorStack.length === 0) return;
        currentCursor = cursorStack.pop();
        await loadPageOnly(false);
        render();
      });

      const modalEl = document.getElementById("subDetailModal");
      const modal = new window.bootstrap.Modal(modalEl);
      let activeSub = null;

      container.querySelectorAll(".btn-view-sub").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeSub = pageData.items.find((x) => x.id === btn.dataset.id);
          if (!activeSub) return;

          document.getElementById("sub-modal-title").textContent =
            `${activeSub.registrationNumber || activeSub.id} — ${activeSub.applicantName}`;

          const fieldsHtml = (currentForm?.fields || [])
            .filter((f) => !["section_heading", "instructions"].includes(f.type))
            .map((f) => {
              const val = activeSub.data?.[f.id];
              const displayVal = Array.isArray(val)
                ? val.join(", ")
                : typeof val === "object" && val !== null
                  ? val.url
                    ? `<a href="${esc(val.url)}" target="_blank" rel="noopener">${esc(val.name || "View File")}</a>`
                    : esc(val.name || "")
                  : `<input type="text" class="form-control form-control-sm sub-edit-field" data-fid="${esc(f.id)}" value="${esc(val ?? "")}" />`;
              return `
                <div class="col-md-6">
                  <label class="form-label small fw-semibold mb-1">${esc(f.label)}</label>
                  <div>${displayVal}</div>
                </div>
              `;
            })
            .join("");

          const historyHtml =
            Array.isArray(activeSub.editHistory) && activeSub.editHistory.length > 0
              ? `
            <hr />
            <div class="small fw-semibold mb-1">Audit / Edit History</div>
            <ul class="small text-muted mb-0">
              ${activeSub.editHistory
                .map(
                  (h) =>
                    `<li>${esc(h.editedAt)} — ${esc(h.editedBy)}: ${esc(h.changesSummary || h.action)}</li>`
                )
                .join("")}
            </ul>
          `
              : "";

          document.getElementById("sub-modal-body").innerHTML = `
            <div class="row g-2 mb-3 small">
              <div class="col-md-4"><strong>Sector:</strong> ${esc(activeSub.sectorName)}</div>
              <div class="col-md-4"><strong>Unit:</strong> ${esc(activeSub.unitName)}</div>
              <div class="col-md-4"><strong>Status:</strong> <span class="text-capitalize">${esc(activeSub.status)}</span></div>
            </div>
            <div class="row g-3">${fieldsHtml}</div>
            ${historyHtml}
          `;
          modal.show();
        });
      });

      const runAction = async (action, updates = null) => {
        if (!activeSub) return;
        try {
          await performSubmissionAction(selectedFormId, activeSub.id, action, updates);
          if (action === "delete") {
            selectedIds.delete(activeSub.id);
          }
          showToast(`Submission ${action} completed.`);
          modal.hide();
          await loadPageAndSummary(action === "delete");
          render();
        } catch (err) {
          showToast(err.message, "error");
        }
      };

      document.getElementById("sub-approve-btn")?.addEventListener("click", () => runAction("approve"));
      document.getElementById("sub-reject-btn")?.addEventListener("click", () => runAction("reject"));
      document.getElementById("sub-delete-btn")?.addEventListener("click", () => {
        if (confirm("Are you sure you want to permanently delete this submission?")) {
          runAction("delete");
        }
      });
      document.getElementById("sub-edit-save-btn")?.addEventListener("click", () => {
        const dataUpdates = {};
        document.querySelectorAll(".sub-edit-field").forEach((inp) => {
          dataUpdates[inp.dataset.fid] = inp.value;
        });
        runAction("update", { data: dataUpdates });
      });
    };

    render();
  } catch (err) {
    renderError(container, err.message || "Failed to load submissions.");
  }
}
