const mongoose = require("mongoose");
const Employee = require("../models/Employee");
const Attendance = require("../models/Attendance");
const Schedule = require("../models/Schedule");
const Department = require("../models/Department");
const LeaveRequest = require("../models/LeaveRequest");
const AppError = require("../utils/appError");
const catchAsync = require("../utils/catchAsync");
const { recalcPayroll } = require("../utils/payrollHelper");

const VN_TIMEZONE = "Asia/Ho_Chi_Minh";
const VN_OFFSET = "+07:00";

const MONTH_REGEX = /^\d{4}-\d{2}$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const isBlank = (v) => v === undefined || v === null || v === "";

const getTodayVN = (date = new Date()) =>
  date.toLocaleDateString("en-CA", { timeZone: VN_TIMEZONE });

const buildShiftDateTime = (workDate, timeStr) => {
  const [hours, minutes] = String(timeStr || "08:00")
    .split(":")
    .map((n) => String(Number(n)).padStart(2, "0"));
  return new Date(`${workDate}T${hours}:${minutes}:00.000${VN_OFFSET}`);
};

const combineDateAndTimeVN = (workDate, timeStr) => {
  const [hours, minutes] = String(timeStr || "00:00")
    .split(":")
    .map((n) => String(Number(n) || 0).padStart(2, "0"));
  return new Date(`${workDate}T${hours}:${minutes}:00.000${VN_OFFSET}`);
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

const employeeLocks = new Map();

const withEmployeeLock = async (employeeId, task) => {
  const key = String(employeeId);
  const previous = employeeLocks.get(key) || Promise.resolve();

  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chain = previous.then(() => current);
  employeeLocks.set(key, chain);

  await previous;
  try {
    return await task();
  } finally {
    release();
    if (employeeLocks.get(key) === chain) employeeLocks.delete(key);
  }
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
) => {
  const {
    startMs,
    endMs,
    minutes: totalMinutes,
  } = getWorkedRange(inTime, outTime);

  const hasPublishedSchedule = Boolean(shiftStartStr && shiftEndStr);
  let standardMinutes = 0;
  let overtimeMinutes = totalMinutes;

  if (hasPublishedSchedule) {
    const shiftStart = buildShiftDateTime(workDate, shiftStartStr);
    const shiftEnd = buildShiftDateTime(workDate, shiftEndStr);

    if (shiftEnd <= shiftStart) {
      shiftEnd.setDate(shiftEnd.getDate() + 1);
    }

    const shiftStartMs = shiftStart.getTime();
    const shiftEndMs = shiftEnd.getTime();

    const overlapStart = Math.max(startMs, shiftStartMs);
    const overlapEnd = Math.min(endMs, shiftEndMs);
    if (overlapEnd > overlapStart) {
      standardMinutes = Math.round((overlapEnd - overlapStart) / 60000);
    }

    overtimeMinutes = Math.max(0, totalMinutes - standardMinutes);
  }

  return {
    totalMinutes,
    standardMinutes,
    overtimeMinutes,
    hasPublishedSchedule,
  };
};

const toMinute = (dateInput) =>
  Math.floor(new Date(dateInput).getTime() / 60000);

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
  if (!employeeId || !MONTH_REGEX.test(month)) return;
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

  const { scheduleId } = req.body;

  const { attendance, todayCount } = await withEmployeeLock(
    employeeId,
    async () => {
      const now = new Date();
      const targetDate = getTodayVN(now);

      const approvedLeave = await findApprovedLeaveForDate(
        employeeId,
        targetDate,
      );
      if (approvedLeave) {
        throw new AppError(
          `Bạn đang có đơn nghỉ phép đã được duyệt vào ngày ${targetDate}, không thể chấm công Vào ca!`,
          400,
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
        throw new AppError(
          `Bạn vẫn còn ca làm việc (bắt đầu lúc ${shiftTimeStr} ngày ${activeShift.workDate}) chưa bấm Tan ca! Vui lòng bấm Tan ca trước khi vào ca mới.`,
          400,
        );
      }

      const count = await Attendance.countDocuments({
        employeeId,
        workDate: targetDate,
      });
      if (count >= 2) {
        throw new AppError(
          `Bạn đã chấm công đủ tối đa 2 lần trong ngày ${targetDate} rồi!`,
          400,
        );
      }

      const overlapping = await findOverlappingShift(employeeId, now, null);
      if (overlapping) throw overlapError(overlapping);

      const publishedSchedule = await Schedule.findOne({
        employeeId,
        workDate: targetDate,
        status: "published",
      });

      const resolvedScheduleId =
        scheduleId || publishedSchedule?.shiftId || null;
      const hasPublishedSchedule = Boolean(publishedSchedule);

      const created = await Attendance.create({
        employeeId,
        scheduleId: resolvedScheduleId,
        workDate: targetDate,
        checkInAt: now,
        hasPublishedSchedule,
        status: "present",
      });

      return { attendance: created, todayCount: count };
    },
  );

  refreshPayroll(employeeId, attendance.workDate);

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

  const attendance = await withEmployeeLock(currentUserId, async () => {
    const record = req.params.id
      ? await Attendance.findById(req.params.id)
      : await Attendance.findOne({
          employeeId: currentUserId,
          checkInAt: { $ne: null },
          checkOutAt: null,
        }).sort({ checkInAt: -1 });

    if (!record) {
      const todayStr = getTodayVN();
      const approvedLeaveToday = await findApprovedLeaveForDate(
        currentUserId,
        todayStr,
      );
      if (approvedLeaveToday) {
        throw new AppError(
          `Bạn đang có đơn nghỉ phép đã được duyệt vào ngày ${todayStr}, không thể chấm công Tan ca!`,
          400,
        );
      }
      throw new AppError("Bạn chưa có ca nào đang mở để Tan ca!", 404);
    }

    if (String(record.employeeId) !== String(currentUserId)) {
      throw new AppError(
        "Bạn không thể Tan ca cho bản ghi chấm công của người khác!",
        403,
      );
    }

    const approvedLeave = await findApprovedLeaveForDate(
      record.employeeId,
      record.workDate,
    );
    if (approvedLeave) {
      throw new AppError(
        `Bạn đang có đơn nghỉ phép đã được duyệt vào ngày ${record.workDate}, không thể chấm công Tan ca!`,
        400,
      );
    }

    if (!record.checkInAt) {
      throw new AppError("Chưa Check-in, không thể Check-out!", 400);
    }
    if (record.checkOutAt) {
      throw new AppError("Bản ghi này đã Check-out trước đó rồi!", 409);
    }

    const checkOutTime = new Date();
    const overlapping = await findOverlappingShift(
      record.employeeId,
      record.checkInAt,
      checkOutTime,
      record._id,
    );
    if (overlapping) throw overlapError(overlapping);
    record.checkOutAt = checkOutTime;

    const schedule = await Schedule.findOne({
      employeeId: record.employeeId,
      workDate: record.workDate,
      status: "published",
    }).populate("shiftId");

    let shiftStart = null;
    let shiftEnd = null;
    if (schedule && schedule.shiftId) {
      shiftStart = schedule.shiftId.startTime;
      shiftEnd = schedule.shiftId.endTime;
    }

    const metrics = calculateAttendanceMetrics(
      record.checkInAt,
      checkOutTime,
      record.workDate,
      shiftStart,
      shiftEnd,
    );

    record.minutesWorked = metrics.totalMinutes;
    record.standardMinutes = metrics.standardMinutes;
    record.overtimeMinutes = metrics.overtimeMinutes;
    record.hasPublishedSchedule = metrics.hasPublishedSchedule;

    record.status = metrics.totalMinutes === 0 ? "absent" : "present";

    await record.save();
    return record;
  });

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

  if (
    month !== undefined &&
    (typeof month !== "string" || !MONTH_REGEX.test(month))
  ) {
    return next(new AppError("Tham số month phải có dạng YYYY-MM!", 400));
  }

  const filter = {};

  if (userRole === "admin_hr" || userRole === "manager") {
    if (employeeId !== undefined && employeeId !== "") {
      if (
        typeof employeeId !== "string" ||
        !mongoose.Types.ObjectId.isValid(employeeId)
      ) {
        return next(new AppError("employeeId không hợp lệ!", 400));
      }
      filter.employeeId = employeeId;
    }
  } else {
    if (currentUserId) {
      filter.employeeId = currentUserId;
    }
  }

  if (month) {
    filter.workDate = { $gte: `${month}-01`, $lte: `${month}-31` };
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
          .map((r) => r.employeeId?._id || r.employeeId)
          .filter(Boolean)
          .map(String),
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

    const bulkOps = [];

    for (const r of needRecalc) {
      const empId = String(r.employeeId?._id || r.employeeId);
      const shift = scheduleMap.get(`${empId}_${r.workDate}`);

      const metrics = calculateAttendanceMetrics(
        r.checkInAt,
        r.checkOutAt,
        r.workDate,
        shift?.startTime || null,
        shift?.endTime || null,
      );

      r.standardMinutes = metrics.standardMinutes;
      r.overtimeMinutes = metrics.overtimeMinutes;
      r.hasPublishedSchedule = metrics.hasPublishedSchedule;

      bulkOps.push({
        updateOne: {
          filter: { _id: r._id, standardMinutes: { $exists: false } },
          update: {
            $set: {
              standardMinutes: metrics.standardMinutes,
              overtimeMinutes: metrics.overtimeMinutes,
              hasPublishedSchedule: metrics.hasPublishedSchedule,
            },
          },
        },
      });
    }

    if (bulkOps.length > 0) {
      try {
        await Attendance.bulkWrite(bulkOps, { ordered: false });
      } catch (err) {
        console.error("Lỗi lưu số phút tính bù:", err.message);
      }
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
  const absentIds = new Set();

  for (const a of todayAttendances) {
    const id = String(a.employeeId);

    if (a.status === "present" || a.status === "late") presentIds.add(id);
    else if (a.status === "absent") absentIds.add(id);
  }

  const presentCount = presentIds.size;
  const absentCount = absentIds.size;
  const totalWorkingToday = presentIds.size;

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
        absentCount,
      },
    },
  });
});

