// Ngày lễ cố định hằng năm (định dạng MM-DD)
const FIXED_HOLIDAYS = new Set(["01-01", "04-30", "05-01", "09-02"]);
// Ngày lễ riêng theo năm (định dạng YYYY-MM-DD), thêm vào đây nếu cần
const EXTRA_HOLIDAYS = new Set([]);

const pad = (n) => String(n).padStart(2, "0");

// dow: 0 = Chủ nhật, 6 = Thứ bảy
const isWeekend = (dow) => dow === 0 || dow === 6;

const isHoliday = (y, m, d) =>
  FIXED_HOLIDAYS.has(`${pad(m)}-${pad(d)}`) ||
  EXTRA_HOLIDAYS.has(`${y}-${pad(m)}-${pad(d)}`);

module.exports = { isHoliday, isWeekend };
