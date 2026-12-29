import {
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";
import { storage } from "../config/firebase-config.js";

const EPASS_LOCAL_RECEIPTS_KEY = "bdk_epass_receipts_v1";

export const EPASS_FONT_FAMILIES = [
  { value: "helvetica", label: "Sans-Serif (Helvetica)" },
  { value: "times", label: "Serif (Times)" },
  { value: "courier", label: "Monospace (Courier)" },
];

export const DEFAULT_EPASS_ELEMENTS = [
  {
    id: "participantName",
    label: "Participant Name",
    sourceType: "system",
    sourceKey: "participantName",
    visible: true,
    x: 50,
    y: 42,
    maxWidth: 75,
    fontSize: 20,
    fontFamily: "helvetica",
    fontWeight: "bold",
    color: "#111827",
    align: "center",
  },
  {
    id: "registrationNumber",
    label: "Registration ID",
    sourceType: "system",
    sourceKey: "registrationNumber",
    visible: true,
    x: 50,
    y: 50,
    maxWidth: 65,
    fontSize: 13,
    fontFamily: "courier",
    fontWeight: "bold",
    color: "#4c1d95",
    align: "center",
  },
  {
    id: "eventName",
    label: "Event / Registration Name",
    sourceType: "system",
    sourceKey: "eventName",
    visible: true,
    x: 50,
    y: 16,
    maxWidth: 80,
    fontSize: 16,
    fontFamily: "helvetica",
    fontWeight: "bold",
    color: "#1e293b",
    align: "center",
  },
  {
    id: "sector",
    label: "Sector",
    sourceType: "system",
    sourceKey: "sector",
    visible: true,
    x: 50,
    y: 58,
    maxWidth: 60,
    fontSize: 12,
    fontFamily: "helvetica",
    fontWeight: "normal",
    color: "#374151",
    align: "center",
  },
  {
    id: "unit",
    label: "Unit",
    sourceType: "system",
    sourceKey: "unit",
    visible: true,
    x: 50,
    y: 63,
    maxWidth: 60,
    fontSize: 12,
    fontFamily: "helvetica",
    fontWeight: "normal",
    color: "#374151",
    align: "center",
  },
  {
    id: "qrCode",
    label: "QR Code",
    sourceType: "qr",
    sourceKey: "registrationNumber",
    visible: true,
    x: 40,
    y: 71,
    size: 20,
    fontSize: 12,
    fontFamily: "helvetica",
    fontWeight: "normal",
    color: "#000000",
    align: "center",
  },
];

export function createDefaultEPassConfig() {
  return {
    enabled: false,
    templateUrl: "",
    templatePath: "",
    templateDataUrl: "",
    templateWidth: 1080,
    templateHeight: 1528,
    elements: DEFAULT_EPASS_ELEMENTS.map((el) => ({ ...el })),
  };
}

export function normalizeEPassConfig(raw) {
  const base = createDefaultEPassConfig();
  if (!raw || typeof raw !== "object") return base;

  const normalizedElements = Array.isArray(raw.elements) && raw.elements.length > 0
    ? raw.elements.map((el) => ({
        id: String(el.id || ""),
        label: String(el.label || el.id || "Field"),
        sourceType: el.sourceType === "qr" ? "qr" : el.sourceType === "field" ? "field" : "system",
        sourceKey: String(el.sourceKey || el.id || ""),
        visible: el.visible !== false,
        x: clampNumber(el.x, 0, 100, 50),
        y: clampNumber(el.y, 0, 100, 50),
        maxWidth: clampNumber(el.maxWidth, 10, 100, 60),
        size: clampNumber(el.size, 5, 60, 20),
        fontSize: clampNumber(el.fontSize, 6, 72, 14),
        fontFamily: ["helvetica", "times", "courier"].includes(el.fontFamily) ? el.fontFamily : "helvetica",
        fontWeight: el.fontWeight === "bold" ? "bold" : "normal",
        color: typeof el.color === "string" && /^#[0-9a-fA-F]{6}$/.test(el.color) ? el.color : "#111827",
        align: ["left", "center", "right"].includes(el.align) ? el.align : "center",
      }))
    : base.elements;

  return {
    enabled: Boolean(raw.enabled),
    templateUrl: String(raw.templateUrl || ""),
    templatePath: String(raw.templatePath || ""),
    templateDataUrl: String(raw.templateDataUrl || ""),
    templateWidth: Number(raw.templateWidth) > 0 ? Number(raw.templateWidth) : 1080,
    templateHeight: Number(raw.templateHeight) > 0 ? Number(raw.templateHeight) : 1528,
    elements: normalizedElements,
  };
}

function clampNumber(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export async function uploadEPassTemplate(formId, file) {
  if (!file) throw new Error("No E-Pass template file selected.");
  const allowedTypes = ["image/jpeg", "image/png"];
  if (!allowedTypes.includes(file.type)) {
    throw new Error("Invalid template format. Please upload a PNG or JPG/JPEG image.");
  }
  const maxBytes = 2 * 1024 * 1024; // 2 MB (matches storage.rules org-assets limit)
  if (file.size > maxBytes) {
    throw new Error("E-Pass template size must be 2 MB or less.");
  }

  const { width, height, dataUrl: templateDataUrl } = await processTemplateImageFromFile(file);
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const folder = formId || "drafts";
  const templatePath = `org-assets/e-pass-templates/${folder}/${Date.now()}_${safeName}`;
  const storageRef = ref(storage, templatePath);
  await uploadBytes(storageRef, file, { contentType: file.type });
  const templateUrl = await getDownloadURL(storageRef);

  return {
    templateUrl,
    templatePath,
    templateDataUrl,
    templateWidth: width,
    templateHeight: height,
  };
}

export async function deleteEPassTemplate(templatePath) {
  if (!templatePath || !String(templatePath).startsWith("org-assets/e-pass-templates/")) return;
  await deleteObject(ref(storage, templatePath)).catch(() => {});
}

function processTemplateImageFromFile(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const origW = img.naturalWidth || 1080;
      const origH = img.naturalHeight || 1528;

      const tryEncode = (maxDim, quality) => {
        const scale = Math.min(1, maxDim / Math.max(origW, origH));
        const w = Math.max(1, Math.round(origW * scale));
        const h = Math.max(1, Math.round(origH * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        return canvas.toDataURL("image/jpeg", quality);
      };

      let dataUrl = tryEncode(1400, 0.86);
      if (dataUrl.length > 420000) dataUrl = tryEncode(1100, 0.78);
      if (dataUrl.length > 420000) dataUrl = tryEncode(900, 0.72);
      if (dataUrl.length > 420000) dataUrl = tryEncode(720, 0.65);

      resolve({ width: origW, height: origH, dataUrl });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: 1080, height: 1528, dataUrl: "" });
    };
    img.src = url;
  });
}