const applyAttendanceUpdate = async (attendance, body) => {
  const {
    workDate,
    checkInTime,
    checkOutDate,
    checkOutTime,
    minutesWorked: customMinutesWorked,
    status,
  } = body;

  const hasCustomMinutes = !isBlank(customMinutesWorked);

  const nextWorkDate =
    typeof workDate === "string" && DATE_REGEX.test(workDate.trim())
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
    typeof checkOutDate === "string" && DATE_REGEX.test(checkOutDate.trim());

  if (hasCheckOutTime) {
    nextCheckOut = combineDateAndTimeVN(
      hasCheckOutDate ? checkOutDate.trim() : nextWorkDate,
      checkOutTime.trim(),
    );
    if (!hasCheckOutDate && nextCheckIn && nextCheckOut < nextCheckIn) {
      nextCheckOut.setDate(nextCheckOut.getDate() + 1);
    }
    if (
      isNaN(nextCheckOut.getTime()) ||
      (nextCheckIn && nextCheckOut <= nextCheckIn)
    ) {
      throw new AppError("Thời điểm ra phải sau thời điểm vào!", 400);
    }
  } else if (hasCustomMinutes) {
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
    nextCheckOut = null;
  }

  if (nextCheckIn) {
    const overlapping = await findOverlappingShift(
      attendance.employeeId,
      nextCheckIn,
      nextCheckOut,
      attendance._id,
    );
    if (overlapping) throw overlapError(overlapping);
  }

  const oldWorkDate = attendance.workDate;
  attendance.workDate = nextWorkDate;
  attendance.checkInAt = nextCheckIn;
  attendance.checkOutAt = nextCheckOut;

  let shiftStart = null;
  let shiftEnd = null;
  if (nextCheckIn) {
    const schedule = await Schedule.findOne({
      employeeId: attendance.employeeId,
      workDate: nextWorkDate,
      status: "published",
    }).populate("shiftId");
    shiftStart = schedule?.shiftId?.startTime || null;
    shiftEnd = schedule?.shiftId?.endTime || null;
  }

  if (nextCheckIn && nextCheckOut) {
    const metrics = calculateAttendanceMetrics(
      nextCheckIn,
      nextCheckOut,
      nextWorkDate,
      shiftStart,
      shiftEnd,
    );

    if (hasCustomMinutes && !hasCheckOutTime) {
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
  } else {
    attendance.minutesWorked = hasCustomMinutes
      ? Math.max(0, Math.round(Number(customMinutesWorked) || 0))
      : 0;
    attendance.standardMinutes = 0;
    attendance.overtimeMinutes = 0;
  }

  if (status && ["present", "absent"].includes(status)) {
    attendance.status = status;
  } else {
    attendance.status = attendance.minutesWorked === 0 ? "absent" : "present";
  }

  await attendance.save();

  return { oldWorkDate, nextWorkDate };
};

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

  const target = await Attendance.findById(req.params.id)
    .select("employeeId")
    .lean();
  if (!target) {
    return next(new AppError("Không tìm thấy bản ghi chấm công!", 404));
  }

  const { oldWorkDate, nextWorkDate } = await withEmployeeLock(
    target.employeeId,
    async () => {
      const attendance = await Attendance.findById(req.params.id);
      if (!attendance) {
        throw new AppError("Không tìm thấy bản ghi chấm công!", 404);
      }
      return applyAttendanceUpdate(attendance, req.body);
    },
  );

  refreshPayroll(target.employeeId, oldWorkDate);
  if (nextWorkDate !== oldWorkDate) {
    refreshPayroll(target.employeeId, nextWorkDate);
  }

  const populated = await Attendance.findById(req.params.id)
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
