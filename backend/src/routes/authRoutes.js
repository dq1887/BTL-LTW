const express = require("express");
const router = express.Router();
const {
  login,
  changePassword,
  getLoginHistory,
} = require("../controllers/authController");
const { protect } = require("../middleware/authMiddleware");

router.post("/login", login);

router.put("/change-password", protect, changePassword);
router.get("/login-history", protect, getLoginHistory);

module.exports = router;
