const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizePhone,
  isValidEmail,
  validateSubmissionPayload,
} = require("../functions/src/validation");

const sampleForm = {
  id: "form1",
  status: "published",
  scopeType: "selected_sectors",
  allowedSectorIds: ["sec1"],
  allowedUnitIds: [],
  fields: [
    { id: "full_name", type: "short_text", label: "Full Name", required: true, visible: true },
    { id: "mobile", type: "phone", label: "Mobile Number", required: true, visible: true },
    { id: "email", type: "email", label: "Email", required: false, visible: true },
    {
      id: "class_name",
      type: "dropdown",
      label: "Class",
      required: true,
      options: ["Class 10", "Plus One", "Plus Two"],
      visible: true,
    },
    {
      id: "hostel_note",
      type: "short_text",
      label: "Hostel Note",
      required: true,
      visible: true,
      conditional: { fieldId: "class_name", value: "Plus Two" },
    },
  ],
};

const activeSector = { id: "sec1", name: "Badiyadukka", active: true };
const inactiveSector = { id: "sec2", name: "Other", active: false };
const activeUnit = { id: "unit1", name: "Town Unit", sectorId: "sec1", active: true };
const wrongSectorUnit = { id: "unit2", name: "Wrong Unit", sectorId: "sec2", active: true };

test("normalizePhone strips non-digits", () => {
  assert.equal(normalizePhone("+91 98765-43210"), "919876543210");
});

test("isValidEmail validates email format", () => {
  assert.equal(isValidEmail("user@example.com"), true);
  assert.equal(isValidEmail("invalid-email"), false);
});

test("validateSubmissionPayload accepts valid payload and extracts indexed fields", () => {
  const res = validateSubmissionPayload(
    sampleForm,
    {
      data: {
        full_name: "Ahmed Ali",
        mobile: "9876543210",
        email: "AHMED@Example.com",
        class_name: "Class 10",
      },
    },
    activeSector,
    activeUnit
  );
  assert.equal(res.valid, true);
  assert.equal(res.applicantName, "Ahmed Ali");
  assert.equal(res.applicantNameLower, "ahmed ali");
  assert.equal(res.mobileNumber, "9876543210");
  assert.equal(res.classFilterValue, "Class 10");
  assert.equal(res.sanitizedData.email, "ahmed@example.com");
});

test("validateSubmissionPayload enforces conditional required field when condition matches", () => {
  const res = validateSubmissionPayload(
    sampleForm,
    {
      data: {
        full_name: "Ahmed Ali",
        mobile: "9876543210",
        class_name: "Plus Two",
      },
    },
    activeSector,
    activeUnit
  );
  assert.equal(res.valid, false);
  assert.match(res.errors[0], /Hostel Note is required/);
});

test("validateSubmissionPayload rejects inactive sector or mismatched unit", () => {
  const res1 = validateSubmissionPayload(
    sampleForm,
    { data: { full_name: "A", mobile: "9876543210", class_name: "Class 10" } },
    inactiveSector,
    activeUnit
  );
  assert.equal(res1.valid, false);

  const res2 = validateSubmissionPayload(
    sampleForm,
    { data: { full_name: "A", mobile: "9876543210", class_name: "Class 10" } },
    activeSector,
    wrongSectorUnit
  );
  assert.equal(res2.valid, false);
});

test("validateSubmissionPayload rejects disallowed sector in selected_sectors scope", () => {
  const otherSector = { id: "sec3", name: "Permitted? No", active: true };
  const otherUnit = { id: "u3", name: "U3", sectorId: "sec3", active: true };
  const res = validateSubmissionPayload(
    sampleForm,
    { data: { full_name: "A", mobile: "9876543210", class_name: "Class 10" } },
    otherSector,
    otherUnit
  );
  assert.equal(res.valid, false);
  assert.match(res.errors[0], /not permitted/);
});