// --- Lazy-loaded free local/CDN libraries (jsPDF, QRCode, JSZip) ---

let jsPdfLoaded = false;
async function getJsPDF() {
  if (!jsPdfLoaded || !window.jspdf?.jsPDF) {
    await loadScriptOnce("https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js");
    jsPdfLoaded = true;
  }
  return window.jspdf.jsPDF;
}

let qrLibLoaded = false;
async function getQrFactory() {
  if (!qrLibLoaded || typeof window.qrcode !== "function") {
    await loadScriptOnce("https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js");
    qrLibLoaded = true;
  }
  return window.qrcode;
}

let jsZipLoaded = false;
async function getJSZip() {
  if (!jsZipLoaded || !window.JSZip) {
    await loadScriptOnce("https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js");
    jsZipLoaded = true;
  }
  return window.JSZip;
}

const scriptLoadPromises = new Map();
function loadScriptOnce(src) {
  if (scriptLoadPromises.has(src)) return scriptLoadPromises.get(src);
  const promise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing && existing.dataset.loaded === "true") {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => reject(new Error(`Failed to load library: ${src}`));
    document.head.appendChild(script);
  });
  scriptLoadPromises.set(src, promise);
  return promise;
}

/**
 * Generates a crisp PNG Data URL for the given QR payload (registration ID only, no PII).
 */
export async function generateQrDataUrl(qrText, pixelSize = 240) {
  const payload = String(qrText || "").trim();
  if (!payload) throw new Error("Missing registration ID for QR code.");
  const qrcode = await getQrFactory();
  const qr = qrcode(0, "M");
  qr.addData(payload);
  qr.make();

  const count = qr.getModuleCount();
  const margin = 2;
  const totalModules = count + margin * 2;
  const cellSize = Math.max(4, Math.floor(pixelSize / totalModules));
  const canvasSize = totalModules * cellSize;

  const canvas = document.createElement("canvas");
  canvas.width = canvasSize;
  canvas.height = canvasSize;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvasSize, canvasSize);
  ctx.fillStyle = "#000000";

  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        ctx.fillRect((c + margin) * cellSize, (r + margin) * cellSize, cellSize, cellSize);
      }
    }
  }
  return canvas.toDataURL("image/png");
}

/**
 * Resolves dynamic text value for an E-Pass element from a submission & form record.
 */
