const express = require("express");
const router = express.Router();
const { protect, authorize } = require("../middleware/authMiddleware");
const {
  getEmployees,
  getEmployeeById,
  createEmployee,
  updateEmployee,
  transferDepartment,
  deleteEmployee,
  restoreEmployee,
} = require("../controllers/employeeController");

router.use(protect);

router
  .route("/")
  .get(getEmployees)
  .post(authorize("admin_hr", "manager"), createEmployee);

router
  .route("/:id")
  .get(getEmployeeById)
  .patch(authorize("admin_hr", "manager"), updateEmployee)
  .delete(authorize("admin_hr", "manager"), deleteEmployee);

router.patch(
  "/:id/transfer",
  authorize("admin_hr", "manager"),
  transferDepartment,
);

router.patch(
  "/:id/restore",
  authorize("admin_hr", "manager"),
  restoreEmployee,
);

module.exports = router;
