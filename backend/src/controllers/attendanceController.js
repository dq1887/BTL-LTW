const Employee = require("../models/Employee");
const Attendance = require("../models/Attendance");
const Schedule = require("../models/Schedule");
const Department = require("../models/Department");
const LeaveRequest = require("../models/LeaveRequest");
const AppError = require("../utils/appError");
const catchAsync = require("../utils/catchAsync");
const { recalcPayroll } = require("../utils/payrollHelper");

const VN_TIMEZONE = "Asia/Ho_Chi_Minh";

const getTodayVN = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: VN_TIMEZONE });

const buildShiftDateTime = (workDate, timeStr) => {
  const [hours, minutes] = String(timeStr || "08:00")
    .split(":")
    .map((n) => String(Number(n)).padStart(2, "0"));
  return new Date(`${workDate}T${hours}:${minutes}:00.000+07:00`);
};

const combineDateAndTimeVN = (workDate, timeStr) => {
  const [hours, minutes] = String(timeStr || "00:00")
    .split(":")
    .map((n) => String(Number(n) || 0).padStart(2, "0"));
  return new Date(`${workDate}T${hours}:${minutes}:00.000+07:00`);
};

const extractTimeVN = (dateInput) => {
  if (!dateInput) return "";
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: VN_TIMEZONE,
  });
};

const findApprovedLeaveForDate = async (employeeId, workDate) => {
  if (!employeeId || !workDate) return null;
  return LeaveRequest.findOne({
    employeeId,
    status: "approved",
    startDate: { $lte: workDate },
    endDate: { $gte: workDate },
    $or: [
      { scheduledDates: workDate },
      { scheduledDates: { $size: 0 } },
      { scheduledDates: { $exists: false } },
    ],
  }).lean();
};

// Tính trọn thời gian từ lúc vào đến lúc ra, kể cả khi đã qua ngày khác
const getWorkedRange = (inTime, outTime) => {
  const startMs = new Date(inTime).getTime();
  const endMs = Math.max(startMs, new Date(outTime).getTime());
  return { startMs, endMs, minutes: Math.round((endMs - startMs) / 60000) };
};

const calculateAttendanceMetrics = (
  inTime,
  outTime,
  workDate,
  shiftStartStr,
  shiftEndStr,
  existingWorkCreditToday = 0,
) => {
  const round2 = (n) => Math.round(n * 100) / 100;
  const {
    startMs,
    endMs,
    minutes: totalMinutes,
  } = getWorkedRange(inTime, outTime);

  const hasPublishedSchedule = Boolean(shiftStartStr && shiftEndStr);
  let standardMinutes = 0;
  let overtimeMinutes = totalMinutes;
  let shiftTotalMins = 0;

  if (hasPublishedSchedule) {
    const shiftStart = buildShiftDateTime(workDate, shiftStartStr);
    const shiftEnd = buildShiftDateTime(workDate, shiftEndStr);

    if (shiftEnd <= shiftStart) {
      shiftEnd.setDate(shiftEnd.getDate() + 1);
    }

    const shiftStartMs = shiftStart.getTime();
    const shiftEndMs = shiftEnd.getTime();
    shiftTotalMins = Math.round((shiftEndMs - shiftStartMs) / 60000);

    const overlapStart = Math.max(startMs, shiftStartMs);
    const overlapEnd = Math.min(endMs, shiftEndMs);
    if (overlapEnd > overlapStart) {
      standardMinutes = Math.round((overlapEnd - overlapStart) / 60000);
    }

    overtimeMinutes = Math.max(0, totalMinutes - standardMinutes);
  }

  let workCredit = 0;
  if (shiftTotalMins > 0 && standardMinutes > 0) {
    const rawCredit =
      standardMinutes >= shiftTotalMins
        ? 1
        : round2(standardMinutes / shiftTotalMins);
    const remaining = Math.max(0, round2(1 - existingWorkCreditToday));
    workCredit = round2(Math.min(rawCredit, remaining));
  }
  const overtimeCredit = Math.floor(overtimeMinutes / 60);

  return {
    totalMinutes,
    standardMinutes,
    overtimeMinutes,
    hasPublishedSchedule,
    workCredit,
    overtimeCredit,
  };
};

