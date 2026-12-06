const dns = require("dns");
dns.setServers(["8.8.8.8", "8.8.4.4"]);
require("dotenv").config();
const mongoose = require("mongoose");
const Employee = require("../src/models/Employee");
const Attendance = require("../src/models/Attendance");

const SAMPLE_DATES = [
  "2026-11-02",
  "2026-11-03",
  "2026-11-04",
  "2026-11-05",
  "2026-11-06",
];

const FULL_DAY = { in: "08:00", out: "17:00", minutes: 480, credit: 1 };
const HALF_DAY = { in: "08:00", out: "12:00", minutes: 240, credit: 0.5 };
const LATE_START = { in: "08:30", out: "17:30", minutes: 480, credit: 1 };
const EARLY_END = { in: "08:00", out: "15:30", minutes: 390, credit: 1 };

const toDateVN = (date, time) => new Date(`${date}T${time}:00+07:00`);

const buildRecord = (employeeId, workDate, pattern) => {
  if (pattern === 0) return { employeeId, workDate, status: "absent" };

  const shift = [HALF_DAY, LATE_START, EARLY_END][pattern - 1] || FULL_DAY;

  return {
    employeeId,
    workDate,
    checkInAt: toDateVN(workDate, shift.in),
    checkOutAt: toDateVN(workDate, shift.out),
    minutesWorked: shift.minutes,
    standardMinutes: shift.minutes,
    workCredit: shift.credit,
  };
};

const seedAttendanceData = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log(">>> Đã kết nối MongoDB thành công!");

    const employees = await Employee.find({}, "_id").lean();
    if (employees.length === 0) {
      throw new Error(
        "Chưa có nhân viên nào! Hãy chạy seed_50_employees trước.",
      );
    }

    const records = employees.flatMap((emp, empIdx) =>
      SAMPLE_DATES.map((date, dateIdx) =>
        buildRecord(emp._id, date, (empIdx + dateIdx) % 10),
      ),
    );

    await Attendance.deleteMany({});
    const inserted = await Attendance.insertMany(records);

    console.log(
      `>>> Đã nạp ${inserted.length} bản ghi chấm công cho ${employees.length} nhân viên!`,
    );
    process.exit(0);
  } catch (error) {
    console.error("Lỗi khi seed dữ liệu chấm công:", error.message);
    process.exit(1);
  }
};

seedAttendanceData();
