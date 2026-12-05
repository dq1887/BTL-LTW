const express = require("express");
const router = express.Router();
const { protect, authorize } = require("../middleware/authMiddleware");

const {
  checkIn,
  checkOut,
  getAttendances,
  getDashboardStats,
  updateAttendance,
  deleteAttendance,
  resetAllAttendancesAPI,
} = require("../controllers/attendanceController");

router.delete("/reset-all", protect, authorize("admin_hr"), resetAllAttendancesAPI);

router.post("/check-in", protect, checkIn);
router.post("/check-out", protect, checkOut);
router.post("/:id/check-out", protect, checkOut);
router.get("/", protect, getAttendances);
router.get("/dashboard-stats", protect, getDashboardStats);
router.patch("/:id", protect, updateAttendance);
router.delete("/:id", protect, deleteAttendance);

module.exports = router;