export function resolveEPassElementValue(element, submission, form) {
  if (!element) return "";
  if (element.sourceType === "qr") {
    return String(submission?.registrationNumber || submission?.id || "").trim();
  }
  if (element.sourceType === "field") {
    const raw = submission?.data?.[element.sourceKey];
    if (Array.isArray(raw)) return raw.join(", ");
    if (raw && typeof raw === "object") return raw.name || raw.url || "";
    return String(raw ?? "").trim();
  }
  switch (element.sourceKey) {
    case "participantName":
      return String(submission?.applicantName || "").trim();
    case "registrationNumber":
      return String(submission?.registrationNumber || submission?.id || "").trim();
    case "eventName":
      return String(form?.title || "").trim();
    case "sector":
      return String(submission?.sectorName || "").trim();
    case "unit":
      return String(submission?.unitName || "").trim();
    default:
      return String(submission?.[element.sourceKey] ?? "").trim();
  }
}

async function fetchImageAsDataUrl(url) {
  if (!url) return null;
  if (url.startsWith("data:")) {
    const fmt = url.startsWith("data:image/png") ? "PNG" : "JPEG";
    return { dataUrl: url, format: fmt };
  }
  try {
    const resp = await fetch(url, { mode: "cors" });
    if (!resp.ok) throw new Error("Failed to fetch template image.");
    const blob = await resp.blob();
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Failed to read template image."));
      reader.readAsDataURL(blob);
    });
    const format = blob.type === "image/png" ? "PNG" : "JPEG";
    return { dataUrl, format };
  } catch {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || 1080;
        canvas.height = img.naturalHeight || 1528;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        resolve({ dataUrl: canvas.toDataURL("image/png"), format: "PNG" });
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }
}

function hexToRgb(hex) {
  const clean = String(hex || "#111827").replace("#", "");
  if (clean.length !== 6) return [17, 24, 39];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [Number.isNaN(r) ? 17 : r, Number.isNaN(g) ? 24 : g, Number.isNaN(b) ? 39 : b];
}

async function resolveTemplateBackground(config) {
  if (config.templateDataUrl && config.templateDataUrl.startsWith("data:image/")) {
    const format = config.templateDataUrl.startsWith("data:image/png") ? "PNG" : "JPEG";
    return { dataUrl: config.templateDataUrl, format };
  }
  return fetchImageAsDataUrl(config.templateUrl);
}

/**
 * Generates a single participant's E-Pass PDF as a Blob.
 * Uses normalized percentage coordinates so mobile/desktop editor positions match PDF output.
 */
export async function generateEPassPdfBlob(ePassConfig, submission, form, cachedBg = null) {
  const config = normalizeEPassConfig(ePassConfig);
  if (!config.templateUrl && !config.templateDataUrl) {
    throw new Error("E-Pass template background image is not configured.");
  }

  const regId = String(submission?.registrationNumber || submission?.id || "").trim();
  if (!regId) {
    throw new Error("Participant record is missing a unique registration ID.");
  }

  const JsPDF = await getJsPDF();
  const bg = cachedBg || (await resolveTemplateBackground(config));
  if (!bg) {
    throw new Error(
      "Unable to load E-Pass template image due to Storage CORS. Please re-upload the template in Form Builder or enable CORS on your Firebase Storage bucket."
    );
  }

  const imgW = config.templateWidth || 1080;
  const imgH = config.templateHeight || 1528;
  const isLandscape = imgW > imgH;
  const pdfWidth = 210; // mm
  const pdfHeight = Number(((pdfWidth * imgH) / imgW).toFixed(2));

  const doc = new JsPDF({
    orientation: isLandscape ? "landscape" : "portrait",
    unit: "mm",
    format: [pdfWidth, pdfHeight],
    compress: true,
  });

  doc.addImage(bg.dataUrl, bg.format, 0, 0, pdfWidth, pdfHeight);

  for (const el of config.elements) {
    if (el.visible === false) continue;

    if (el.sourceType === "qr") {
      const qrDataUrl = await generateQrDataUrl(regId, 300);
      const qrSizeMm = (el.size / 100) * pdfWidth;
      const qrX = (el.x / 100) * pdfWidth;
      const qrY = (el.y / 100) * pdfHeight;
      doc.addImage(qrDataUrl, "PNG", qrX, qrY, qrSizeMm, qrSizeMm);
      continue;
    }

    const text = resolveEPassElementValue(el, submission, form);
    if (!text) continue;

    const [r, g, b] = hexToRgb(el.color);
    doc.setTextColor(r, g, b);
    doc.setFont(el.fontFamily || "helvetica", el.fontWeight === "bold" ? "bold" : "normal");

    let fontSizePt = el.fontSize * (pdfWidth / 210);
    const maxWidthMm = ((el.maxWidth || 60) / 100) * pdfWidth;

    doc.setFontSize(fontSizePt);
    // Shrink font size smoothly for long names/values before wrapping
    let textWidth = doc.getTextWidth(text);
    const minFontPt = Math.max(7, fontSizePt * 0.58);
    while (textWidth > maxWidthMm && fontSizePt > minFontPt) {
      fontSizePt -= 0.5;
      doc.setFontSize(fontSizePt);
      textWidth = doc.getTextWidth(text);
    }

    const lines = doc.splitTextToSize(text, maxWidthMm);
    const xMm = (el.x / 100) * pdfWidth;
    const yMm = (el.y / 100) * pdfHeight;

    doc.text(lines, xMm, yMm, {
      align: el.align || "center",
      baseline: "top",
    });
  }

  return doc.output("blob");
}

function loadHtmlImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load image for E-Pass rendering."));
    img.src = src;
  });
}

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const testLine = `${current} ${words[i]}`;
    if (ctx.measureText(testLine).width <= maxWidth) {
      current = testLine;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Generates a single participant's E-Pass as a high-resolution PNG Blob.
 * Uses the exact original template dimensions and normalized percentage coordinates
 * so downloaded PNGs match the Visual Editor preview identically.
 */
export async function generateEPassPngBlob(ePassConfig, submission, form, cachedBgImg = null) {
  const config = normalizeEPassConfig(ePassConfig);
  if (!config.templateUrl && !config.templateDataUrl) {
    throw new Error("E-Pass template background image is not configured.");
  }

  const regId = String(submission?.registrationNumber || submission?.id || "").trim();
  if (!regId) {
    throw new Error("Participant record is missing a unique registration ID.");
  }

  let bgImg = cachedBgImg;
  if (!bgImg) {
    const bg = await resolveTemplateBackground(config);
    if (!bg) {
      throw new Error(
        "Unable to load E-Pass template image due to Storage CORS. Please re-upload the template in Form Builder or enable CORS on your Firebase Storage bucket."
      );
    }
    bgImg = await loadHtmlImage(bg.dataUrl);
  }

  const canvasW = config.templateWidth || bgImg.naturalWidth || 1080;
  const canvasH = config.templateHeight || bgImg.naturalHeight || 1528;

  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d");

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bgImg, 0, 0, canvasW, canvasH);

  // Match the Visual Editor's exact pt-to-px ratio (210mm = 595.276pt)
  const ptToPx = canvasW / 595.276;

  for (const el of config.elements) {
    if (el.visible === false) continue;

    if (el.sourceType === "qr") {
      const qrSizePx = (el.size / 100) * canvasW;
      const qrX = (el.x / 100) * canvasW;
      const qrY = (el.y / 100) * canvasH;
      const qrDataUrl = await generateQrDataUrl(regId, Math.max(260, Math.round(qrSizePx)));
      const qrImg = await loadHtmlImage(qrDataUrl);
      ctx.drawImage(qrImg, qrX, qrY, qrSizePx, qrSizePx);
      continue;
    }

    const text = resolveEPassElementValue(el, submission, form);
    if (!text) continue;

    const fontStack =
      el.fontFamily === "courier"
        ? "'Courier New', Courier, monospace"
        : el.fontFamily === "times"
          ? "'Times New Roman', Times, serif"
          : "Helvetica, Arial, sans-serif";
    const weightPrefix = el.fontWeight === "bold" ? "bold " : "";

    let fontSizePx = el.fontSize * ptToPx;
    const minFontPx = Math.max(10, fontSizePx * 0.58);
    const maxWidthPx = ((el.maxWidth || 60) / 100) * canvasW;

    ctx.font = `${weightPrefix}${fontSizePx}px ${fontStack}`;
    while (ctx.measureText(text).width > maxWidthPx && fontSizePx > minFontPx) {
      fontSizePx -= 0.75;
      ctx.font = `${weightPrefix}${fontSizePx}px ${fontStack}`;
    }

    const lines = wrapCanvasText(ctx, text, maxWidthPx);
    const lineHeight = fontSizePx * 1.2;
    const xPx = (el.x / 100) * canvasW;
    const yPx = (el.y / 100) * canvasH;

    ctx.fillStyle = el.color || "#111827";
    ctx.textAlign = el.align || "center";
    ctx.textBaseline = "top";

    lines.forEach((line, idx) => {
      ctx.fillText(line, xPx, yPx + idx * lineHeight);
    });
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Failed to encode E-Pass PNG image."));
      },
      "image/png",
      1.0
    );
  });
}

