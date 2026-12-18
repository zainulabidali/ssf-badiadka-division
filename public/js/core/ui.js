/**
 * Shared UI helpers: XSS-safe escaping, toast notifications, loading/empty/error states.
 */
export function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function showToast(message, type = "success") {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "toast-container position-fixed bottom-0 end-0 p-3";
    container.style.zIndex = "1085";
    document.body.appendChild(container);
  }

  const bgClass =
    type === "error"
      ? "text-bg-danger"
      : type === "warning"
        ? "text-bg-warning"
        : "text-bg-success";

  const el = document.createElement("div");
  el.className = `toast align-items-center ${bgClass} border-0`;
  el.setAttribute("role", "alert");
  el.innerHTML = `
    <div class="d-flex">
      <div class="toast-body">${esc(message)}</div>
      <button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Close"></button>
    </div>
  `;
  container.appendChild(el);
  if (window.bootstrap?.Toast) {
    const t = new window.bootstrap.Toast(el, { delay: 3500 });
    t.show();
    el.addEventListener("hidden.bs.toast", () => el.remove());
  } else {
    el.classList.add("show");
    setTimeout(() => el.remove(), 3500);
  }
}

export function renderLoading(container, text = "Loading...") {
  container.innerHTML = `
    <div class="d-flex align-items-center justify-content-center py-5 text-muted">
      <div class="spinner-border spinner-border-sm me-2" role="status"></div>
      <span>${esc(text)}</span>
    </div>
  `;
}

export function renderEmpty(container, title, subtitle = "") {
  container.innerHTML = `
    <div class="empty-state">
      <p class="fw-semibold mb-1 text-dark">${esc(title)}</p>
      ${subtitle ? `<p class="small mb-0">${esc(subtitle)}</p>` : ""}
    </div>
  `;
}

export function renderError(container, message) {
  container.innerHTML = `
    <div class="alert alert-danger mb-0" role="alert">
      <strong>Error:</strong> ${esc(message)}
    </div>
  `;
}

export function formatDate(ts) {
  if (!ts) return "—";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function debounce(fn, delayMs = 350) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delayMs);
  };
}
