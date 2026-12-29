import { loginAdmin, logoutAdmin, watchAdminAuth, formatAuthError } from "./auth.js";
import { getFormByScannerToken } from "../services/form-service.js";
import { showToast, renderError } from "./ui.js";

const authLoadingScreen = document.getElementById("auth-loading-screen");
const loginScreen = document.getElementById("login-screen");
const adminShell = document.getElementById("admin-shell");
const viewContainer = document.getElementById("admin-view-container");
const userEmailEl = document.getElementById("admin-user-email");

// Mobile drawer & bottom sheet elements
const sidebarEl = document.getElementById("admin-sidebar");
const drawerBackdrop = document.getElementById("mobile-drawer-backdrop");
const mobileMenuBtn = document.getElementById("mobile-menu-btn");
const mobileMoreBtn = document.getElementById("mobile-more-btn");
const mobileMoreSheet = document.getElementById("mobile-more-sheet");
const mobileMoreBackdrop = document.getElementById("mobile-more-backdrop");
const mobileMoreClose = document.getElementById("mobile-more-close");
const mobileSheetUserEmail = document.getElementById("mobile-sheet-user-email");

let currentUser = null;
let currentSession = null;
let navSeq = 0;
const initialHash = window.location.hash.replace(/^#/, "");
const verifyLinkToken = new URLSearchParams(window.location.search).get("verify") || "";
let currentRoute = verifyLinkToken ? "verify" : initialHash || "dashboard";

const ROUTES = {
  dashboard: (_params, host = viewContainer) =>
    import("../admin/dashboard.js").then((m) => m.renderDashboard(host, navigate)),
  organizations: (params, host = viewContainer) =>
    import("../admin/organizations.js").then((m) => m.renderOrganizations(host, params)),
  registrations: (_params, host = viewContainer) =>
    import("../admin/registrations.js").then((m) =>
      m.renderRegistrations(host, navigate, currentUser)
    ),
  "form-builder": (params, host = viewContainer) =>
    import("../admin/form-builder.js").then((m) =>
      m.renderFormBuilder(host, params, navigate, currentUser)
    ),
  submissions: (params, host = viewContainer) =>
    import("../admin/submissions.js").then((m) => m.renderSubmissions(host, params, navigate)),
  analytics: (params, host = viewContainer) =>
    import("../admin/analytics.js").then((m) => m.renderAnalytics(host, params)),
  "excel-tools": (_params, host = viewContainer) =>
    import("../admin/excel-tools.js").then((m) => m.renderExcelTools(host)),
  "epass-scanner": (params, host = viewContainer) =>
    import("../admin/epass-scanner.js").then((m) =>
      m.renderEPassScanner(host, params, navigate, currentUser)
    ),
  "division-admins": (_params, host = viewContainer) =>
    import("../admin/division-admins.js").then((m) =>
      m.renderDivisionAdmins(host, currentSession)
    ),
};

function cleanupActiveUi() {
  closeMobileOverlays();
  if (typeof window.__bdkActiveRouteCleanup === "function") {
    try {
      window.__bdkActiveRouteCleanup();
    } catch {
      // Ignore route cleanup errors
    }
    window.__bdkActiveRouteCleanup = null;
  }
  // Clean up any stray Bootstrap modal backdrops that can freeze mobile taps
  document.querySelectorAll(".modal-backdrop").forEach((el) => el.remove());
  document.body.classList.remove("modal-open");
  document.body.style.overflow = "";
  document.body.style.paddingRight = "";
}

function closeMobileOverlays() {
  sidebarEl?.classList.remove("mobile-open");
  drawerBackdrop?.classList.remove("show");
  mobileMoreSheet?.classList.remove("show");
  mobileMoreBackdrop?.classList.remove("show");
}

function openMobileDrawer() {
  closeMobileOverlays();
  sidebarEl?.classList.add("mobile-open");
  drawerBackdrop?.classList.add("show");
}

function openMoreSheet() {
  closeMobileOverlays();
  mobileMoreSheet?.classList.add("show");
  mobileMoreBackdrop?.classList.add("show");
}

async function openLockedVerificationView(token) {
  // Permanently hide admin navigation, sidebar, and bottom nav in shared link mode
  sidebarEl?.classList.add("d-none");
  document.getElementById("mobile-bottom-nav")?.classList.add("d-none");
  document.querySelector(".mobile-topbar")?.classList.add("d-none");
  const contentWrap = document.querySelector(".admin-content-wrap");
  if (contentWrap) {
    contentWrap.style.marginLeft = "0";
    contentWrap.style.paddingBottom = "1.5rem";
  }

  try {
    const lockedForm = await getFormByScannerToken(token);
    if (!lockedForm) {
      renderError(
        viewContainer,
        "Invalid or revoked verification link. Please request a valid link from your administrator."
      );
      return;
    }
    const mod = await import("../admin/epass-scanner.js");
    await mod.renderEPassScanner(
      viewContainer,
      { formId: lockedForm.id, lockedMode: true, lockedForm },
      navigate,
      currentUser
    );
  } catch (err) {
    renderError(viewContainer, err.message || "Unable to open verification link.");
  }
}

export function navigate(route, params = {}) {
  if (verifyLinkToken) {
    openLockedVerificationView(verifyLinkToken);
    return;
  }

  let targetRoute = ROUTES[route] ? route : "dashboard";
  if (targetRoute === "division-admins" && currentSession?.role !== "super_admin") {
    targetRoute = "dashboard";
  }

  const mySeq = ++navSeq;
  currentRoute = targetRoute;
  if (window.location.hash !== `#${currentRoute}`) {
    history.replaceState(null, "", `#${currentRoute}`);
  }

  cleanupActiveUi();

  // Highlight desktop/drawer sidebar links & bottom sheet links
  document.querySelectorAll(".admin-nav-link").forEach((el) => {
    el.classList.toggle("active", el.dataset.route === currentRoute);
  });

  // Highlight mobile bottom navigation (map secondary routes to "More")
  const primaryMobileRoutes = ["dashboard", "organizations", "registrations", "submissions"];
  const activeMobileKey =
    currentRoute === "form-builder"
      ? "registrations"
      : primaryMobileRoutes.includes(currentRoute)
        ? currentRoute
        : "more";

  document.querySelectorAll(".mobile-nav-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.route === activeMobileKey);
  });

  // Isolate each navigation in its own stage container so stale async views cannot overwrite newer pages
  const stageEl = document.createElement("div");
  viewContainer.replaceChildren(stageEl);

  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(new Error("Page took too long to respond. Please check your connection.")), 20000);
  });

  Promise.race([Promise.resolve(ROUTES[targetRoute](params, stageEl)), timeoutPromise]).catch((err) => {
    if (mySeq !== navSeq || !stageEl.isConnected) return;
    renderError(stageEl, err?.message || "Failed to load this section.");
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn btn-sm btn-primary mt-2";
    retryBtn.textContent = "Retry";
    retryBtn.addEventListener("click", () => navigate(targetRoute, params));
    stageEl.querySelector(".alert, .card")?.appendChild(retryBtn);
  });
}

