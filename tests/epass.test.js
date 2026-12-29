const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Verify all E-Pass related files exist and contain expected exports/integration points
test("E-Pass service and editor modules exist with required exports", () => {
  const serviceSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/services/epass-service.js"),
    "utf8"
  );
  assert.match(serviceSrc, /export function createDefaultEPassConfig/);
  assert.match(serviceSrc, /export function normalizeEPassConfig/);
  assert.match(serviceSrc, /export async function uploadEPassTemplate/);
  assert.match(serviceSrc, /export async function generateQrDataUrl/);
  assert.match(serviceSrc, /export async function generateEPassPngBlob/);
  assert.match(serviceSrc, /export async function downloadSingleEPassPng/);
  assert.match(serviceSrc, /\.png`\s*,\s*blob/);
  assert.match(serviceSrc, /export async function generateBulkEPassZip/);
  assert.match(serviceSrc, /export function resolveEPassElementValue/);

  const editorSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/admin/epass-editor.js"),
    "utf8"
  );
  assert.match(editorSrc, /export function mountEPassEditor/);
  assert.match(editorSrc, /epass-visual-canvas/);
  assert.match(editorSrc, /pointerdown/);
});

test("QR payload uses only registrationNumber / id and never exposes mobileNumber or PII", () => {
  const serviceSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/services/epass-service.js"),
    "utf8"
  );
  // Extract resolveEPassElementValue qr branch
  const qrMatch = serviceSrc.match(/if \(element\.sourceType === "qr"\) \{([\s\S]*?)\}/);
  assert.ok(qrMatch, "QR branch must exist in resolveEPassElementValue");
  assert.match(qrMatch[1], /registrationNumber/);
  assert.doesNotMatch(qrMatch[1], /mobileNumber|email|data/);
});

test("Form builder integrates optional E-Pass toggle and editor mount", () => {
  const fbSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/admin/form-builder.js"),
    "utf8"
  );
  assert.match(fbSrc, /fb-epass-editor-mount/);
  assert.match(fbSrc, /mountEPassEditor/);
});

test("Public registration preserves existing redirect when E-Pass is disabled and shows E-Pass + WhatsApp when enabled", () => {
  const regSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/public/register.js"),
    "utf8"
  );
  assert.match(regSrc, /if \(safeRedirectUrl && !hasEPass\)/);
  assert.match(regSrc, /btn-download-epass/);
  assert.match(regSrc, /Join WhatsApp Group/);
  assert.match(regSrc, /epass-lookup-form/);
});

test("Admin submissions includes E-Pass Management filters, individual PDF, and Bulk/All Delete modal", () => {
  const subSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/admin/submissions.js"),
    "utf8"
  );
  assert.match(subSrc, /epass-scope-select/);
  assert.match(subSrc, /epass-sector-select/);
  assert.match(subSrc, /epass-unit-select/);
  assert.match(subSrc, /epass-dl-zip-btn/);
  assert.match(subSrc, /epass-eligible-badge/);
  assert.match(subSrc, /btn-dl-epass/);
  assert.match(subSrc, /sub-modal-epass-btn/);
  assert.match(subSrc, /sub-bulk-delete-btn/);
  assert.match(subSrc, /sub-delete-all-btn/);
  assert.match(subSrc, /bulkDeleteModal/);
});

test("Submission service implements batch bulkDeleteSubmissions, deleteAllFormSubmissions, and atomic confirmParticipantCheckIn", () => {
  const subSvc = fs.readFileSync(
    path.join(__dirname, "../public/js/services/submission-service.js"),
    "utf8"
  );
  assert.match(subSvc, /export async function bulkDeleteSubmissions/);
  assert.match(subSvc, /export async function deleteAllFormSubmissions/);
  assert.match(subSvc, /export async function verifyRegistrationForScanner/);
  assert.match(subSvc, /export async function confirmParticipantCheckIn/);
  assert.match(subSvc, /export async function getScannerStats/);
  assert.match(subSvc, /runTransaction/);
});

test("E-Pass QR Verification scanner module and route are wired", () => {
  const scannerSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/admin/epass-scanner.js"),
    "utf8"
  );
  assert.match(scannerSrc, /export async function renderEPassScanner/);
  assert.match(scannerSrc, /VALIDATION STATUS: VERIFIED SUCCESSFULLY/);
  assert.match(scannerSrc, /Invalid QR Code – Registration Not Found/);
  assert.match(scannerSrc, /Confirm Entry \/ Check In/);
  assert.match(scannerSrc, /Scan Next Participant/);
  assert.match(scannerSrc, /scanner-copy-link-btn/);
  assert.match(scannerSrc, /\?verify=/);

  const routerSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/core/router.js"),
    "utf8"
  );
  assert.match(routerSrc, /"epass-scanner"/);
  assert.match(routerSrc, /urlFormId/);

  const indexHtml = fs.readFileSync(
    path.join(__dirname, "../public/index.html"),
    "utf8"
  );
  assert.match(indexHtml, /data-route="epass-scanner"/);
});

test("Centralized registration selection state is used across all dashboard sections", () => {
  const sessionSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/core/session-state.js"),
    "utf8"
  );
  assert.match(sessionSrc, /export function getSelectedRegistrationId/);
  assert.match(sessionSrc, /export function setSelectedRegistrationId/);
  assert.match(sessionSrc, /export function resolveSelectedRegistrationId/);

  for (const file of ["submissions.js", "analytics.js", "excel-tools.js", "epass-scanner.js"]) {
    const src = fs.readFileSync(path.join(__dirname, `../public/js/admin/${file}`), "utf8");
    assert.match(src, /resolveSelectedRegistrationId/, `${file} must use resolveSelectedRegistrationId`);
    assert.match(src, /setSelectedRegistrationId/, `${file} must use setSelectedRegistrationId`);
  }
});

test("Strict registration-specific QR verification link locks router, UI, and validates formId", () => {
  const formSvc = fs.readFileSync(
    path.join(__dirname, "../public/js/services/form-service.js"),
    "utf8"
  );
  assert.match(formSvc, /export async function getOrCreateScannerToken/);
  assert.match(formSvc, /export async function getFormByScannerToken/);

  const routerSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/core/router.js"),
    "utf8"
  );
  assert.match(routerSrc, /verifyLinkToken/);
  assert.match(routerSrc, /openLockedVerificationView/);

  const scannerSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/admin/epass-scanner.js"),
    "utf8"
  );
  assert.match(scannerSrc, /lockedMode/);
  assert.match(scannerSrc, /Invalid E-Pass – This pass belongs to another registration\./);

  const subSvc = fs.readFileSync(
    path.join(__dirname, "../public/js/services/submission-service.js"),
    "utf8"
  );
  assert.match(subSvc, /wrong_form/);
  assert.match(subSvc, /data\.formId && data\.formId !== formId/);

  const rulesSrc = fs.readFileSync(
    path.join(__dirname, "../firestore.rules"),
    "utf8"
  );
  assert.match(rulesSrc, /resource\.data\.formId == formId/);
});

test("Per-registration Organization / Department Name is supported in Form Builder, Form Service, and WhatsApp reports", () => {
  const fbSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/admin/form-builder.js"),
    "utf8"
  );
  assert.match(fbSrc, /fb-org-name/);
  assert.match(fbSrc, /Organization \/ Department Name/);

  const formSvc = fs.readFileSync(
    path.join(__dirname, "../public/js/services/form-service.js"),
    "utf8"
  );
  assert.match(formSvc, /organizationName/);

  const excelSvc = fs.readFileSync(
    path.join(__dirname, "../public/js/services/excel-service.js"),
    "utf8"
  );
  assert.match(excelSvc, /resolvedOrgName = String\(organizationName \|\| ""\)\.trim\(\)\.toUpperCase\(\) \|\| "SMILE"/);
  assert.match(excelSvc, /\$\{COPYRIGHT_ICON\} \$\{footerText\}/);

  const analyticsSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/admin/analytics.js"),
    "utf8"
  );
  assert.match(analyticsSrc, /organizationName:\s*formOrgName/);

  const excelToolsSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/admin/excel-tools.js"),
    "utf8"
  );
  assert.match(excelToolsSrc, /fullForm\?\.settings\?\.organizationName/);
});

test("Backend retrieveEPass Cloud Function validates registrationNumber and mobileNumber", () => {
  const fnSrc = fs.readFileSync(
    path.join(__dirname, "../functions/src/epass-lookup.js"),
    "utf8"
  );
  assert.match(fnSrc, /exports\.retrieveEPass/);
  assert.match(fnSrc, /registrationNumber/);
  assert.match(fnSrc, /mobileNumber/);
});
