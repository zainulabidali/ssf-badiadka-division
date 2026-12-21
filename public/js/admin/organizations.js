import {
  getAllSectors,
  getAllUnits,
  createSector,
  updateSector,
  toggleSectorStatus,
  deleteSector,
  checkSectorDependencies,
  createUnit,
  updateUnit,
  toggleUnitStatus,
  deleteUnit,
  checkUnitDependencies,
} from "../services/org-service.js";
import { esc, showToast, renderLoading, renderError } from "../core/ui.js";

export async function renderOrganizations(container, params = {}) {
  renderLoading(container, "Loading sectors and units...");

  try {
    const [sectors, units] = await Promise.all([getAllSectors(), getAllUnits()]);
    let selectedSectorFilter = params.sectorId || "";

    const render = () => {
      const unitCountBySector = new Map();
      for (const u of units) {
        unitCountBySector.set(u.sectorId, (unitCountBySector.get(u.sectorId) || 0) + 1);
      }

      const filteredUnits = selectedSectorFilter
        ? units.filter((u) => u.sectorId === selectedSectorFilter)
        : units;

      container.innerHTML = `
        <div class="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
          <div>
            <h1 class="h4 fw-bold mb-1">Organization Management</h1>
            <p class="text-muted small mb-0">BADIADKA Division — Sectors &amp; Units</p>
          </div>
          <div class="d-flex gap-2">
            <button class="btn btn-primary btn-sm" id="btn-add-sector">+ Add Sector</button>
            <button class="btn btn-outline-primary btn-sm" id="btn-add-unit">+ Add Unit</button>
          </div>
        </div>

        <ul class="nav nav-tabs mb-3" role="tablist">
          <li class="nav-item">
            <button class="nav-link ${!selectedSectorFilter ? "active" : ""}" data-bs-toggle="tab" data-bs-target="#tab-sectors" type="button">
              Sectors (${sectors.length})
            </button>
          </li>
          <li class="nav-item">
            <button class="nav-link ${selectedSectorFilter ? "active" : ""}" data-bs-toggle="tab" data-bs-target="#tab-units" type="button">
              Units (${units.length})
            </button>
          </li>
        </ul>

        <div class="tab-content">
          <div class="tab-pane fade ${!selectedSectorFilter ? "show active" : ""}" id="tab-sectors">
            <div class="card">
              <div class="table-responsive" style="overflow: visible;">
                <table class="table table-hover align-middle mb-0">
                  <thead>
                    <tr>
                      <th class="col-sl-num" style="width: 56px;">Sl.</th>
                      <th>Sector Name</th>
                      <th class="d-none d-md-table-cell">Code</th>
                      <th class="text-end">Units</th>
                      <th>Status</th>
                      <th class="text-end" style="width: 56px;">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${
                      sectors.length === 0
                        ? `<tr><td colspan="6" class="text-center text-muted py-4">No sectors yet. Click "+ Add Sector" to create one.</td></tr>`
                        : sectors
                            .map(
                              (s, idx) => `
                        <tr>
                          <td class="text-muted small fw-semibold">${idx + 1}</td>
                          <td class="fw-semibold">${esc(s.name)}</td>
                          <td class="text-muted d-none d-md-table-cell">${esc(s.code || "—")}</td>
                          <td class="text-end">${unitCountBySector.get(s.id) || 0}</td>
                          <td>
                            <span class="badge ${s.active !== false ? "badge-status-active" : "badge-status-inactive"}">
                              ${s.active !== false ? "Active" : "Inactive"}
                            </span>
                          </td>
                          <td class="text-end">
                            <div class="dropdown">
                              <button class="action-kebab-btn" type="button" data-bs-toggle="dropdown"
                                data-bs-boundary="window" aria-expanded="false" aria-label="Actions for ${esc(s.name)}">
                                &#8942;
                              </button>
                              <ul class="dropdown-menu dropdown-menu-end classic-dropdown-menu">
                                <li>
                                  <button class="dropdown-item btn-view-sector-units" data-id="${esc(s.id)}">
                                    View Units
                                  </button>
                                </li>
                                <li>
                                  <button class="dropdown-item btn-edit-sector" data-id="${esc(s.id)}">
                                    Edit Sector
                                  </button>
                                </li>
                                <li><hr class="dropdown-divider" /></li>
                                <li>
                                  <button class="dropdown-item ${s.active !== false ? "text-warning" : "text-success"} btn-toggle-sector" data-id="${esc(s.id)}" data-active="${s.active !== false}">
                                    ${s.active !== false ? "Deactivate" : "Activate"}
                                  </button>
                                </li>
                                <li>
                                  <button class="dropdown-item text-danger btn-delete-sector" data-id="${esc(s.id)}">
                                    Delete Sector
                                  </button>
                                </li>
                              </ul>
                            </div>
                          </td>
                        </tr>
                      `
                            )
                            .join("")
                    }
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div class="tab-pane fade ${selectedSectorFilter ? "show active" : ""}" id="tab-units">
            <div class="card">
              <div class="card-header bg-white py-2 d-flex flex-wrap justify-content-between align-items-center gap-2">
                <span class="small fw-semibold text-muted">Filter by Sector</span>
                <select class="form-select form-select-sm w-auto" id="unit-sector-filter">
                  <option value="">All Sectors</option>
                  ${sectors
                    .map(
                      (s) =>
                        `<option value="${esc(s.id)}" ${selectedSectorFilter === s.id ? "selected" : ""}>${esc(s.name)}</option>`
                    )
                    .join("")}
                </select>
              </div>
              <div class="table-responsive" style="overflow: visible;">
                <table class="table table-hover align-middle mb-0">
                  <thead>
                    <tr>
                      <th class="col-sl-num" style="width: 56px;">Sl.</th>
                      <th>Unit Name</th>
                      <th class="d-none d-md-table-cell">Sector</th>
                      <th>Status</th>
                      <th class="text-end" style="width: 56px;">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${
                      filteredUnits.length === 0
                        ? `<tr><td colspan="5" class="text-center text-muted py-4">No units found for this selection.</td></tr>`
                        : filteredUnits
                            .map((u, idx) => {
                              const secName =
                                sectors.find((s) => s.id === u.sectorId)?.name || u.sectorName || "—";
                              return `
                        <tr>
                          <td class="text-muted small fw-semibold">${idx + 1}</td>
                          <td>
                            <div class="fw-semibold">${esc(u.name)}</div>
                            <div class="small text-muted d-md-none">${esc(secName)}</div>
                          </td>
                          <td class="d-none d-md-table-cell">${esc(secName)}</td>
                          <td>
                            <span class="badge ${u.active !== false ? "badge-status-active" : "badge-status-inactive"}">
                              ${u.active !== false ? "Active" : "Inactive"}
                            </span>
                          </td>
                          <td class="text-end">
                            <div class="dropdown">
                              <button class="action-kebab-btn" type="button" data-bs-toggle="dropdown"
                                data-bs-boundary="window" aria-expanded="false" aria-label="Actions for ${esc(u.name)}">
                                &#8942;
                              </button>
                              <ul class="dropdown-menu dropdown-menu-end classic-dropdown-menu">
                                <li>
                                  <button class="dropdown-item btn-edit-unit" data-id="${esc(u.id)}">
                                    Edit Unit
                                  </button>
                                </li>
                                <li><hr class="dropdown-divider" /></li>
                                <li>
                                  <button class="dropdown-item ${u.active !== false ? "text-warning" : "text-success"} btn-toggle-unit" data-id="${esc(u.id)}" data-active="${u.active !== false}">
                                    ${u.active !== false ? "Deactivate" : "Activate"}
                                  </button>
                                </li>
                                <li>
                                  <button class="dropdown-item text-danger btn-delete-unit" data-id="${esc(u.id)}">
                                    Delete Unit
                                  </button>
                                </li>
                              </ul>
                            </div>
                          </td>
                        </tr>
                      `;
                            })
                            .join("")
                    }
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <!-- Sector Modal -->
        <div class="modal fade" id="sectorModal" tabindex="-1">
          <div class="modal-dialog">
            <form class="modal-content" id="sectorForm">
              <div class="modal-header">
                <h5 class="modal-title" id="sectorModalTitle">Add Sector</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
              </div>
              <div class="modal-body">
                <input type="hidden" id="sector-id-input" />
                <div class="mb-3">
                  <label class="form-label required-asterisk">Sector Name</label>
                  <input type="text" class="form-control" id="sector-name-input" required maxlength="120" />
                </div>
                <div class="mb-0">
                  <label class="form-label">Short Code (Optional)</label>
                  <input type="text" class="form-control" id="sector-code-input" maxlength="20" />
                </div>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn btn-light" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" class="btn btn-primary" id="sector-save-btn">Save Sector</button>
              </div>
            </form>
          </div>
        </div>

        <!-- Unit Modal -->
        <div class="modal fade" id="unitModal" tabindex="-1">
          <div class="modal-dialog">
            <form class="modal-content" id="unitForm">
              <div class="modal-header">
                <h5 class="modal-title" id="unitModalTitle">Add Unit</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
              </div>
              <div class="modal-body">
                <input type="hidden" id="unit-id-input" />
                <input type="hidden" id="unit-orig-sector-input" />
                <div class="mb-3">
                  <label class="form-label required-asterisk">Unit Name</label>
                  <input type="text" class="form-control" id="unit-name-input" required maxlength="120" />
                </div>
                <div class="mb-0">
                  <label class="form-label required-asterisk">Select Sector</label>
                  <select class="form-select" id="unit-sector-input" required>
                    <option value="">Choose Sector...</option>
                    ${sectors
                      .filter((s) => s.active !== false)
                      .map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`)
                      .join("")}
                  </select>
                </div>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn btn-light" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" class="btn btn-primary" id="unit-save-btn">Save Unit</button>
              </div>
            </form>
          </div>
        </div>

        <!-- Delete Confirmation Modal -->
        <div class="modal fade" id="orgDeleteModal" tabindex="-1" aria-hidden="true">
          <div class="modal-dialog">
            <div class="modal-content">
              <div class="modal-header">
                <h5 class="modal-title fw-bold text-danger" id="org-delete-title">Confirm Delete</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
              </div>
              <div class="modal-body">
                <p class="mb-2" id="org-delete-message"></p>
                <div id="org-delete-warning" class="alert alert-warning small d-none mb-2"></div>
                <p class="small text-muted mb-0">
                  Historical registration submissions will remain preserved with their recorded Sector/Unit names.
                </p>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn btn-light" data-bs-dismiss="modal">Cancel</button>
                <button type="button" class="btn btn-danger" id="org-delete-confirm-btn">Confirm Delete</button>
              </div>
            </div>
          </div>
        </div>
      `;

      bindEvents();
    };

    const bindEvents = () => {
      const sectorModalEl = document.getElementById("sectorModal");
      const unitModalEl = document.getElementById("unitModal");
      const deleteModalEl = document.getElementById("orgDeleteModal");
      const sectorModal = new window.bootstrap.Modal(sectorModalEl);
      const unitModal = new window.bootstrap.Modal(unitModalEl);
      const deleteModal = new window.bootstrap.Modal(deleteModalEl);
      let pendingDelete = null;

      document.getElementById("btn-add-sector")?.addEventListener("click", () => {
        document.getElementById("sectorModalTitle").textContent = "Add Sector";
        document.getElementById("sector-id-input").value = "";
        document.getElementById("sector-name-input").value = "";
        document.getElementById("sector-code-input").value = "";
        sectorModal.show();
      });

      document.getElementById("btn-add-unit")?.addEventListener("click", () => {
        document.getElementById("unitModalTitle").textContent = "Add Unit";
        document.getElementById("unit-id-input").value = "";
        document.getElementById("unit-orig-sector-input").value = "";
        document.getElementById("unit-name-input").value = "";
        document.getElementById("unit-sector-input").value = selectedSectorFilter || "";
        unitModal.show();
      });

      document.getElementById("unit-sector-filter")?.addEventListener("change", (e) => {
        selectedSectorFilter = e.target.value;
        render();
      });

      container.querySelectorAll(".btn-view-sector-units").forEach((btn) => {
        btn.addEventListener("click", () => {
          selectedSectorFilter = btn.dataset.id;
          render();
        });
      });

      container.querySelectorAll(".btn-edit-sector").forEach((btn) => {
        btn.addEventListener("click", () => {
          const s = sectors.find((x) => x.id === btn.dataset.id);
          if (!s) return;
          document.getElementById("sectorModalTitle").textContent = "Edit Sector";
          document.getElementById("sector-id-input").value = s.id;
          document.getElementById("sector-name-input").value = s.name;
          document.getElementById("sector-code-input").value = s.code || "";
          sectorModal.show();
        });
      });

      container.querySelectorAll(".btn-toggle-sector").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const currentlyActive = btn.dataset.active === "true";
          const actionLabel = currentlyActive ? "deactivate" : "activate";
          if (
            !confirm(
              `Are you sure you want to ${actionLabel} this Sector? Historical registration records will be preserved.`
            )
          ) {
            return;
          }
          try {
            await toggleSectorStatus(btn.dataset.id, !currentlyActive);
            showToast(`Sector ${actionLabel}d.`);
            renderOrganizations(container, { sectorId: selectedSectorFilter });
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });

      container.querySelectorAll(".btn-edit-unit").forEach((btn) => {
        btn.addEventListener("click", () => {
          const u = units.find((x) => x.id === btn.dataset.id);
          if (!u) return;
          document.getElementById("unitModalTitle").textContent = "Edit Unit";
          document.getElementById("unit-id-input").value = u.id;
          document.getElementById("unit-orig-sector-input").value = u.sectorId;
          document.getElementById("unit-name-input").value = u.name;
          document.getElementById("unit-sector-input").value = u.sectorId;
          unitModal.show();
        });
      });

      container.querySelectorAll(".btn-toggle-unit").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const currentlyActive = btn.dataset.active === "true";
          const actionLabel = currentlyActive ? "deactivate" : "activate";
          if (
            !confirm(
              `Are you sure you want to ${actionLabel} this Unit? Historical registration records will be preserved.`
            )
          ) {
            return;
          }
          try {
            await toggleUnitStatus(btn.dataset.id, !currentlyActive);
            showToast(`Unit ${actionLabel}d.`);
            renderOrganizations(container, { sectorId: selectedSectorFilter });
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });

      const openDeleteConfirmation = async (type, id, label) => {
        pendingDelete = { type, id };
        const titleEl = document.getElementById("org-delete-title");
        const msgEl = document.getElementById("org-delete-message");
        const warnEl = document.getElementById("org-delete-warning");
        const confirmBtn = document.getElementById("org-delete-confirm-btn");

        titleEl.textContent = type === "sector" ? `Delete Sector: ${label}` : `Delete Unit: ${label}`;
        msgEl.textContent =
          type === "sector"
            ? "Are you sure you want to delete this Sector? This action may affect existing registration data."
            : "Are you sure you want to delete this Unit? This action may affect existing registration data.";
        warnEl.className = "alert alert-info small mb-2";
        warnEl.textContent = "Checking linked registration forms and submissions...";
        confirmBtn.disabled = true;
        deleteModal.show();

        try {
          const deps =
            type === "sector"
              ? await checkSectorDependencies(id)
              : await checkUnitDependencies(id);

          const warnings = [];
          if (type === "sector" && deps.unitCount > 0) {
            warnings.push(`${deps.unitCount} unit(s) belong to this Sector`);
          }
          if (deps.formCount > 0) {
            warnings.push(
              `referenced by ${deps.formCount} registration form(s) (${deps.linkedFormTitles.join(", ")})`
            );
          }
          if (deps.submissionCount > 0) {
            warnings.push(`${deps.submissionCount}${deps.submissionCount >= 100 ? "+" : ""} existing submission(s)`);
          }

          if (warnings.length > 0) {
            warnEl.className = "alert alert-warning small mb-2";
            warnEl.innerHTML = `<strong>Warning — Linked Data Found:</strong> This ${type} has ${warnings.join("; ")}. Consider deactivating instead of deleting if it is still needed.`;
          } else {
            warnEl.className = "alert alert-success small mb-2";
            warnEl.textContent = `No linked registration forms or submissions were found for this ${type}.`;
          }
        } catch {
          warnEl.className = "alert alert-warning small mb-2";
          warnEl.textContent = "Could not verify linked registration records. Proceed with caution.";
        } finally {
          confirmBtn.disabled = false;
        }
      };

      container.querySelectorAll(".btn-delete-sector").forEach((btn) => {
        btn.addEventListener("click", () => {
          const s = sectors.find((x) => x.id === btn.dataset.id);
          if (s) openDeleteConfirmation("sector", s.id, s.name);
        });
      });

      container.querySelectorAll(".btn-delete-unit").forEach((btn) => {
        btn.addEventListener("click", () => {
          const u = units.find((x) => x.id === btn.dataset.id);
          if (u) openDeleteConfirmation("unit", u.id, u.name);
        });
      });

      document.getElementById("org-delete-confirm-btn")?.addEventListener("click", async () => {
        if (!pendingDelete) return;
        const confirmBtn = document.getElementById("org-delete-confirm-btn");
        confirmBtn.disabled = true;
        confirmBtn.textContent = "Deleting...";
        try {
          if (pendingDelete.type === "sector") {
            await deleteSector(pendingDelete.id);
            if (selectedSectorFilter === pendingDelete.id) selectedSectorFilter = "";
            showToast("Sector deleted.");
          } else {
            await deleteUnit(pendingDelete.id);
            showToast("Unit deleted.");
          }
          deleteModal.hide();
          pendingDelete = null;
          renderOrganizations(container, { sectorId: selectedSectorFilter });
        } catch (err) {
          showToast(err.message || "Failed to delete.", "error");
        } finally {
          confirmBtn.disabled = false;
          confirmBtn.textContent = "Confirm Delete";
        }
      });

      document.getElementById("sectorForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const id = document.getElementById("sector-id-input").value;
        const name = document.getElementById("sector-name-input").value;
        const code = document.getElementById("sector-code-input").value;
        const btn = document.getElementById("sector-save-btn");
        btn.disabled = true;
        try {
          if (id) {
            await updateSector(id, { name, code });
            showToast("Sector updated.");
          } else {
            await createSector({ name, code });
            showToast("Sector added.");
          }
          sectorModal.hide();
          renderOrganizations(container, { sectorId: selectedSectorFilter });
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          btn.disabled = false;
        }
      });

      document.getElementById("unitForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const id = document.getElementById("unit-id-input").value;
        const origSector = document.getElementById("unit-orig-sector-input").value;
        const name = document.getElementById("unit-name-input").value;
        const sectorId = document.getElementById("unit-sector-input").value;

        if (id && origSector && origSector !== sectorId) {
          if (!confirm("Are you sure you want to move this Unit to a different Sector?")) {
            return;
          }
        }

        const btn = document.getElementById("unit-save-btn");
        btn.disabled = true;
        try {
          if (id) {
            await updateUnit(id, { name, sectorId });
            showToast("Unit updated.");
          } else {
            await createUnit({ name, sectorId });
            showToast("Unit added.");
          }
          unitModal.hide();
          renderOrganizations(container, { sectorId: selectedSectorFilter });
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          btn.disabled = false;
        }
      });
    };

    render();
  } catch (err) {
    renderError(container, err.message || "Failed to load organization data.");
  }
}