// So sánh theo phút vì giao diện chỉ nhập và hiển thị đến phút
const toMinute = (dateInput) =>
  Math.floor(new Date(dateInput).getTime() / 60000);

// Tìm ca khác của cùng nhân viên bị trùng thời gian.
// outTime = null nghĩa là ca chưa Tan ca (chưa có điểm kết thúc).
// Ca sau được phép bắt đầu đúng phút ca trước kết thúc.
const findOverlappingShift = async (employeeId, inTime, outTime, excludeId) => {
  const filter = { employeeId, checkInAt: { $ne: null } };
  if (excludeId) filter._id = { $ne: excludeId };
  const others = await Attendance.find(filter).lean();

  const start = toMinute(inTime);
  const end = outTime ? toMinute(outTime) : Infinity;

  return others.find((other) => {
    const otherStart = toMinute(other.checkInAt);
    const otherEnd = other.checkOutAt ? toMinute(other.checkOutAt) : Infinity;
    return start < otherEnd && otherStart < end;
  });
};

const overlapError = (shift) => {
  const format = (d) =>
    new Date(d).toLocaleString("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: VN_TIMEZONE,
    });
  const end = shift.checkOutAt ? format(shift.checkOutAt) : "chưa Tan ca";
  return new AppError(
    `Trùng giờ với ca khác của nhân viên này (${format(shift.checkInAt)} → ${end})!`,
    409,
  );
};

const refreshPayroll = (employeeId, workDate) => {
  const month = String(workDate || "").slice(0, 7);
  if (!employeeId || !/^\d{4}-\d{2}$/.test(month)) return;
  recalcPayroll(employeeId, month).catch((err) =>
    console.error("Lỗi cập nhật lương:", err.message),
  );
};

exports.checkIn = catchAsync(async (req, res, next) => {
  const employeeId = req.user?._id;
  if (!employeeId) {
    return next(
      new AppError("Vui lòng đăng nhập để thực hiện chấm công!", 401),
    );
  }

  const { scheduleId, workDate } = req.body;
  const targetDate = workDate || getTodayVN();
  const approvedLeave = await findApprovedLeaveForDate(employeeId, targetDate);
  if (approvedLeave) {
    return next(
      new AppError(
        `Bạn đang có đơn nghỉ phép đã được duyệt vào ngày ${targetDate}, không thể chấm công Vào ca!`,
        400,
      ),
    );
  }

  const activeShift = await Attendance.findOne({
    employeeId,
    checkInAt: { $ne: null },
    checkOutAt: null,
  }).sort({ checkInAt: -1 });

  if (activeShift) {
    const shiftTimeStr = new Date(activeShift.checkInAt).toLocaleTimeString(
      "vi-VN",
      { hour: "2-digit", minute: "2-digit", timeZone: VN_TIMEZONE },
    );
    return next(
      new AppError(
        `Bạn vẫn còn ca làm việc (bắt đầu lúc ${shiftTimeStr} ngày ${activeShift.workDate}) chưa bấm Tan ca! Vui lòng bấm Tan ca trước khi vào ca mới.`,
        400,
      ),
    );
  }

  const todayCount = await Attendance.countDocuments({
    employeeId,
    workDate: targetDate,
  });

  if (todayCount >= 2) {
    return next(
      new AppError(
        `Bạn đã chấm công đủ tối đa 2 lần trong ngày ${targetDate} rồi!`,
        400,
      ),
    );
  }

  const now = new Date();
  const overlapping = await findOverlappingShift(employeeId, now, null);
  if (overlapping) return next(overlapError(overlapping));

  let resolvedScheduleId = scheduleId || null;
  let hasPublishedSchedule = false;
  if (!resolvedScheduleId) {
    const publishedSchedule = await Schedule.findOne({
      employeeId,
      workDate: targetDate,
      status: "published",
    });
    if (publishedSchedule) {
      resolvedScheduleId = publishedSchedule.shiftId || null;
      hasPublishedSchedule = true;
    }
  }

  const attendance = await Attendance.create({
    employeeId,
    scheduleId: resolvedScheduleId,
    workDate: targetDate,
    checkInAt: now,
    hasPublishedSchedule,
    status: "present",
  });

  refreshPayroll(employeeId, targetDate);

  res.status(201).json({
    success: true,
    message: `Vào ca lần ${todayCount + 1} thành công!`,
    data: attendance,
  });
});

