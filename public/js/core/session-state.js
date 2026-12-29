import { DIVISION_ID } from "../config/firebase-config.js";

const SELECTED_FORM_KEY = "bdk_selected_registration_id";

let activeSessionState = { role: null, divisionId: DIVISION_ID };
let memorySelectedFormId = "";

export function setActiveSessionState({ role = null, divisionId = DIVISION_ID } = {}) {
  activeSessionState = { role, divisionId: divisionId || DIVISION_ID };
}

export function getActiveAdminRole() {
  return activeSessionState.role;
}

export function getActiveDivisionId() {
  return activeSessionState.divisionId || DIVISION_ID;
}

export function getSelectedRegistrationId() {
  if (memorySelectedFormId) return memorySelectedFormId;
  try {
    const stored = localStorage.getItem(SELECTED_FORM_KEY) || "";
    if (stored) memorySelectedFormId = stored;
    return stored;
  } catch {
    return "";
  }
}

export function setSelectedRegistrationId(formId) {
  const clean = String(formId || "").trim();
  memorySelectedFormId = clean;
  try {
    if (clean) {
      localStorage.setItem(SELECTED_FORM_KEY, clean);
    } else {
      localStorage.removeItem(SELECTED_FORM_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  return clean;
}

/**
 * Resolves the active registration form ID using:
 * 1. Explicit param (if valid in `forms`)
 * 2. Previously remembered selection (if still valid in `forms`)
 * 3. Graceful fallback (custom picker or first available form)
 */
export function resolveSelectedRegistrationId(forms = [], explicitFormId = "", fallbackPicker = null) {
  if (!Array.isArray(forms) || forms.length === 0) return "";
  const validIds = new Set(forms.map((f) => f.id));

  if (explicitFormId && validIds.has(explicitFormId)) {
    return setSelectedRegistrationId(explicitFormId);
  }

  const remembered = getSelectedRegistrationId();
  if (remembered && validIds.has(remembered)) {
    return remembered;
  }

  const fallback =
    (typeof fallbackPicker === "function" ? fallbackPicker(forms) : null)?.id || forms[0].id;
  return setSelectedRegistrationId(fallback);
}
