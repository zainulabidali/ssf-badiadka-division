import {
  listRegistrationForms,
  getRegistrationForm,
  getOrCreateScannerToken,
} from "../services/form-service.js";
import {
  verifyRegistrationForScanner,
  confirmParticipantCheckIn,
  getScannerStats,
} from "../services/submission-service.js";
import {
  resolveSelectedRegistrationId,
  setSelectedRegistrationId,
} from "../core/session-state.js";
import { esc, formatDate, showToast, renderLoading, renderError } from "../core/ui.js";

let html5QrLoaded = false;
async function ensureHtml5QrCode() {
  if (html5QrLoaded && window.Html5Qrcode) return window.Html5Qrcode;
  await new Promise((resolve, reject) => {
    const src = "https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js";
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing && window.Html5Qrcode) {
      html5QrLoaded = true;
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      html5QrLoaded = true;
      resolve();
    };
    script.onerror = () => reject(new Error("Failed to load QR scanner library."));
    document.head.appendChild(script);
  });
  return window.Html5Qrcode;
}

export async function renderEPassScanner(container, params = {}, navigate, currentUser = null) {
  renderLoading(container, "Loading E-Pass QR Verification...");

  const lockedMode = Boolean(params.lockedMode && params.lockedForm);

  try {
    const forms = lockedMode ? [params.lockedForm] : await listRegistrationForms();
    if (forms.length === 0) {
      container.innerHTML = `
        <h1 class="h4 fw-bold mb-3">E-Pass QR Verification</h1>
        <div class="card p-4 text-center text-muted">
          No registration forms exist yet. Create and publish a registration form first.
        </div>
      `;
      return;
    }

    let selectedFormId = lockedMode
      ? params.lockedForm.id
      : resolveSelectedRegistrationId(
          forms,
          params.formId,
          (list) =>
            list.find((f) => f.settings?.ePass?.enabled) ||
            list.find((f) => Number(f.submissionCount || 0) > 0) ||
            list[0]
        );
    let currentForm = lockedMode
      ? params.lockedForm
      : await getRegistrationForm(selectedFormId);
    let stats = await getScannerStats(selectedFormId, false);

    let html5QrInstance = null;
    let isScannerRunning = false;
    let isVerifying = false;
    let lastScanResult = null; // { found, regId, submission, error }
    let cameraError = "";

    const stopCamera = async () => {
      if (html5QrInstance && isScannerRunning) {
        try {
          await html5QrInstance.stop();
          await html5QrInstance.clear();
        } catch {
          // Ignore stop errors if already stopped
        }
      }
      isScannerRunning = false;
    };

    window.__bdkActiveRouteCleanup = stopCamera;

    const startCamera = async () => {
      cameraError = "";
      const readerEl = document.getElementById("qr-reader");
      if (!readerEl) return;

      try {
        const Html5Qrcode = await ensureHtml5QrCode();
        await stopCamera();

        html5QrInstance = new Html5Qrcode("qr-reader");
        const config = {
          fps: 10,
          qrbox: { width: 240, height: 240 },
          aspectRatio: 1.0,
        };

        await html5QrInstance.start(
          { facingMode: "environment" },
          config,
          async (decodedText) => {
            if (isVerifying) return;
            await handleVerification(decodedText, true);
          },
          () => {
            // Ignore per-frame decode misses
          }
        );
        isScannerRunning = true;
        updateScannerButtons();
      } catch (err) {
        isScannerRunning = false;
        const msg = err?.message || String(err || "");
        if (/permission|notallowed/i.test(msg)) {
          cameraError =
            "Camera permission denied. Please allow camera access in your browser settings or use Manual Registration ID Search below.";
        } else if (/notfound|no camera/i.test(msg)) {
          cameraError =
            "No camera detected on this device. Use Manual Registration ID Search below.";
        } else {
          cameraError = `Unable to start camera: ${msg}. You can use Manual Registration ID Search below.`;
        }
        renderVerificationArea();
      }
    };

    const updateScannerButtons = () => {
      const startBtn = document.getElementById("scanner-start-btn");
      const stopBtn = document.getElementById("scanner-stop-btn");
      const statusBadge = document.getElementById("scanner-cam-status");
      if (startBtn) startBtn.disabled = isScannerRunning;
      if (stopBtn) stopBtn.disabled = !isScannerRunning;
      if (statusBadge) {
        statusBadge.className = `badge ${isScannerRunning ? "bg-success" : "bg-secondary"}`;
        statusBadge.textContent = isScannerRunning ? "Camera Active" : "Camera Stopped";
      }
    };

    const refreshStatsDom = () => {
      const elTotal = document.getElementById("scan-stat-total");
      const elChecked = document.getElementById("scan-stat-checked");
      const elRemain = document.getElementById("scan-stat-remaining");
      const elToday = document.getElementById("scan-stat-today");
      if (elTotal) elTotal.textContent = String(stats.totalRegistered);
      if (elChecked) elChecked.textContent = String(stats.totalCheckedIn);
      if (elRemain) elRemain.textContent = String(stats.remaining);
      if (elToday) elToday.textContent = String(stats.todayCheckIns);
    };

    const handleVerification = async (rawCode, fromCamera = false) => {
      const cleanId = String(rawCode || "").trim().toUpperCase();
      if (!cleanId) {
        showToast("Please enter or scan a Registration ID.", "error");
        return;
      }

      isVerifying = true;
      if (fromCamera) {
        await stopCamera();
      }

      try {
        const res = await verifyRegistrationForScanner(selectedFormId, cleanId);
        if (res.status === "wrong_form") {
          lastScanResult = {
            found: false,
            regId: cleanId,
            submission: null,
            error: "Invalid E-Pass – This pass belongs to another registration.",
          };
        } else if (res.status !== "found" || !res.submission) {
          lastScanResult = {
            found: false,
            regId: cleanId,
            submission: null,
            error: "Invalid QR Code – Registration Not Found",
          };
        } else {
          lastScanResult = {
            found: true,
            regId: res.submission.registrationNumber || res.submission.id,
            submission: res.submission,
            error: "",
          };
        }
      } catch (err) {
        lastScanResult = {
          found: false,
          regId: cleanId,
          submission: null,
          error: err.message || "Verification failed.",
        };
      } finally {
        isVerifying = false;
        renderVerificationArea();
      }
    };

    const renderVerificationArea = () => {
      updateScannerButtons();
      const errBanner = document.getElementById("scanner-cam-error");
      if (errBanner) {
        if (cameraError) {
          errBanner.textContent = cameraError;
          errBanner.classList.remove("d-none");
        } else {
          errBanner.classList.add("d-none");
        }
      }

      const cardHost = document.getElementById("scanner-result-host");
      if (!cardHost) return;

      if (!lastScanResult) {
        cardHost.innerHTML = `
          <div class="card p-4 text-center text-muted h-100 d-flex flex-column justify-content-center">
            <div class="fw-semibold mb-1">Ready to Verify</div>
            <div class="small">Scan a participant's E-Pass QR Code or enter their Registration Number to verify eligibility and confirm entry.</div>
          </div>
        `;
        return;
      }

      if (!lastScanResult.found) {
        cardHost.innerHTML = `
          <div class="card border-danger p-4">
            <div class="alert alert-danger fw-bold text-center mb-3">
              ${esc(lastScanResult.error || "Invalid QR Code – Registration Not Found")}
            </div>
            <div class="small text-muted text-center mb-3">
              Scanned ID: <span class="font-monospace fw-semibold">${esc(lastScanResult.regId)}</span>
              (Form: ${esc(currentForm?.title || "")})
            </div>
            <div class="d-grid">
              <button type="button" class="btn btn-primary" id="scanner-next-btn">Scan Next Participant</button>
            </div>
          </div>
        `;
        document.getElementById("scanner-next-btn")?.addEventListener("click", handleScanNext);
        return;
      }

      const sub = lastScanResult.submission;
      const isAlreadyCheckedIn = sub.checkedIn === true;
      const isApproved = sub.status === "approved";
      const isRejected = sub.status === "rejected";

      let bannerHtml = "";
      if (isAlreadyCheckedIn) {
        bannerHtml = `
          <div class="alert alert-warning fw-bold text-center mb-3">
            Already Checked In
            <div class="small fw-normal mt-1">
              Checked in at ${esc(formatDate(sub.checkedInAt))}
              ${sub.checkedInByEmail ? `by ${esc(sub.checkedInByEmail)}` : ""}
            </div>
          </div>
        `;
      } else if (isRejected) {
        bannerHtml = `
          <div class="alert alert-danger fw-bold text-center mb-3">
            Registration Rejected — Entry Not Permitted
          </div>
        `;
      } else if (!isApproved) {
        bannerHtml = `
          <div class="alert alert-warning fw-bold text-center mb-3">
            Registration Pending Approval
            <div class="small fw-normal mt-1">
              This participant is not yet approved. Confirm only if an authorized Admin permits entry.
            </div>
          </div>
        `;
      } else {
        bannerHtml = `
          <div class="alert alert-success fw-bold text-center mb-3">
            &lt;VALIDATION STATUS: VERIFIED SUCCESSFULLY&gt;
          </div>
        `;
      }

      cardHost.innerHTML = `
        <div class="card p-3 p-md-4 ${isAlreadyCheckedIn ? "border-warning" : isRejected ? "border-danger" : "border-success"}">
          ${bannerHtml}

          <div class="d-flex justify-content-between align-items-start gap-2 mb-3 pb-2 border-bottom">
            <div>
              <div class="small text-muted text-uppercase fw-semibold">Participant</div>
              <h2 class="h4 fw-bold mb-0">${esc(sub.applicantName || "Unnamed")}</h2>
            </div>
            <span class="badge badge-status-${esc(sub.status || "pending")} text-capitalize fs-6">
              ${esc(sub.status || "pending")}
            </span>
          </div>

          <div class="row g-2 small mb-3">
            <div class="col-6">
              <div class="text-muted">Registration Number</div>
              <div class="fw-bold font-monospace">${esc(sub.registrationNumber || sub.id)}</div>
            </div>
            <div class="col-6">
              <div class="text-muted">Event / Form</div>
              <div class="fw-semibold">${esc(currentForm?.title || "")}</div>
            </div>
            <div class="col-6">
              <div class="text-muted">Sector</div>
              <div class="fw-semibold">${esc(sub.sectorName || "—")}</div>
            </div>
            <div class="col-6">
              <div class="text-muted">Unit</div>
              <div class="fw-semibold">${esc(sub.unitName || "—")}</div>
            </div>
            <div class="col-6">
              <div class="text-muted">Mobile Number</div>
              <div class="fw-semibold">${esc(sub.mobileNumber || "—")}</div>
            </div>
            <div class="col-6">
              <div class="text-muted">Entry Status</div>
              <div class="fw-bold ${isAlreadyCheckedIn ? "text-success" : "text-muted"}">
                ${isAlreadyCheckedIn ? "Checked In" : "Not Checked In"}
              </div>
            </div>
          </div>

          ${
            !isAlreadyCheckedIn && !isApproved && !isRejected
              ? `
            <div class="form-check mb-3">
              <input class="form-check-input" type="checkbox" id="scanner-override-check" />
              <label class="form-check-label small fw-semibold text-warning-emphasis" for="scanner-override-check">
                Admin Override: Allow entry for this pending registration
              </label>
            </div>
          `
              : ""
          }

          <div class="d-grid gap-2">
            ${
              !isAlreadyCheckedIn && !isRejected
                ? `<button type="button" class="btn btn-success fw-semibold" id="scanner-confirm-checkin-btn" ${!isApproved ? "disabled" : ""}>
                    Confirm Entry / Check In
                  </button>`
                : ""
            }
            <button type="button" class="btn btn-primary fw-semibold" id="scanner-next-btn">
              Scan Next Participant
            </button>
          </div>
        </div>
      `;

      document.getElementById("scanner-override-check")?.addEventListener("change", (e) => {
        const confirmBtn = document.getElementById("scanner-confirm-checkin-btn");
        if (confirmBtn) confirmBtn.disabled = !e.target.checked;
      });

      document.getElementById("scanner-confirm-checkin-btn")?.addEventListener("click", async (e) => {
        const btn = e.target;
        const allowUnapproved = Boolean(document.getElementById("scanner-override-check")?.checked);
        btn.disabled = true;
        btn.textContent = "Confirming Entry...";
        try {
          const res = await confirmParticipantCheckIn(
            selectedFormId,
            sub.id,
            currentUser,
            allowUnapproved
          );
          lastScanResult.submission = res.submission;
          if (res.alreadyCheckedIn) {
            showToast("Participant was already checked in.", "error");
          } else {
            showToast(`Entry confirmed for ${sub.applicantName}.`);
          }
          stats = await getScannerStats(selectedFormId, false);
          refreshStatsDom();
          renderVerificationArea();
        } catch (err) {
          showToast(err.message || "Check-in failed.", "error");
          btn.disabled = false;
          btn.textContent = "Confirm Entry / Check In";
        }
      });

      document.getElementById("scanner-next-btn")?.addEventListener("click", handleScanNext);
    };

    const handleScanNext = async () => {
      lastScanResult = null;
      const manualInp = document.getElementById("scanner-manual-input");
      if (manualInp) manualInp.value = "";
      renderVerificationArea();
      await startCamera();
    };

    const renderPage = () => {
      container.innerHTML = `
        <div class="classic-page-header d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <h1 class="h4 fw-bold mb-1">E-Pass QR Verification</h1>
            <p class="text-muted small mb-0">Scan participant E-Pass QR Codes or verify by Registration Number</p>
          </div>
          <div class="d-flex flex-wrap align-items-center gap-2">
            ${
              lockedMode
                ? `<span class="badge bg-primary-subtle text-primary fs-6 px-3 py-2">${esc(currentForm?.title || "Assigned Registration")}</span>`
                : `
              <select class="form-select form-select-sm" id="scanner-form-select" style="min-width: 180px;">
                ${forms
                  .map(
                    (f) =>
                      `<option value="${esc(f.id)}" ${f.id === selectedFormId ? "selected" : ""}>${esc(f.title)}</option>`
                  )
                  .join("")}
              </select>
              <button type="button" class="btn btn-sm btn-outline-primary text-nowrap d-inline-flex align-items-center gap-1" id="scanner-copy-link-btn">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                <span>Copy Verification Link</span>
              </button>
            `
            }
            <button type="button" class="btn btn-sm btn-outline-dark text-nowrap" id="scanner-sync-btn">Sync Stats</button>
          </div>
        </div>

        <!-- Live Scanner Statistics -->
        <div class="row g-3 mb-3">
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Total Registered</div>
              <div class="stat-card-value" id="scan-stat-total">${stats.totalRegistered}</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Total Checked In</div>
              <div class="stat-card-value text-success" id="scan-stat-checked">${stats.totalCheckedIn}</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Remaining</div>
              <div class="stat-card-value text-primary" id="scan-stat-remaining">${stats.remaining}</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="card stat-card h-100">
              <div class="stat-card-label">Today's Check-ins</div>
              <div class="stat-card-value" id="scan-stat-today">${stats.todayCheckIns}</div>
            </div>
          </div>
        </div>

        <div class="row g-3">
          <!-- Camera Scanner & Manual Fallback -->
          <div class="col-12 col-lg-5">
            <div class="card p-3">
              <div class="d-flex justify-content-between align-items-center mb-2">
                <span class="fw-bold small">Camera QR Scanner</span>
                <span class="badge bg-secondary" id="scanner-cam-status">Camera Stopped</span>
              </div>

              <div id="scanner-cam-error" class="alert alert-warning small d-none mb-2"></div>

              <div id="qr-reader" class="border rounded bg-dark-subtle overflow-hidden mb-3" style="min-height: 240px;"></div>

              <div class="d-flex gap-2 mb-3">
                <button type="button" class="btn btn-sm btn-primary flex-grow-1" id="scanner-start-btn">Start Scanner</button>
                <button type="button" class="btn btn-sm btn-outline-secondary flex-grow-1" id="scanner-stop-btn" disabled>Stop Scanner</button>
              </div>

              <div class="border-top pt-3">
                <label class="form-label small fw-bold mb-1" for="scanner-manual-input">Manual Registration ID Search</label>
                <form id="scanner-manual-form" class="input-group input-group-sm">
                  <input type="text" class="form-control font-monospace" id="scanner-manual-input" placeholder="e.g. BDK-2026-A1B2C3" />
                  <button type="submit" class="btn btn-outline-primary" id="scanner-manual-btn">Verify</button>
                </form>
              </div>
            </div>
          </div>

          <!-- Participant Verification Card -->
          <div class="col-12 col-lg-7" id="scanner-result-host"></div>
        </div>
      `;

      renderVerificationArea();

      document.getElementById("scanner-form-select")?.addEventListener("change", async (e) => {
        await stopCamera();
        selectedFormId = setSelectedRegistrationId(e.target.value);
        currentForm = await getRegistrationForm(selectedFormId);
        lastScanResult = null;
        stats = await getScannerStats(selectedFormId, false);
        refreshStatsDom();
        renderVerificationArea();
      });

      document.getElementById("scanner-copy-link-btn")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        const label = btn.querySelector("span");
        btn.disabled = true;
        if (label) label.textContent = "Generating...";
        try {
          const token = await getOrCreateScannerToken(selectedFormId);
          const shareUrl = `${window.location.origin}${window.location.pathname}?verify=${encodeURIComponent(token)}#verify`;
          try {
            await navigator.clipboard.writeText(shareUrl);
          } catch {
            const ta = document.createElement("textarea");
            ta.value = shareUrl;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
          }
          if (label) {
            label.textContent = "Copied!";
            setTimeout(() => {
              label.textContent = "Copy Verification Link";
            }, 2000);
          }
          showToast("Locked QR Verification link copied! Restricted to this registration only.");
        } catch (err) {
          showToast(err.message || "Failed to generate verification link.", "error");
          if (label) label.textContent = "Copy Verification Link";
        } finally {
          btn.disabled = false;
        }
      });

      document.getElementById("scanner-sync-btn")?.addEventListener("click", async (e) => {
        const btn = e.target;
        btn.disabled = true;
        try {
          stats = await getScannerStats(selectedFormId, true);
          refreshStatsDom();
          showToast("Scanner stats synced.");
        } catch (err) {
          showToast(err.message || "Sync failed.", "error");
        } finally {
          btn.disabled = false;
        }
      });

      document.getElementById("scanner-start-btn")?.addEventListener("click", startCamera);
      document.getElementById("scanner-stop-btn")?.addEventListener("click", async () => {
        await stopCamera();
        updateScannerButtons();
      });

      document.getElementById("scanner-manual-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const val = document.getElementById("scanner-manual-input")?.value || "";
        await handleVerification(val, false);
      });
    };

    renderPage();
  } catch (err) {
    renderError(container, err.message || "Failed to load QR Verification Scanner.");
  }
}