exports.checkOut = catchAsync(async (req, res, next) => {
  const currentUserId = req.user?._id;
  if (!currentUserId) {
    return next(new AppError("Vui lòng đăng nhập để thực hiện Tan ca!", 401));
  }

  const attendance = req.params.id
    ? await Attendance.findById(req.params.id)
    : await Attendance.findOne({
        employeeId: currentUserId,
        checkInAt: { $ne: null },
        checkOutAt: null,
      }).sort({ checkInAt: -1 });

  if (!attendance) {
    const todayStr = getTodayVN();
    const approvedLeaveToday = await findApprovedLeaveForDate(
      currentUserId,
      todayStr,
    );
    if (approvedLeaveToday) {
      return next(
        new AppError(
          `Bạn đang có đơn nghỉ phép đã được duyệt vào ngày ${todayStr}, không thể chấm công Tan ca!`,
          400,
        ),
      );
    }
    return next(new AppError("Bạn chưa có ca nào đang mở để Tan ca!", 404));
  }

  if (String(attendance.employeeId) !== String(currentUserId)) {
    return next(
      new AppError(
        "Bạn không thể Tan ca cho bản ghi chấm công của người khác!",
        403,
      ),
    );
  }

  const approvedLeave = await findApprovedLeaveForDate(
    attendance.employeeId,
    attendance.workDate,
  );
  if (approvedLeave) {
    return next(
      new AppError(
        `Bạn đang có đơn nghỉ phép đã được duyệt vào ngày ${attendance.workDate}, không thể chấm công Tan ca!`,
        400,
      ),
    );
  }

  if (!attendance.checkInAt) {
    return next(new AppError("Chưa Check-in, không thể Check-out!", 400));
  }
  if (attendance.checkOutAt) {
    return next(new AppError("Bản ghi này đã Check-out trước đó rồi!", 409));
  }

  const checkOutTime = new Date();
  const overlapping = await findOverlappingShift(
    attendance.employeeId,
    attendance.checkInAt,
    checkOutTime,
    attendance._id,
  );
  if (overlapping) return next(overlapError(overlapping));
  attendance.checkOutAt = checkOutTime;

  const schedule = await Schedule.findOne({
    employeeId: attendance.employeeId,
    workDate: attendance.workDate,
    status: "published",
  }).populate("shiftId");

  let shiftStart = null;
  let shiftEnd = null;
  if (schedule && schedule.shiftId) {
    shiftStart = schedule.shiftId.startTime;
    shiftEnd = schedule.shiftId.endTime;
  }

  const previousToday = await Attendance.find({
    employeeId: attendance.employeeId,
    workDate: attendance.workDate,
    _id: { $ne: attendance._id },
    checkOutAt: { $ne: null },
  });
  const existingWorkCreditToday = previousToday.reduce(
    (sum, item) => sum + (item.workCredit || 0),
    0,
  );

  const metrics = calculateAttendanceMetrics(
    attendance.checkInAt,
    checkOutTime,
    attendance.workDate,
    shiftStart,
    shiftEnd,
    existingWorkCreditToday,
  );

  attendance.minutesWorked = metrics.totalMinutes;
  attendance.standardMinutes = metrics.standardMinutes;
  attendance.overtimeMinutes = metrics.overtimeMinutes;
  attendance.hasPublishedSchedule = metrics.hasPublishedSchedule;
  attendance.workCredit = metrics.workCredit;
  attendance.overtimeCredit = metrics.overtimeCredit;
  attendance.status = metrics.totalMinutes === 0 ? "absent" : "present";

  await attendance.save();

  refreshPayroll(attendance.employeeId, attendance.workDate);

  res.status(200).json({
    success: true,
    message: "Tan ca thành công và đã tính thời gian tự động!",
    data: attendance,
  });
});

