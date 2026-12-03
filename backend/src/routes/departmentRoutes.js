const express = require("express");
const router = express.Router();
const { protect, authorize } = require("../middleware/authMiddleware");
const {
  getDepartments,
  getDepartmentById,
  getDepartmentEmployees,
  createDepartment,
  updateDepartment,
  deleteDepartment,
} = require("../controllers/departmentController");

router.use(protect);

router
  .route("/")
  .get(getDepartments)
  .post(authorize("admin_hr", "manager"), createDepartment);

router.get("/:id/employees", getDepartmentEmployees);

router
  .route("/:id")
  .get(getDepartmentById)
  .patch(authorize("admin_hr", "manager"), updateDepartment)
  .delete(authorize("admin_hr", "manager"), deleteDepartment);

module.exports = router;
