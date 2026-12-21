import {
  listAllDivisions,
  listAdminUsers,
  createDivisionAdminAccount,
  updateDivisionAdminAccount,
  resetDivisionAdminPassword,
  deleteDivisionAdminAccount,
} from "../services/admin-user-service.js";
import { esc, showToast, renderLoading, renderError } from "../core/ui.js";

export async function renderDivisionAdmins(container, currentSession) {
  if (currentSession?.role !== "super_admin") {
    renderError(container, "Access denied. Only Super Admin can manage Division Admin accounts.");
    return;
  }

  renderLoading(container, "Loading Division Admin Management...");

  let divisions = [];
  let admins = [];
  let selectedDivisionFilter = "";

  const loadData = async () => {
    [divisions, admins] = await Promise.all([listAllDivisions(), listAdminUsers()]);
  };

  const divisionNameFor = (divId) => {
    const found = divisions.find((d) => d.id === divId);
    return found ? found.name || found.id : divId || "—";
  };

  const renderView = () => {
    const superAdmins = admins.filter((a) => a.role === "super_admin");
    const divisionAdmins = admins.filter((a) => a.role !== "super_admin");
    const filteredDivAdmins = selectedDivisionFilter
      ? divisionAdmins.filter((a) => a.divisionId === selectedDivisionFilter)
      : divisionAdmins;

    const divOptionsHtml = divisions
      .map((d) => `<option value="${esc(d.id)}">${esc(d.name || d.id)} (${esc(d.id)})</option>`)
      .join("");

    container.innerHTML = `
      <div class="classic-page-header d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
        <div>
          <h1 class="h3 fw-bold mb-1">Division Admin Management</h1>
          <p class="text-muted small mb-0">
            Create and manage Division Admin accounts. Each Division Admin has full access only to their assigned Division.
          </p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="da-open-create-btn">
          + Create Division Admin
        </button>
      </div>

      <!-- Summary Cards -->
      <div class="row g-3 mb-4">
        <div class="col-6 col-md-3">
          <div class="card p-3 h-100">
            <div class="small text-muted">Total Divisions</div>
            <div class="fs-4 fw-bold">${divisions.length}</div>
          </div>
        </div>
        <div class="col-6 col-md-3">
          <div class="card p-3 h-100">
            <div class="small text-muted">Division Admins</div>
            <div class="fs-4 fw-bold">${divisionAdmins.length}</div>
          </div>
        </div>
        <div class="col-6 col-md-3">
          <div class="card p-3 h-100">
            <div class="small text-muted">Active Division Admins</div>
            <div class="fs-4 fw-bold text-success">${divisionAdmins.filter((a) => a.active === true).length}</div>
          </div>
        </div>
        <div class="col-6 col-md-3">
          <div class="card p-3 h-100">
            <div class="small text-muted">Super Admins (Protected)</div>
            <div class="fs-4 fw-bold text-primary">${superAdmins.length}</div>
          </div>
        </div>
      </div>

      <!-- Division Admin List Card -->
      <div class="card p-3 p-md-4 mb-4">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <h2 class="h5 fw-bold mb-0">Division Admin Accounts</h2>
          <div class="d-flex align-items-center gap-2">
            <label class="small text-muted mb-0" for="da-filter-division">Filter Division:</label>
            <select class="form-select form-select-sm" id="da-filter-division" style="min-width: 200px;">
              <option value="">All Divisions</option>
              ${divisions
                .map(
                  (d) =>
                    `<option value="${esc(d.id)}" ${selectedDivisionFilter === d.id ? "selected" : ""}>${esc(d.name || d.id)}</option>`
                )
                .join("")}
            </select>
          </div>
        </div>

        ${
          filteredDivAdmins.length === 0
            ? `<div class="text-center text-muted py-4 border rounded bg-light">
                No Division Admin accounts found${selectedDivisionFilter ? " for the selected Division" : ""}.
                Click <strong>+ Create Division Admin</strong> to add one.
              </div>`
            : `
          <div class="table-responsive">
            <table class="table table-hover align-middle mb-0">
              <thead class="table-light">
                <tr>
                  <th>Admin Name</th>
                  <th>Email</th>
                  <th>Assigned Division</th>
                  <th>Status</th>
                  <th class="text-end">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${filteredDivAdmins
                  .map(
                    (a) => `
                  <tr>
                    <td class="fw-semibold">${esc(a.name || a.displayName || "—")}</td>
                    <td class="small font-monospace">${esc(a.email || "—")}</td>
                    <td>
                      <span class="badge bg-light text-dark border">${esc(divisionNameFor(a.divisionId))}</span>
                    </td>
                    <td>
                      ${
                        a.active === true
                          ? `<span class="badge bg-success-subtle text-success border border-success-subtle">Active</span>`
                          : `<span class="badge bg-secondary-subtle text-secondary border">Inactive</span>`
                      }
                    </td>
                    <td class="text-end">
                      <div class="d-inline-flex flex-wrap gap-1 justify-content-end">
                        <button type="button" class="btn btn-sm btn-outline-primary da-edit-btn" data-uid="${esc(a.uid)}">Edit</button>
                        <button type="button" class="btn btn-sm btn-outline-secondary da-pwd-btn" data-uid="${esc(a.uid)}">Reset Password</button>
                        <button type="button" class="btn btn-sm ${a.active === true ? "btn-outline-warning" : "btn-outline-success"} da-toggle-btn" data-uid="${esc(a.uid)}">
                          ${a.active === true ? "Deactivate" : "Activate"}
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-danger da-delete-btn" data-uid="${esc(a.uid)}">Delete</button>
                      </div>
                    </td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        `
        }
      </div>

      <!-- Protected Super Admins Card -->
      <div class="card p-3 p-md-4">
        <h2 class="h6 fw-bold mb-1">Super Admin Accounts (System Protected)</h2>
        <p class="small text-muted mb-3">
          Super Admin accounts retain full application-wide control and cannot be modified or deleted from Division Admin Management.
        </p>
        <div class="table-responsive">
          <table class="table table-sm align-middle mb-0">
            <thead class="table-light">
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${superAdmins
                .map(
                  (sa) => `
                <tr>
                  <td class="fw-semibold">${esc(sa.name || sa.displayName || "Super Admin")}</td>
                  <td class="small font-monospace">${esc(sa.email || "—")}</td>
                  <td><span class="badge bg-primary-subtle text-primary border border-primary-subtle">SUPER ADMIN</span></td>
                  <td><span class="badge bg-success-subtle text-success border border-success-subtle">${sa.active === false ? "Inactive" : "Active"}</span></td>
                </tr>
              `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Create / Edit Division Admin Modal -->
      <div class="modal fade" id="da-form-modal" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog">
          <form class="modal-content" id="da-form">
            <div class="modal-header">
              <h5 class="modal-title fw-bold" id="da-modal-title">Create Division Admin</h5>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
            </div>
            <div class="modal-body">
              <input type="hidden" id="da-uid" />
              <div class="mb-3">
                <label class="form-label small fw-semibold required-asterisk" for="da-division-id">Division</label>
                <select class="form-select form-select-sm" id="da-division-id" required>
                  ${divOptionsHtml}
                </select>
              </div>
              <div class="mb-3">
                <label class="form-label small fw-semibold required-asterisk" for="da-name">Admin Name</label>
                <input type="text" class="form-control form-control-sm" id="da-name" required maxlength="120" placeholder="e.g. Muhammad Ali" />
              </div>
              <div class="mb-3">
                <label class="form-label small fw-semibold required-asterisk" for="da-email">Email Address</label>
                <input type="email" class="form-control form-control-sm" id="da-email" required placeholder="admin@example.com" />
              </div>
              <div class="mb-3" id="da-password-group">
                <label class="form-label small fw-semibold required-asterisk" for="da-password">Initial Password</label>
                <input type="password" class="form-control form-control-sm" id="da-password" minlength="6" placeholder="Minimum 6 characters" />
                <div class="form-text">Stored securely in Firebase Authentication (never stored in Firestore).</div>
              </div>
              <div class="form-check form-switch">
                <input class="form-check-input" type="checkbox" id="da-active" checked />
                <label class="form-check-label small fw-semibold" for="da-active">Active Account</label>
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-sm btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
              <button type="submit" class="btn btn-sm btn-primary" id="da-save-btn">Create Admin</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Reset Password Modal -->
      <div class="modal fade" id="da-pwd-modal" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog modal-sm">
          <form class="modal-content" id="da-pwd-form">
            <div class="modal-header">
              <h5 class="modal-title fw-bold">Reset Password</h5>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
            </div>
            <div class="modal-body">
              <input type="hidden" id="da-pwd-uid" />
              <input type="hidden" id="da-pwd-email" />
              <div class="small text-muted mb-2" id="da-pwd-target-label"></div>
              <div class="mb-2">
                <label class="form-label small fw-semibold required-asterisk" for="da-new-password">New Password</label>
                <input type="password" class="form-control form-control-sm" id="da-new-password" required minlength="6" placeholder="Minimum 6 characters" />
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-sm btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
              <button type="submit" class="btn btn-sm btn-primary" id="da-pwd-save-btn">Update Password</button>
            </div>
          </form>
        </div>
      </div>
    `;

    bindEvents();
  };

  const bindEvents = () => {
    const formModal = new window.bootstrap.Modal(document.getElementById("da-form-modal"));
    const pwdModal = new window.bootstrap.Modal(document.getElementById("da-pwd-modal"));

    document.getElementById("da-filter-division")?.addEventListener("change", (e) => {
      selectedDivisionFilter = e.target.value;
      renderView();
    });

    document.getElementById("da-open-create-btn")?.addEventListener("click", () => {
      document.getElementById("da-modal-title").textContent = "Create Division Admin";
      document.getElementById("da-save-btn").textContent = "Create Admin";
      document.getElementById("da-uid").value = "";
      document.getElementById("da-name").value = "";
      document.getElementById("da-email").value = "";
      document.getElementById("da-password").value = "";
      document.getElementById("da-password").required = true;
      document.getElementById("da-password-group").classList.remove("d-none");
      document.getElementById("da-active").checked = true;
      if (selectedDivisionFilter) {
        document.getElementById("da-division-id").value = selectedDivisionFilter;
      }
      formModal.show();
    });

    container.querySelectorAll(".da-edit-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const adm = admins.find((a) => a.uid === btn.dataset.uid);
        if (!adm) return;
        document.getElementById("da-modal-title").textContent = "Edit Division Admin";
        document.getElementById("da-save-btn").textContent = "Save Changes";
        document.getElementById("da-uid").value = adm.uid;
        document.getElementById("da-division-id").value = adm.divisionId || divisions[0]?.id || "";
        document.getElementById("da-name").value = adm.name || adm.displayName || "";
        document.getElementById("da-email").value = adm.email || "";
        document.getElementById("da-password").required = false;
        document.getElementById("da-password-group").classList.add("d-none");
        document.getElementById("da-active").checked = adm.active === true;
        formModal.show();
      });
    });

    document.getElementById("da-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const saveBtn = document.getElementById("da-save-btn");
      const uid = document.getElementById("da-uid").value.trim();
      const divisionId = document.getElementById("da-division-id").value;
      const name = document.getElementById("da-name").value.trim();
      const email = document.getElementById("da-email").value.trim();
      const password = document.getElementById("da-password").value;
      const active = document.getElementById("da-active").checked;

      saveBtn.disabled = true;
      try {
        if (!uid) {
          await createDivisionAdminAccount({ divisionId, name, email, password, active });
          showToast("Division Admin account created.");
        } else {
          await updateDivisionAdminAccount({ uid, divisionId, name, email, active });
          showToast("Division Admin account updated.");
        }
        formModal.hide();
        await loadData();
        renderView();
      } catch (err) {
        showToast(err.message || "Operation failed.", "error");
      } finally {
        saveBtn.disabled = false;
      }
    });

    container.querySelectorAll(".da-pwd-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const adm = admins.find((a) => a.uid === btn.dataset.uid);
        if (!adm) return;
        document.getElementById("da-pwd-uid").value = adm.uid;
        document.getElementById("da-pwd-email").value = adm.email || "";
        document.getElementById("da-pwd-target-label").textContent = `${adm.name || adm.email} (${adm.email})`;
        document.getElementById("da-new-password").value = "";
        pwdModal.show();
      });
    });

    document.getElementById("da-pwd-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = document.getElementById("da-pwd-save-btn");
      const uid = document.getElementById("da-pwd-uid").value;
      const email = document.getElementById("da-pwd-email").value;
      const newPassword = document.getElementById("da-new-password").value;
      btn.disabled = true;
      try {
        const res = await resetDivisionAdminPassword({ uid, email, newPassword });
        pwdModal.hide();
        showToast(
          res?.method === "email"
            ? `Password reset email sent to ${email}.`
            : "Password updated successfully."
        );
      } catch (err) {
        showToast(err.message || "Failed to reset password.", "error");
      } finally {
        btn.disabled = false;
      }
    });

    container.querySelectorAll(".da-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const adm = admins.find((a) => a.uid === btn.dataset.uid);
        if (!adm) return;
        btn.disabled = true;
        try {
          const nextActive = !(adm.active === true);
          await updateDivisionAdminAccount({
            uid: adm.uid,
            divisionId: adm.divisionId,
            name: adm.name || adm.displayName,
            email: adm.email,
            active: nextActive,
          });
          showToast(nextActive ? "Admin activated." : "Admin deactivated.");
          await loadData();
          renderView();
        } catch (err) {
          showToast(err.message || "Failed to update status.", "error");
          btn.disabled = false;
        }
      });
    });

    container.querySelectorAll(".da-delete-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const adm = admins.find((a) => a.uid === btn.dataset.uid);
        if (!adm) return;
        if (!window.confirm(`Delete Division Admin "${adm.name || adm.email}" (${adm.email})? This cannot be undone.`)) {
          return;
        }
        btn.disabled = true;
        try {
          await deleteDivisionAdminAccount({ uid: adm.uid });
          showToast("Division Admin deleted.");
          await loadData();
          renderView();
        } catch (err) {
          showToast(err.message || "Failed to delete admin.", "error");
          btn.disabled = false;
        }
      });
    });
  };

  try {
    await loadData();
    renderView();
  } catch (err) {
    renderError(container, err.message || "Failed to load Division Admin Management.");
  }
}
