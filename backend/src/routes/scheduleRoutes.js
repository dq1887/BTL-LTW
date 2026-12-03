const express = require("express");
const router = express.Router();
const {
  getSchedules,
  createSchedule,
  updateSchedule,
  deleteSchedule,
  publishSchedule,
  autoGenerateSchedules,
} = require("../controllers/scheduleController");
const requireAdminHr = require("../middleware/requireAdminHr");

const requireLogin = requireAdminHr.allow();

router.get("/", requireLogin, getSchedules);

router.post("/", requireAdminHr, createSchedule);
router.post("/auto-generate", requireAdminHr, autoGenerateSchedules);
router.patch("/:id", requireAdminHr, updateSchedule);
router.delete("/:id", requireAdminHr, deleteSchedule);
router.post("/:id/publish", requireAdminHr, publishSchedule);

module.exports = router;