exports.getAttendances = catchAsync(async (req, res, next) => {
  const { month, employeeId } = req.query;

  const currentUserId = req.user ? req.user._id : null;
  const userRole = req.user ? req.user.role : "employee";

  const filter = {};

  if (userRole === "admin_hr" || userRole === "manager") {
    if (employeeId) {
      filter.employeeId = employeeId;
    }
  } else {
    if (currentUserId) {
      filter.employeeId = currentUserId;
    }
  }

  if (month) {
    filter.workDate = { $regex: `^${month}` };
  }

  const records = await Attendance.find(filter)
    .populate("employeeId", "fullName employeeCode position email role")
    .sort({ workDate: -1, createdAt: -1 })
    .lean();

  const needRecalc = records.filter(
    (r) => r.standardMinutes === undefined && r.checkInAt && r.checkOutAt,
  );

  if (needRecalc.length > 0) {
    const empIds = [
      ...new Set(
        needRecalc
          .map((r) => String(r.employeeId?._id || r.employeeId))
          .filter(Boolean),
      ),
    ];
    const dates = [...new Set(needRecalc.map((r) => r.workDate))];

    const schedules = await Schedule.find({
      employeeId: { $in: empIds },
      workDate: { $in: dates },
      status: "published",
    })
      .populate("shiftId")
      .lean();

    const scheduleMap = new Map();
    for (const s of schedules) {
      if (s.shiftId) {
        scheduleMap.set(`${s.employeeId}_${s.workDate}`, s.shiftId);
      }
    }

    for (const r of needRecalc) {
      const empId = String(r.employeeId?._id || r.employeeId);
      const shift = scheduleMap.get(`${empId}_${r.workDate}`);

      const metrics = calculateAttendanceMetrics(
        r.checkInAt,
        r.checkOutAt,
        r.workDate,
        shift?.startTime || null,
        shift?.endTime || null,
        0,
      );

      r.standardMinutes = metrics.standardMinutes;
      r.overtimeMinutes = metrics.overtimeMinutes;
      r.hasPublishedSchedule = metrics.hasPublishedSchedule;
    }
  }

  res.status(200).json({
    success: true,
    count: records.length,
    data: records,
  });
});

exports.getDashboardStats = catchAsync(async (req, res, next) => {
  const todayStr = getTodayVN();

  const totalEmployees = await Employee.countDocuments({ status: "active" });
  const totalInactive = await Employee.countDocuments({ status: "inactive" });
  const totalDepartments = await Department.countDocuments();

  const todayAttendances = await Attendance.find({ workDate: todayStr });

  const presentIds = new Set();
  const lateIds = new Set();
  const absentIds = new Set();

  for (const a of todayAttendances) {
    const id = String(a.employeeId);
    if (a.status === "present") presentIds.add(id);
    else if (a.status === "late") lateIds.add(id);
    else if (a.status === "absent") absentIds.add(id);
  }

  const presentCount = presentIds.size;
  const lateCount = lateIds.size;
  const absentCount = absentIds.size;
  const workingIds = new Set([...presentIds, ...lateIds]);
  const totalWorkingToday = workingIds.size;

  const attendanceRate =
    totalEmployees > 0
      ? Math.round((totalWorkingToday / totalEmployees) * 100)
      : 0;

  res.status(200).json({
    success: true,
    data: {
      totalEmployees,
      totalInactive,
      totalDepartments,
      attendanceRate,
      attendanceStats: {
        totalWorkingToday,
        presentCount,
        lateCount,
        absentCount,
      },
    },
  });
});

