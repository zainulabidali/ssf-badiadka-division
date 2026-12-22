import { DIVISION_ID } from "../config/firebase-config.js";

let activeSessionState = { role: null, divisionId: DIVISION_ID };

export function setActiveSessionState({ role = null, divisionId = DIVISION_ID } = {}) {
  activeSessionState = { role, divisionId: divisionId || DIVISION_ID };
}

export function getActiveAdminRole() {
  return activeSessionState.role;
}

export function getActiveDivisionId() {
  return activeSessionState.divisionId || DIVISION_ID;
}
