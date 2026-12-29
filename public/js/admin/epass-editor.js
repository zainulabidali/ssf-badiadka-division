import {
  EPASS_FONT_FAMILIES,
  createDefaultEPassConfig,
  normalizeEPassConfig,
  uploadEPassTemplate,
  deleteEPassTemplate,
  generateQrDataUrl,
  generateEPassPngBlob,
  resolveEPassElementValue,
  triggerBlobDownload,
} from "../services/epass-service.js";
import { esc, showToast } from "../core/ui.js";

/**
 * Mounts the Visual E-Pass Editor inside `containerEl`.
 * Mutates `state.ePassConfig` cleanly and notifies `onSaveTemplate` when Admin clicks "Save Template".
 */
export function mountEPassEditor(containerEl, { formState, getFormFields, onSaveTemplate }) {
  if (!containerEl) return;

  if (!formState.ePassConfig) {
    formState.ePassConfig = createDefaultEPassConfig();
  } else {
    formState.ePassConfig = normalizeEPassConfig(formState.ePassConfig);
  }

  let selectedElementId = formState.ePassConfig.elements[0]?.id || "participantName";
  let previewWithSampleData = true;
  let sampleQrDataUrl = "";
  let isUploading = false;

  const buildSampleSubmission = () => {
    const data = {};
    for (const f of getFormFields()) {
      if (["section_heading", "instructions", "file"].includes(f.type)) continue;
      if (Array.isArray(f.options) && f.options.length > 0) {
        data[f.id] = f.options[0];
      } else if (f.type === "phone") {
        data[f.id] = "9876543210";
      } else if (f.type === "email") {
        data[f.id] = "participant@example.com";
      } else if (f.type === "date") {
        data[f.id] = "2026-12-30";
      } else {
        data[f.id] = `Sample ${f.label || f.id}`;
      }
    }
    return {
      id: "SAMPLE-001",
      registrationNumber: "BDK-2026-A1B2C3",
      applicantName: "Muhammed Ashfaq K",
      sectorName: "Badiadka Sector",
      unitName: "Town Unit",
      data,
    };
  };

  const ensureSampleQr = async () => {
    if (sampleQrDataUrl) return sampleQrDataUrl;
    try {
      sampleQrDataUrl = await generateQrDataUrl("BDK-2026-A1B2C3", 180);
    } catch {
      sampleQrDataUrl = "";
    }
    return sampleQrDataUrl;
  };

  const getSelectedElement = () => {
    return (
      formState.ePassConfig.elements.find((e) => e.id === selectedElementId) ||
      formState.ePassConfig.elements[0]
    );
  };

  const updateCanvasFontScaling = () => {
    const canvas = containerEl.querySelector("#epass-visual-canvas");
    if (!canvas) return;
    const canvasW = canvas.clientWidth || 500;
    // 210mm PDF width = 595.276pt -> exact WYSIWYG scale factor
    const ptToPx = canvasW / 595.276;
    canvas.querySelectorAll(".epass-canvas-item[data-font-pt]").forEach((node) => {
      const pt = Number(node.dataset.fontPt || 14);
      node.style.fontSize = `${Math.max(7, pt * ptToPx).toFixed(2)}px`;
    });
  };

  const render = async () => {
    const cfg = formState.ePassConfig;
    const availableFormFields = getFormFields().filter(
      (f) => !["section_heading", "instructions", "file"].includes(f.type)
    );
    const sampleSub = buildSampleSubmission();
    const sampleForm = { title: formState.title || "Registration Event" };
    if (cfg.enabled && cfg.templateUrl) {
      await ensureSampleQr();
    }

    const sel = getSelectedElement();
    const aspectRatio = `${cfg.templateWidth || 1080} / ${cfg.templateHeight || 1528}`;

    containerEl.innerHTML = `
      <div class="card p-3 p-md-4 mt-4 border-primary-subtle">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 border-bottom pb-3 mb-3">
          <div>
            <h2 class="h5 fw-bold mb-1">E-Pass Customization (Optional)</h2>
            <p class="small text-muted mb-0">
              Enable custom PDF E-Pass generation with unique QR codes for this registration form only.
            </p>
          </div>
          <div class="form-check form-switch">
            <input class="form-check-input" type="checkbox" role="switch" id="epass-enable-toggle" ${cfg.enabled ? "checked" : ""} />
            <label class="form-check-label fw-semibold" for="epass-enable-toggle">
              ${cfg.enabled ? "E-Pass Enabled" : "Enable E-Pass"}
            </label>
          </div>
        </div>

        ${
          !cfg.enabled
            ? `<div class="small text-muted">E-Pass is disabled. This registration form works normally without generating passes.</div>`
            : `
          <!-- Step 1: Template Upload -->
          <div class="mb-4">
            <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
              <label class="form-label small fw-bold mb-0">1. E-Pass Background Template (PNG or JPG/JPEG, max 2 MB)</label>
              <div class="d-flex gap-2">
                <input type="file" class="d-none" id="epass-template-input" accept=".png,.jpg,.jpeg,image/png,image/jpeg" />
                ${
                  cfg.templateUrl
                    ? `
                  <button type="button" class="btn btn-sm btn-outline-primary" id="epass-replace-tpl-btn" ${isUploading ? "disabled" : ""}>Replace Template</button>
                  <button type="button" class="btn btn-sm btn-outline-danger" id="epass-remove-tpl-btn" ${isUploading ? "disabled" : ""}>Remove</button>
                `
                    : `
                  <button type="button" class="btn btn-sm btn-primary" id="epass-upload-tpl-btn" ${isUploading ? "disabled" : ""}>
                    ${isUploading ? "Uploading..." : "Upload Template"}
                  </button>
                `
                }
              </div>
            </div>
            ${
              !cfg.templateUrl
                ? `
              <div class="border border-dashed rounded p-4 text-center bg-light text-muted small">
                Upload a custom PNG or JPG/JPEG E-Pass design to open the Visual Drag-and-Drop Editor.
              </div>
            `
                : `
              <!-- Step 2: Visual Editor & Controls -->
              <div class="row g-3 mt-1">
                <!-- Visual Canvas Column -->
                <div class="col-12 col-xl-7">
                  <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                    <div class="small fw-bold">2. Visual Drag-and-Drop Layout Editor</div>
                    <div class="d-flex flex-wrap gap-2 align-items-center">
                      <div class="form-check form-switch mb-0">
                        <input class="form-check-input" type="checkbox" id="epass-sample-toggle" ${previewWithSampleData ? "checked" : ""} />
                        <label class="form-check-label small" for="epass-sample-toggle">Sample Data</label>
                      </div>
                      <button type="button" class="btn btn-sm btn-outline-secondary" id="epass-reset-btn">Reset Layout</button>
                      <button type="button" class="btn btn-sm btn-outline-primary" id="epass-preview-pdf-btn">Preview PNG</button>
                      <button type="button" class="btn btn-sm btn-success" id="epass-save-tpl-btn">Save Template</button>
                    </div>
                  </div>

                  <div class="border rounded bg-dark-subtle p-2 d-flex justify-content-center">
                    <div id="epass-visual-canvas"
                      style="position: relative; width: 100%; max-width: 540px; aspect-ratio: ${aspectRatio}; background-image: url('${esc(cfg.templateDataUrl || cfg.templateUrl)}'); background-size: 100% 100%; background-repeat: no-repeat; overflow: hidden; user-select: none; box-shadow: 0 4px 16px rgba(0,0,0,0.15); border-radius: 4px;">
                      ${cfg.elements
                        .filter((el) => el.visible !== false)
                        .map((el) => {
                          const isSelected = sel && el.id === sel.id;
                          const outline = isSelected
                            ? "2px solid #7c3aed"
                            : "1px dashed rgba(124, 58, 237, 0.45)";
                          const bg = isSelected ? "rgba(124, 58, 237, 0.08)" : "transparent";

                          if (el.sourceType === "qr") {
                            return `
                              <div class="epass-canvas-item" data-eid="${esc(el.id)}"
                                style="position: absolute; left: ${el.x}%; top: ${el.y}%; width: ${el.size}%; aspect-ratio: 1 / 1; cursor: move; touch-action: none; outline: ${outline}; background: ${bg}; box-sizing: border-box;">
                                ${
                                  sampleQrDataUrl
                                    ? `<img src="${sampleQrDataUrl}" alt="QR" draggable="false" style="width: 100%; height: 100%; display: block; pointer-events: none;" />`
                                    : `<div style="width:100%;height:100%;background:#fff;display:flex;align-items:center;justify-content:center;font-size:10px;">QR</div>`
                                }
                                ${
                                  isSelected
                                    ? `<div class="epass-resize-handle" data-eid="${esc(el.id)}" title="Drag to resize QR"
                                        style="position:absolute; right:-5px; bottom:-5px; width:12px; height:12px; background:#7c3aed; border:2px solid #fff; border-radius:2px; cursor:nwse-resize; touch-action:none;"></div>`
                                    : ""
                                }
                              </div>
                            `;
                          }

                          const textVal = previewWithSampleData
                            ? resolveEPassElementValue(el, sampleSub, sampleForm) || `[${el.label}]`
                            : `{${el.label}}`;

                          const transformX =
                            el.align === "center"
                              ? "translateX(-50%)"
                              : el.align === "right"
                                ? "translateX(-100%)"
                                : "none";
                          const fontStack =
                            el.fontFamily === "courier"
                              ? "'Courier New', Courier, monospace"
                              : el.fontFamily === "times"
                                ? "'Times New Roman', Times, serif"
                                : "Helvetica, Arial, sans-serif";

                          return `
                            <div class="epass-canvas-item" data-eid="${esc(el.id)}" data-font-pt="${el.fontSize}"
                              style="position: absolute; left: ${el.x}%; top: ${el.y}%; max-width: ${el.maxWidth || 60}%; width: max-content; transform: ${transformX}; text-align: ${el.align}; color: ${esc(el.color)}; font-family: ${fontStack}; font-weight: ${el.fontWeight}; line-height: 1.2; white-space: normal; word-break: break-word; cursor: move; touch-action: none; outline: ${outline}; background: ${bg}; padding: 1px 3px; border-radius: 2px;">
                              ${esc(textVal)}
                            </div>
                          `;
                        })
                        .join("")}
                    </div>
                  </div>
                  <div class="form-text mt-1">
                    Tip: Drag any element directly on the template. Coordinates are saved as percentages so desktop, mobile, and PDF output stay aligned.
                  </div>
                </div>

                <!-- Element List & Inspector Column -->
                <div class="col-12 col-xl-5">
                  <div class="border rounded p-3 bg-light mb-3">
                    <div class="small fw-bold mb-2">Elements on E-Pass</div>
                    <div class="d-flex flex-wrap gap-1 mb-2" id="epass-elements-pills">
                      ${cfg.elements
                        .map(
                          (el) => `
                        <button type="button" class="btn btn-sm ${sel && sel.id === el.id ? "btn-primary" : el.visible !== false ? "btn-outline-dark" : "btn-outline-secondary opacity-50"} epass-select-el" data-eid="${esc(el.id)}">
                          ${esc(el.label)}${el.visible === false ? " (Hidden)" : ""}
                        </button>
                      `
                        )
                        .join("")}
                    </div>

                    ${
                      availableFormFields.length > 0
                        ? `
                      <div class="mt-2 pt-2 border-top">
                        <div class="small fw-semibold mb-1">Add / Toggle Form Fields on E-Pass:</div>
                        <div class="d-flex flex-wrap gap-1">
                          ${availableFormFields
                            .map((f) => {
                              const exists = cfg.elements.some(
                                (el) => el.sourceType === "field" && el.sourceKey === f.id
                              );
                              return `
                              <button type="button" class="btn btn-xs btn-sm py-0 px-2 ${exists ? "btn-success" : "btn-outline-secondary"} epass-toggle-field" data-fid="${esc(f.id)}" data-flabel="${esc(f.label)}">
                                ${exists ? "✓ " : "+ "}${esc(f.label)}
                              </button>
                            `;
                            })
                            .join("")}
                        </div>
                      </div>
                    `
                        : ""
                    }
                  </div>

                  ${
                    sel
                      ? `
                    <div class="border rounded p-3 bg-white">
                      <div class="d-flex justify-content-between align-items-center mb-2 pb-2 border-bottom">
                        <strong class="small">${esc(sel.label)} Settings</strong>
                        <div class="form-check form-switch mb-0">
                          <input class="form-check-input" type="checkbox" id="ep-el-visible" ${sel.visible !== false ? "checked" : ""} />
                          <label class="form-check-label small" for="ep-el-visible">Visible</label>
                        </div>
                      </div>

                      <div class="row g-2">
                        <div class="col-6">
                          <label class="form-label small mb-1">X Position (%)</label>
                          <input type="number" class="form-control form-control-sm" id="ep-el-x" min="0" max="100" step="0.5" value="${sel.x}" />
                        </div>
                        <div class="col-6">
                          <label class="form-label small mb-1">Y Position (%)</label>
                          <input type="number" class="form-control form-control-sm" id="ep-el-y" min="0" max="100" step="0.5" value="${sel.y}" />
                        </div>

                        ${
                          sel.sourceType === "qr"
                            ? `
                          <div class="col-12">
                            <label class="form-label small mb-1">QR Code Size (% of width): <span id="ep-qr-size-val">${sel.size}%</span></label>
                            <input type="range" class="form-range" id="ep-el-size" min="8" max="50" step="1" value="${sel.size}" />
                          </div>
                        `
                            : `
                          <div class="col-6">
                            <label class="form-label small mb-1">Font Size (pt)</label>
                            <input type="number" class="form-control form-control-sm" id="ep-el-fontsize" min="6" max="72" step="1" value="${sel.fontSize}" />
                          </div>
                          <div class="col-6">
                            <label class="form-label small mb-1">Max Width (%)</label>
                            <input type="number" class="form-control form-control-sm" id="ep-el-maxwidth" min="15" max="100" step="1" value="${sel.maxWidth || 60}" />
                          </div>
                          <div class="col-6">
                            <label class="form-label small mb-1">Font Family</label>
                            <select class="form-select form-select-sm" id="ep-el-fontfamily">
                              ${EPASS_FONT_FAMILIES.map(
                                (ff) =>
                                  `<option value="${ff.value}" ${sel.fontFamily === ff.value ? "selected" : ""}>${ff.label}</option>`
                              ).join("")}
                            </select>
                          </div>
                          <div class="col-6">
                            <label class="form-label small mb-1">Font Weight</label>
                            <select class="form-select form-select-sm" id="ep-el-fontweight">
                              <option value="normal" ${sel.fontWeight === "normal" ? "selected" : ""}>Normal</option>
                              <option value="bold" ${sel.fontWeight === "bold" ? "selected" : ""}>Bold</option>
                            </select>
                          </div>
                          <div class="col-6">
                            <label class="form-label small mb-1">Alignment</label>
                            <select class="form-select form-select-sm" id="ep-el-align">
                              <option value="left" ${sel.align === "left" ? "selected" : ""}>Left</option>
                              <option value="center" ${sel.align === "center" ? "selected" : ""}>Center</option>
                              <option value="right" ${sel.align === "right" ? "selected" : ""}>Right</option>
                            </select>
                          </div>
                          <div class="col-6">
                            <label class="form-label small mb-1">Text Color</label>
                            <input type="color" class="form-control form-control-color form-control-sm w-100" id="ep-el-color" value="${esc(sel.color || "#111827")}" />
                          </div>
                        `
                        }
                      </div>
                    </div>
                  `
                      : ""
                  }
                </div>
              </div>
            `
            }
          </div>
        `
        }
      </div>
    `;

    updateCanvasFontScaling();
    bindEvents();
  };

  const bindEvents = () => {
    const cfg = formState.ePassConfig;

    containerEl.querySelector("#epass-enable-toggle")?.addEventListener("change", (e) => {
      cfg.enabled = e.target.checked;
      render();
    });

    const fileInput = containerEl.querySelector("#epass-template-input");
    containerEl.querySelector("#epass-upload-tpl-btn")?.addEventListener("click", () => fileInput?.click());
    containerEl.querySelector("#epass-replace-tpl-btn")?.addEventListener("click", () => fileInput?.click());

    fileInput?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      isUploading = true;
      render();
      try {
        const oldPath = cfg.templatePath;
        const uploaded = await uploadEPassTemplate(formState.id, file);
        cfg.templateUrl = uploaded.templateUrl;
        cfg.templatePath = uploaded.templatePath;
        cfg.templateDataUrl = uploaded.templateDataUrl || "";
        cfg.templateWidth = uploaded.templateWidth;
        cfg.templateHeight = uploaded.templateHeight;
        if (oldPath && oldPath !== uploaded.templatePath) {
          await deleteEPassTemplate(oldPath);
        }
        showToast("E-Pass template uploaded.");
      } catch (err) {
        showToast(err.message || "Template upload failed.", "error");
      } finally {
        isUploading = false;
        render();
      }
    });

    containerEl.querySelector("#epass-remove-tpl-btn")?.addEventListener("click", async () => {
      if (!confirm("Remove the current E-Pass template background?")) return;
      const oldPath = cfg.templatePath;
      cfg.templateUrl = "";
      cfg.templatePath = "";
      cfg.templateDataUrl = "";
      if (oldPath) await deleteEPassTemplate(oldPath);
      render();
    });

    containerEl.querySelector("#epass-sample-toggle")?.addEventListener("change", (e) => {
      previewWithSampleData = e.target.checked;
      render();
    });

    containerEl.querySelector("#epass-reset-btn")?.addEventListener("click", () => {
      if (!confirm("Reset all E-Pass element positions and styles to default?")) return;
      const defaults = createDefaultEPassConfig();
      cfg.elements = defaults.elements;
      selectedElementId = cfg.elements[0].id;
      render();
    });

    containerEl.querySelector("#epass-preview-pdf-btn")?.addEventListener("click", async (e) => {
      const btn = e.target;
      btn.disabled = true;
      btn.textContent = "Generating...";
      try {
        const sampleSub = buildSampleSubmission();
        const blob = await generateEPassPngBlob(cfg, sampleSub, {
          title: formState.title || "Sample Registration",
        });
        triggerBlobDownload(blob, "sample-epass-preview.png");
        showToast("Sample E-Pass PNG downloaded.");
      } catch (err) {
        showToast(err.message || "Failed to generate preview PNG.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = "Preview PNG";
      }
    });

    containerEl.querySelector("#epass-save-tpl-btn")?.addEventListener("click", async () => {
      if (typeof onSaveTemplate === "function") {
        await onSaveTemplate();
      } else {
        showToast("E-Pass layout updated. Click Save Draft or Publish Form to persist.");
      }
    });

    // Element selection
    containerEl.querySelectorAll(".epass-select-el").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedElementId = btn.dataset.eid;
        render();
      });
    });

    // Toggle custom form field on E-Pass
    containerEl.querySelectorAll(".epass-toggle-field").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fid = btn.dataset.fid;
        const flabel = btn.dataset.flabel;
        const existingIdx = cfg.elements.findIndex(
          (el) => el.sourceType === "field" && el.sourceKey === fid
        );
        if (existingIdx !== -1) {
          cfg.elements.splice(existingIdx, 1);
          if (selectedElementId === `field_${fid}`) {
            selectedElementId = cfg.elements[0]?.id || "participantName";
          }
        } else {
          const newEl = {
            id: `field_${fid}`,
            label: flabel || fid,
            sourceType: "field",
            sourceKey: fid,
            visible: true,
            x: 50,
            y: 35,
            maxWidth: 60,
            fontSize: 12,
            fontFamily: "helvetica",
            fontWeight: "normal",
            color: "#111827",
            align: "center",
          };
          cfg.elements.push(newEl);
          selectedElementId = newEl.id;
        }
        render();
      });
    });

    // Inspector inputs
    const sel = getSelectedElement();
    if (sel) {
      containerEl.querySelector("#ep-el-visible")?.addEventListener("change", (e) => {
        sel.visible = e.target.checked;
        render();
      });
      containerEl.querySelector("#ep-el-x")?.addEventListener("input", (e) => {
        sel.x = Math.min(100, Math.max(0, Number(e.target.value) || 0));
        const item = containerEl.querySelector(`.epass-canvas-item[data-eid="${sel.id}"]`);
        if (item) item.style.left = `${sel.x}%`;
      });
      containerEl.querySelector("#ep-el-y")?.addEventListener("input", (e) => {
        sel.y = Math.min(100, Math.max(0, Number(e.target.value) || 0));
        const item = containerEl.querySelector(`.epass-canvas-item[data-eid="${sel.id}"]`);
        if (item) item.style.top = `${sel.y}%`;
      });
      containerEl.querySelector("#ep-el-size")?.addEventListener("input", (e) => {
        sel.size = Math.min(60, Math.max(5, Number(e.target.value) || 20));
        const lbl = containerEl.querySelector("#ep-qr-size-val");
        if (lbl) lbl.textContent = `${sel.size}%`;
        const item = containerEl.querySelector(`.epass-canvas-item[data-eid="${sel.id}"]`);
        if (item) item.style.width = `${sel.size}%`;
      });
      containerEl.querySelector("#ep-el-fontsize")?.addEventListener("input", (e) => {
        sel.fontSize = Math.min(72, Math.max(6, Number(e.target.value) || 12));
        const item = containerEl.querySelector(`.epass-canvas-item[data-eid="${sel.id}"]`);
        if (item) {
          item.dataset.fontPt = String(sel.fontSize);
          updateCanvasFontScaling();
        }
      });
      containerEl.querySelector("#ep-el-maxwidth")?.addEventListener("input", (e) => {
        sel.maxWidth = Math.min(100, Math.max(10, Number(e.target.value) || 60));
        const item = containerEl.querySelector(`.epass-canvas-item[data-eid="${sel.id}"]`);
        if (item) item.style.maxWidth = `${sel.maxWidth}%`;
      });
      containerEl.querySelector("#ep-el-fontfamily")?.addEventListener("change", (e) => {
        sel.fontFamily = e.target.value;
        render();
      });
      containerEl.querySelector("#ep-el-fontweight")?.addEventListener("change", (e) => {
        sel.fontWeight = e.target.value;
        render();
      });
      containerEl.querySelector("#ep-el-align")?.addEventListener("change", (e) => {
        sel.align = e.target.value;
        render();
      });
      containerEl.querySelector("#ep-el-color")?.addEventListener("input", (e) => {
        sel.color = e.target.value;
        const item = containerEl.querySelector(`.epass-canvas-item[data-eid="${sel.id}"]`);
        if (item) item.style.color = sel.color;
      });
    }

    // Pointer-events drag & drop + QR resize (works on desktop mouse & mobile touch)
    const canvas = containerEl.querySelector("#epass-visual-canvas");
    if (canvas) {
      canvas.querySelectorAll(".epass-canvas-item").forEach((itemNode) => {
        itemNode.addEventListener("pointerdown", (ev) => {
          if (ev.target.classList.contains("epass-resize-handle")) return;
          ev.preventDefault();
          const eid = itemNode.dataset.eid;
          const elObj = cfg.elements.find((x) => x.id === eid);
          if (!elObj) return;

          if (selectedElementId !== eid) {
            selectedElementId = eid;
          }

          const rect = canvas.getBoundingClientRect();
          const startClientX = ev.clientX;
          const startClientY = ev.clientY;
          const origX = elObj.x;
          const origY = elObj.y;
          let moved = false;

          itemNode.setPointerCapture(ev.pointerId);

          const onMove = (moveEv) => {
            const dxPct = ((moveEv.clientX - startClientX) / rect.width) * 100;
            const dyPct = ((moveEv.clientY - startClientY) / rect.height) * 100;
            if (Math.abs(dxPct) > 0.2 || Math.abs(dyPct) > 0.2) moved = true;

            elObj.x = Number(Math.min(100, Math.max(0, origX + dxPct)).toFixed(1));
            elObj.y = Number(Math.min(100, Math.max(0, origY + dyPct)).toFixed(1));
            itemNode.style.left = `${elObj.x}%`;
            itemNode.style.top = `${elObj.y}%`;

            const xInput = containerEl.querySelector("#ep-el-x");
            const yInput = containerEl.querySelector("#ep-el-y");
            if (xInput && selectedElementId === eid) xInput.value = elObj.x;
            if (yInput && selectedElementId === eid) yInput.value = elObj.y;
          };

          const onUp = () => {
            itemNode.removeEventListener("pointermove", onMove);
            itemNode.removeEventListener("pointerup", onUp);
            itemNode.removeEventListener("pointercancel", onUp);
            if (!moved || selectedElementId === eid) {
              render();
            }
          };

          itemNode.addEventListener("pointermove", onMove);
          itemNode.addEventListener("pointerup", onUp);
          itemNode.addEventListener("pointercancel", onUp);
        });
      });

      canvas.querySelectorAll(".epass-resize-handle").forEach((handle) => {
        handle.addEventListener("pointerdown", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const eid = handle.dataset.eid;
          const elObj = cfg.elements.find((x) => x.id === eid);
          if (!elObj) return;

          const rect = canvas.getBoundingClientRect();
          const startX = ev.clientX;
          const origSize = elObj.size || 20;
          const itemNode = canvas.querySelector(`.epass-canvas-item[data-eid="${eid}"]`);
          handle.setPointerCapture(ev.pointerId);

          const onMove = (moveEv) => {
            const dxPct = ((moveEv.clientX - startX) / rect.width) * 100;
            elObj.size = Number(Math.min(50, Math.max(8, origSize + dxPct)).toFixed(1));
            if (itemNode) itemNode.style.width = `${elObj.size}%`;
            const sizeRange = containerEl.querySelector("#ep-el-size");
            const sizeVal = containerEl.querySelector("#ep-qr-size-val");
            if (sizeRange) sizeRange.value = elObj.size;
            if (sizeVal) sizeVal.textContent = `${elObj.size}%`;
          };

          const onUp = () => {
            handle.removeEventListener("pointermove", onMove);
            handle.removeEventListener("pointerup", onUp);
            handle.removeEventListener("pointercancel", onUp);
          };

          handle.addEventListener("pointermove", onMove);
          handle.addEventListener("pointerup", onUp);
          handle.addEventListener("pointercancel", onUp);
        });
      });
    }
  };

  render();
}
