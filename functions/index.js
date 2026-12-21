const { submitRegistration } = require("./src/submit-registration");
const { adminSubmissionAction, syncFormAggregates, writeAuditLog } = require("./src/admin-actions");
const { exportSubmissions } = require("./src/export-data");
const {
  manageAdminRole,
  createDivisionAdmin,
  updateDivisionAdmin,
  resetDivisionAdminPassword,
  deleteDivisionAdmin,
} = require("./src/auth-roles");

exports.submitRegistration = submitRegistration;
exports.adminSubmissionAction = adminSubmissionAction;
exports.syncFormAggregates = syncFormAggregates;
exports.writeAuditLog = writeAuditLog;
exports.exportSubmissions = exportSubmissions;
exports.manageAdminRole = manageAdminRole;
exports.createDivisionAdmin = createDivisionAdmin;
exports.updateDivisionAdmin = updateDivisionAdmin;
exports.resetDivisionAdminPassword = resetDivisionAdminPassword;
exports.deleteDivisionAdmin = deleteDivisionAdmin;
