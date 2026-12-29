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

  const routerSrc = fs.readFileSync(
    path.join(__dirname, "../public/js/core/router.js"),
    "utf8"
  );
  assert.match(routerSrc, /"epass-scanner"/);

  const indexHtml = fs.readFileSync(
    path.join(__dirname, "../public/index.html"),
    "utf8"
  );
  assert.match(indexHtml, /data-route="epass-scanner"/);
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