export async function downloadSingleEPassPng(ePassConfig, submission, form) {
  const blob = await generateEPassPngBlob(ePassConfig, submission, form);
  const safeName = String(submission?.applicantName || "participant")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .slice(0, 40);
  const regId = String(submission?.registrationNumber || submission?.id || "epass").replace(
    /[^a-zA-Z0-9_-]+/g,
    "_"
  );
  const filename = `${regId}_${safeName}.png`;
  triggerBlobDownload(blob, filename);
  return filename;
}

// Backward-compatible alias
export const downloadSingleEPassPdf = downloadSingleEPassPng;

/**
 * Generates a ZIP containing E-Pass PDFs for a list of existing valid registrations.
 * Yields to the browser event loop periodically so large lists do not freeze the UI.
 */
export async function generateBulkEPassZip({
  form,
  ePassConfig,
  submissions = [],
  zipFilename = "epasses.zip",
  onProgress = null,
}) {
  const validSubs = (submissions || []).filter(
    (s) => s && (s.registrationNumber || s.id) && s.status !== "rejected"
  );
  if (validSubs.length === 0) {
    throw new Error("No valid registered participants found for E-Pass generation.");
  }

  const config = normalizeEPassConfig(ePassConfig);
  if (!config.enabled || (!config.templateUrl && !config.templateDataUrl)) {
    throw new Error("E-Pass is not enabled or template background is missing for this form.");
  }

  const [JSZip, cachedBg] = await Promise.all([
    getJSZip(),
    resolveTemplateBackground(config),
  ]);
  if (!cachedBg) {
    throw new Error("Unable to load E-Pass template background image.");
  }
  const cachedBgImg = await loadHtmlImage(cachedBg.dataUrl);

  const zip = new JSZip();
  const seenRegIds = new Set();

  for (let i = 0; i < validSubs.length; i++) {
    const sub = validSubs[i];
    const regId = String(sub.registrationNumber || sub.id).trim();
    if (!regId || seenRegIds.has(regId)) continue;
    seenRegIds.add(regId);

    const blob = await generateEPassPngBlob(config, sub, form, cachedBgImg);
    const safeSector = String(sub.sectorName || "General").replace(/[^a-zA-Z0-9_-]+/g, "_");
    const safeUnit = String(sub.unitName || "Unit").replace(/[^a-zA-Z0-9_-]+/g, "_");
    const safeName = String(sub.applicantName || "Participant")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .slice(0, 40);

    zip.file(`${safeSector}/${safeUnit}/${regId}_${safeName}.png`, blob);

    if (onProgress) {
      onProgress(i + 1, validSubs.length);
    }
    // Yield every 3 items to keep UI responsive
    if (i % 3 === 2) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const zipBlob = await zip.generateAsync({ type: "blob" });
  triggerBlobDownload(zipBlob, zipFilename);
  return seenRegIds.size;
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// --- Local Device E-Pass Receipt Cache (for same-device instant re-download) ---

export function saveLocalEPassReceipt(formId, submission) {
  if (!formId || !submission?.registrationNumber) return;
  try {
    const raw = localStorage.getItem(EPASS_LOCAL_RECEIPTS_KEY);
    const map = raw ? JSON.parse(raw) : {};
    const key = `${formId}::${String(submission.registrationNumber).trim().toUpperCase()}`;
    map[key] = {
      registrationNumber: submission.registrationNumber,
      applicantName: submission.applicantName || "",
      mobileNumber: String(submission.mobileNumber || "").replace(/\D/g, ""),
      sectorName: submission.sectorName || "",
      unitName: submission.unitName || "",
      data: submission.data || {},
      savedAt: Date.now(),
    };
    localStorage.setItem(EPASS_LOCAL_RECEIPTS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function findLocalEPassReceipt(formId, registrationNumber, mobileNumber) {
  if (!formId || !registrationNumber || !mobileNumber) return null;
  try {
    const raw = localStorage.getItem(EPASS_LOCAL_RECEIPTS_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    const key = `${formId}::${String(registrationNumber).trim().toUpperCase()}`;
    const entry = map[key];
    if (!entry) return null;
    const inputDigits = String(mobileNumber).replace(/\D/g, "");
    const storedDigits = String(entry.mobileNumber || "").replace(/\D/g, "");
    if (!inputDigits || !storedDigits || inputDigits.slice(-10) !== storedDigits.slice(-10)) {
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}