exports.updateAttendance = catchAsync(async (req, res, next) => {
  const currentUserId = req.user?._id;
  const userRole = req.user?.role;

  if (!currentUserId) {
    return next(
      new AppError("Vui lòng đăng nhập để chỉnh sửa chấm công!", 401),
    );
  }

  if (userRole !== "admin_hr") {
    return next(
      new AppError(
        "Chỉ quyền Admin HR mới được phép chỉnh sửa ca chấm công!",
        403,
      ),
    );
  }

  const attendance = await Attendance.findById(req.params.id);
  if (!attendance) {
    return next(new AppError("Không tìm thấy bản ghi chấm công!", 404));
  }

  const isPrivileged = userRole === "admin_hr" || userRole === "manager";
  if (
    !isPrivileged &&
    String(attendance.employeeId) !== String(currentUserId)
  ) {
    return next(
      new AppError("Bạn không có quyền chỉnh sửa bản ghi chấm công này!", 403),
    );
  }

  const {
    workDate,
    checkInTime,
    checkOutDate,
    checkOutTime,
    minutesWorked: customMinutesWorked,
    status,
  } = req.body;

  const nextWorkDate =
    typeof workDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(workDate.trim())
      ? workDate.trim()
      : attendance.workDate;

  let nextCheckIn = attendance.checkInAt
    ? new Date(attendance.checkInAt)
    : null;
  let nextCheckOut = attendance.checkOutAt
    ? new Date(attendance.checkOutAt)
    : null;

  if (typeof checkInTime === "string" && checkInTime.trim()) {
    nextCheckIn = combineDateAndTimeVN(nextWorkDate, checkInTime.trim());
  }

  const hasCheckOutTime =
    typeof checkOutTime === "string" && Boolean(checkOutTime.trim());
  const hasCheckOutDate =
    typeof checkOutDate === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(checkOutDate.trim());

  if (hasCheckOutTime) {
    nextCheckOut = combineDateAndTimeVN(
      hasCheckOutDate ? checkOutDate.trim() : nextWorkDate,
      checkOutTime.trim(),
    );
    // Không gửi ngày ra: giờ ra nhỏ hơn giờ vào được hiểu là ngày hôm sau
    if (!hasCheckOutDate && nextCheckIn && nextCheckOut < nextCheckIn) {
      nextCheckOut.setDate(nextCheckOut.getDate() + 1);
    }
    if (
      isNaN(nextCheckOut.getTime()) ||
      (nextCheckIn && nextCheckOut <= nextCheckIn)
    ) {
      return next(new AppError("Thời điểm ra phải sau thời điểm vào!", 400));
    }
  } else if (
    customMinutesWorked !== undefined &&
    customMinutesWorked !== null &&
    customMinutesWorked !== ""
  ) {
    const targetMins = Math.max(
      0,
      Math.round(Number(customMinutesWorked) || 0),
    );
    if (!nextCheckIn) {
      nextCheckIn = combineDateAndTimeVN(
        nextWorkDate,
        extractTimeVN(attendance.checkInAt) || "08:00",
      );
    }
    nextCheckOut = new Date(nextCheckIn.getTime() + targetMins * 60000);
  } else if (checkOutTime === "") {
    // Admin HR chọn "--": xóa giờ ra, ca trở lại trạng thái chưa Tan ca
    nextCheckOut = null;
  }

  // Chặn trước khi lưu: không cho hai ca của một nhân viên chồng giờ nhau
  if (nextCheckIn) {
    const overlapping = await findOverlappingShift(
      attendance.employeeId,
      nextCheckIn,
      nextCheckOut,
      attendance._id,
    );
    if (overlapping) return next(overlapError(overlapping));
  }

  const oldWorkDate = attendance.workDate;
  attendance.workDate = nextWorkDate;
  attendance.checkInAt = nextCheckIn;
  attendance.checkOutAt = nextCheckOut;

  if (nextCheckIn && nextCheckOut) {
    const schedule = await Schedule.findOne({
      employeeId: attendance.employeeId,
      workDate: nextWorkDate,
      status: "published",
    }).populate("shiftId");

    const shiftStart = schedule?.shiftId?.startTime || null;
    const shiftEnd = schedule?.shiftId?.endTime || null;

    const otherToday = await Attendance.find({
      employeeId: attendance.employeeId,
      workDate: nextWorkDate,
      _id: { $ne: attendance._id },
      checkOutAt: { $ne: null },
    });
    const existingWorkCreditToday = otherToday.reduce(
      (sum, item) => sum + (item.workCredit || 0),
      0,
    );

    const metrics = calculateAttendanceMetrics(
      nextCheckIn,
      nextCheckOut,
      nextWorkDate,
      shiftStart,
      shiftEnd,
      existingWorkCreditToday,
    );

    if (
      customMinutesWorked !== undefined &&
      customMinutesWorked !== null &&
      customMinutesWorked !== "" &&
      !hasCheckOutTime
    ) {
      const manualMins = Math.max(
        0,
        Math.round(Number(customMinutesWorked) || 0),
      );
      attendance.minutesWorked = manualMins;
      attendance.standardMinutes =
        shiftStart && shiftEnd
          ? Math.min(manualMins, metrics.standardMinutes)
          : 0;
      attendance.overtimeMinutes = Math.max(
        0,
        manualMins - attendance.standardMinutes,
      );
    } else {
      attendance.minutesWorked = metrics.totalMinutes;
      attendance.standardMinutes = metrics.standardMinutes;
      attendance.overtimeMinutes = metrics.overtimeMinutes;
    }

    attendance.hasPublishedSchedule = metrics.hasPublishedSchedule;
    attendance.workCredit = metrics.workCredit;
    attendance.overtimeCredit = metrics.overtimeCredit;
  } else {
    attendance.minutesWorked =
      customMinutesWorked !== undefined && customMinutesWorked !== ""
        ? Math.max(0, Math.round(Number(customMinutesWorked) || 0))
        : 0;
    attendance.standardMinutes = 0;
    attendance.overtimeMinutes = 0;
    attendance.workCredit = 0;
    attendance.overtimeCredit = 0;
  }

  if (status && ["present", "late", "absent"].includes(status)) {
    attendance.status = status;
  } else {
    attendance.status = attendance.minutesWorked === 0 ? "absent" : "present";
  }

  await attendance.save();

  refreshPayroll(attendance.employeeId, oldWorkDate);
  if (nextWorkDate !== oldWorkDate) {
    refreshPayroll(attendance.employeeId, nextWorkDate);
  }

  const populated = await Attendance.findById(attendance._id)
    .populate("employeeId", "fullName employeeCode position email role")
    .lean();

  res.status(200).json({
    success: true,
    message: "Đã cập nhật ca chấm công thành công!",
    data: populated,
  });
});

exports.deleteAttendance = catchAsync(async (req, res, next) => {
  const userRole = req.user?.role;
  if (userRole !== "admin_hr") {
    return next(
      new AppError("Chỉ quyền Admin HR mới được phép xóa ca chấm công!", 403),
    );
  }

  const attendance = await Attendance.findByIdAndDelete(req.params.id);
  if (!attendance) {
    return next(new AppError("Không tìm thấy ca chấm công cần xóa!", 404));
  }

  refreshPayroll(attendance.employeeId, attendance.workDate);

  res.status(200).json({
    success: true,
    message: "Đã xóa ca chấm công thành công!",
  });
});

exports.resetAllAttendancesAPI = catchAsync(async (req, res, next) => {
  if (req.user?.role !== "admin_hr") {
    return next(
      new AppError("Chỉ quyền Admin HR mới được phép reset chấm công!", 403),
    );
  }

  await Attendance.deleteMany({});
  res.status(200).json({
    success: true,
    message: "Đã reset và xóa sạch toàn bộ dữ liệu chấm công thành công!",
  });
});
