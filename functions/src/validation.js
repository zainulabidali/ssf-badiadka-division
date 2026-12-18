/**
 * Shared server-side validation for dynamic registration forms.
 * Used by submitRegistration Cloud Function and unit tests.
 */

function normalizePhone(val) {
  return String(val || "").replace(/\D/g, "");
}

function isValidEmail(val) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(val || "").trim());
}

function isFieldConditionallyVisible(field, data) {
  if (field.visible === false) return false;
  if (!field.conditional || !field.conditional.fieldId) return true;
  const targetVal = data[field.conditional.fieldId];
  const expected = field.conditional.value;
  if (Array.isArray(targetVal)) {
    return targetVal.includes(expected);
  }
  return String(targetVal ?? "") === String(expected ?? "");
}

function validateSubmissionPayload(form, payload, sectorDoc, unitDoc) {
  const errors = [];

  if (!form || form.status !== "published") {
    errors.push("This registration form is not currently accepting submissions.");
    return { valid: false, errors };
  }

  if (!sectorDoc || !sectorDoc.active) {
    errors.push("Selected Sector is invalid or inactive.");
  }
  if (!unitDoc || !unitDoc.active) {
    errors.push("Selected Unit is invalid or inactive.");
  }
  if (sectorDoc && unitDoc && unitDoc.sectorId !== sectorDoc.id) {
    errors.push("Selected Unit does not belong to the selected Sector.");
  }

  // Scope validation
  if (form.scopeType === "selected_sectors") {
    const allowed = Array.isArray(form.allowedSectorIds) ? form.allowedSectorIds : [];
    if (!sectorDoc || !allowed.includes(sectorDoc.id)) {
      errors.push("Selected Sector is not permitted for this registration.");
    }
  } else if (form.scopeType === "selected_units") {
    const allowed = Array.isArray(form.allowedUnitIds) ? form.allowedUnitIds : [];
    if (!unitDoc || !allowed.includes(unitDoc.id)) {
      errors.push("Selected Unit is not permitted for this registration.");
    }
  }

  const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
  const fields = Array.isArray(form.fields) ? form.fields : [];
  const sanitizedData = {};

  let applicantName = "";
  let mobileNumber = "";
  let classFilterValue = null;

  for (const field of fields) {
    if (["section_heading", "instructions"].includes(field.type)) {
      continue;
    }
    if (!isFieldConditionallyVisible(field, data)) {
      continue;
    }

    const rawVal = data[field.id];
    const label = field.label || field.id;
    const isEmpty =
      rawVal === undefined ||
      rawVal === null ||
      (typeof rawVal === "string" && rawVal.trim() === "") ||
      (Array.isArray(rawVal) && rawVal.length === 0);

    if (field.required && isEmpty) {
      errors.push(`${label} is required.`);
      continue;
    }

    if (isEmpty) {
      sanitizedData[field.id] = field.type === "checkboxes" ? [] : "";
      continue;
    }

    const strVal = typeof rawVal === "string" ? rawVal.trim() : rawVal;
    const rules = field.validation || {};

    switch (field.type) {
      case "short_text":
      case "long_text": {
        const text = String(strVal);
        if (rules.minLength && text.length < Number(rules.minLength)) {
          errors.push(`${label} must be at least ${rules.minLength} characters.`);
        }
        if (rules.maxLength && text.length > Number(rules.maxLength)) {
          errors.push(`${label} must be at most ${rules.maxLength} characters.`);
        }
        if (rules.pattern) {
          try {
            const re = new RegExp(rules.pattern);
            if (!re.test(text)) {
              errors.push(`${label} format is invalid.`);
            }
          } catch (_) {
            // Ignore malformed admin regex
          }
        }
        sanitizedData[field.id] = text;
        if (!applicantName && /name/i.test(label)) {
          applicantName = text;
        }
        if (!classFilterValue && /^(class|grade|category)$/i.test(label.trim())) {
          classFilterValue = text;
        }
        break;
      }
      case "phone": {
        const digits = normalizePhone(strVal);
        if (digits.length < 10 || digits.length > 15) {
          errors.push(`${label} must be a valid phone number (10-15 digits).`);
        }
        sanitizedData[field.id] = digits;
        if (!mobileNumber) {
          mobileNumber = digits;
        }
        break;
      }
      case "email": {
        const email = String(strVal);
        if (!isValidEmail(email)) {
          errors.push(`${label} must be a valid email address.`);
        }
        sanitizedData[field.id] = email.toLowerCase();
        break;
      }
      case "number": {
        const num = Number(strVal);
        if (Number.isNaN(num)) {
          errors.push(`${label} must be a valid number.`);
        } else {
          if (rules.min !== undefined && rules.min !== "" && num < Number(rules.min)) {
            errors.push(`${label} must be at least ${rules.min}.`);
          }
          if (rules.max !== undefined && rules.max !== "" && num > Number(rules.max)) {
            errors.push(`${label} must be at most ${rules.max}.`);
          }
        }
        sanitizedData[field.id] = num;
        break;
      }
      case "dropdown":
      case "radio": {
        const opts = Array.isArray(field.options) ? field.options.map(String) : [];
        const valStr = String(strVal);
        if (opts.length > 0 && !opts.includes(valStr)) {
          errors.push(`${label} has an invalid selection.`);
        }
        sanitizedData[field.id] = valStr;
        if (!classFilterValue && /^(class|grade|category)$/i.test(label.trim())) {
          classFilterValue = valStr;
        }
        break;
      }
      case "checkboxes": {
        const selected = Array.isArray(rawVal) ? rawVal.map(String) : [String(rawVal)];
        const opts = Array.isArray(field.options) ? field.options.map(String) : [];
        if (opts.length > 0 && selected.some((s) => !opts.includes(s))) {
          errors.push(`${label} contains an invalid option.`);
        }
        sanitizedData[field.id] = selected;
        break;
      }
      case "date": {
        const dateStr = String(strVal);
        if (Number.isNaN(Date.parse(dateStr))) {
          errors.push(`${label} must be a valid date.`);
        } else {
          if (rules.minDate && dateStr < rules.minDate) {
            errors.push(`${label} must be on or after ${rules.minDate}.`);
          }
          if (rules.maxDate && dateStr > rules.maxDate) {
            errors.push(`${label} must be on or before ${rules.maxDate}.`);
          }
        }
        sanitizedData[field.id] = dateStr;
        break;
      }
      case "file": {
        if (typeof rawVal === "object" && rawVal.path) {
          sanitizedData[field.id] = {
            name: String(rawVal.name || "file"),
            path: String(rawVal.path),
            url: String(rawVal.url || ""),
            size: Number(rawVal.size || 0),
          };
        } else {
          sanitizedData[field.id] = String(strVal);
        }
        break;
      }
      default:
        sanitizedData[field.id] = strVal;
    }
  }

  // Fallback extraction if explicit name/mobile fields weren't matched by label
  if (!applicantName) {
    applicantName = String(payload?.applicantName || "").trim() || "Applicant";
  }
  if (!mobileNumber) {
    mobileNumber = normalizePhone(payload?.mobileNumber || "");
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitizedData,
    applicantName,
    applicantNameLower: applicantName.toLowerCase(),
    mobileNumber,
    classFilterValue,
  };
}

module.exports = {
  normalizePhone,
  isValidEmail,
  isFieldConditionallyVisible,
  validateSubmissionPayload,
};