window.addEventListener("hashchange", () => {
  if (!currentUser || verifyLinkToken) return;
  const hashRoute = window.location.hash.replace(/^#/, "");
  if (hashRoute && ROUTES[hashRoute] && hashRoute !== currentRoute) {
    navigate(hashRoute);
  }
});

// Single event delegation for sidebar, mobile bottom nav, and More sheet
document.querySelectorAll(".admin-nav-link").forEach((el) => {
  el.addEventListener("click", (e) => {
    e.preventDefault();
    navigate(el.dataset.route);
  });
});

document.querySelectorAll(".mobile-nav-item").forEach((el) => {
  el.addEventListener("click", () => {
    if (el.dataset.route === "more") {
      openMoreSheet();
    } else {
      navigate(el.dataset.route);
    }
  });
});

mobileMenuBtn?.addEventListener("click", openMobileDrawer);
drawerBackdrop?.addEventListener("click", closeMobileOverlays);
mobileMoreBackdrop?.addEventListener("click", closeMobileOverlays);
mobileMoreClose?.addEventListener("click", closeMobileOverlays);

document.getElementById("login-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("login-submit-btn");
  const errEl = document.getElementById("login-error");
  errEl.classList.add("d-none");
  btn.disabled = true;
  btn.textContent = "Signing in...";

  try {
    await loginAdmin(
      document.getElementById("login-email").value,
      document.getElementById("login-password").value
    );
  } catch (err) {
    errEl.textContent = formatAuthError(err);
    errEl.classList.remove("d-none");
  } finally {
    btn.disabled = false;
    btn.textContent = "Sign In";
  }
});

const handleLogout = async () => {
  closeMobileOverlays();
  await logoutAdmin();
  showToast("Signed out.");
};

document.getElementById("admin-logout-btn")?.addEventListener("click", handleLogout);
document.getElementById("mobile-sheet-logout")?.addEventListener("click", handleLogout);

watchAdminAuth((session) => {
  authLoadingScreen?.classList.add("d-none");

  if (!session || session.unauthorized) {
    currentUser = null;
    currentSession = null;
    document.querySelectorAll(".super-admin-only").forEach((el) => el.classList.add("d-none"));
    adminShell.classList.add("d-none");
    loginScreen.classList.remove("d-none");
    if (session?.unauthorized) {
      const errEl = document.getElementById("login-error");
      errEl.textContent = session.message || "Access denied. Admin role required.";
      errEl.classList.remove("d-none");
    }
    return;
  }

  const sameUserAlreadyActive =
    currentUser?.uid === session.user.uid && !adminShell.classList.contains("d-none");

  currentUser = session.user;
  currentSession = session;
  const isSuper = session.role === "super_admin";
  document.querySelectorAll(".super-admin-only").forEach((el) => el.classList.toggle("d-none", !isSuper));

  const roleLabel = isSuper ? "Super Admin" : "Division Admin";
  userEmailEl.textContent = `${session.user.email} (${roleLabel})`;
  if (mobileSheetUserEmail) {
    mobileSheetUserEmail.textContent = `${session.user.email} (${roleLabel})`;
  }
  loginScreen.classList.add("d-none");
  adminShell.classList.remove("d-none");

  if (!sameUserAlreadyActive) {
    if (verifyLinkToken) {
      openLockedVerificationView(verifyLinkToken);
    } else {
      const urlFormId = new URLSearchParams(window.location.search).get("form") || "";
      navigate(currentRoute, urlFormId ? { formId: urlFormId } : {});
    }
  }
});
