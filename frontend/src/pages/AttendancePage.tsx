import { useState, useEffect, useRef } from "react";
import type { CSSProperties, FormEvent } from "react";
import Icon from "../components/layouts/Icons";

interface EmployeeInfo {
  _id?: string;
  fullName?: string;
  employeeCode?: string;
  position?: string;
}

interface AttendanceRecord {
  _id: string;
  employeeId?: EmployeeInfo;
  workDate: string;
  checkInAt?: string;
  checkOutAt?: string;
  minutesWorked: number;
  standardMinutes?: number;
  overtimeMinutes?: number;
  workCredit: number;
  overtimeCredit: number;
  status: string;
}

interface EditAttendanceState {
  id: string;
  employeeName: string;
  workDate: string;
  checkInTime: string;
  checkOutDate: string; // ngày tan ca (khác workDate nếu làm qua đêm)
  checkOutTime: string; // "" = chưa tan ca
  status: string;
}

// Khai báo VITE_API_URL trong file .env (localhost chỉ dùng khi phát triển)
const API_URL: string =
  (import.meta as any).env?.VITE_API_URL || "http://localhost:5000";
const ATTENDANCE_URL = `${API_URL.replace(/\/+$/, "")}/api/attendances`;

const PAGE_SIZE = 20;
const MAX_VISIBLE_PAGES = 7;
const MESSAGE_DURATION = 4000;
const TIME_ZONE = "Asia/Ho_Chi_Minh";

const normalizeDateInput4Year = (val: string) => {
  if (!val) return "";
  const parts = val.split("-");
  if (!parts[0]) return val;
  if (parts[0].length > 4) {
    parts[0] = parts[0].slice(0, 4);
  }
  return parts.join("-");
};

const formatDateVN = (dateInput?: string | Date) => {
  if (!dateInput) return "";
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
};

const formatTimeVN = (dateInput?: string | Date) => {
  if (!dateInput) return "";
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: TIME_ZONE,
  });
};

// Ghép ngày + giờ Việt Nam (UTC+7) thành mốc thời gian
const toTimestampVN = (date: string, time: string) =>
  new Date(`${date}T${time}:00+07:00`).getTime();

const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  if (isNaN(d.getTime())) return date;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const isValidDate = (date: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) && addDays(date, 0) === date;

const cellStyle: CSSProperties = { padding: "14px 16px" };
const mutedStyle: CSSProperties = { color: "#94a3b8" };
const fieldStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "4px",
  fontSize: "13px",
};
const inputStyle: CSSProperties = {
  padding: "8px",
  borderRadius: "6px",
  border: "1px solid #cbd5e1",
};

const buttonStyle = (
  background: string,
  color: string,
  border = "none",
): CSSProperties => ({
  padding: "7px 14px",
  borderRadius: "6px",
  border,
  backgroundColor: background,
  color,
  fontWeight: 600,
  cursor: "pointer",
});

const pageButtonStyle = (isActive = false): CSSProperties => ({
  minWidth: "34px",
  height: "34px",
  padding: "0 12px",
  borderRadius: "8px",
  border: `1px solid ${isActive ? "#f97316" : "#e2e8f0"}`,
  backgroundColor: isActive ? "#f97316" : "#ffffff",
  color: isActive ? "#ffffff" : "#334155",
  fontSize: "13px",
  fontWeight: 700,
  cursor: "pointer",
});

// Hai ô chọn giờ / phút. Giá trị "" hiển thị là "--", không giả thành 0h00
function TimeSelect({
  label,
  value,
  onChange,
  allowEmpty = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  allowEmpty?: boolean;
}) {
  const [hour = "", minute = ""] = value ? value.split(":") : [];

  return (
    <div style={fieldStyle}>
      {label}
      <div style={{ display: "flex", gap: "4px" }}>
        <select
          aria-label={`${label} - giờ`}
          value={hour}
          onChange={(e) =>
            onChange(
              e.target.value ? `${e.target.value}:${minute || "00"}` : "",
            )
          }
          style={{ ...inputStyle, flex: 1 }}
        >
          {allowEmpty && <option value="">--</option>}
          {Array.from({ length: 24 }, (_, i) => {
            const hh = String(i).padStart(2, "0");
            return (
              <option key={hh} value={hh}>
                {i}h
              </option>
            );
          })}
        </select>
        <select
          aria-label={`${label} - phút`}
          value={minute}
          disabled={!hour}
          onChange={(e) => onChange(`${hour}:${e.target.value}`)}
          style={{ ...inputStyle, flex: 1 }}
        >
          {!hour && <option value="">--</option>}
          {Array.from({ length: 60 }, (_, i) => {
            const mm = String(i).padStart(2, "0");
            return (
              <option key={mm} value={mm}>
                {mm}
              </option>
            );
          })}
        </select>
      </div>
    </div>
  );
}

export default function AttendancePage() {
  const [attendances, setAttendances] = useState<AttendanceRecord[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [editingRecord, setEditingRecord] =
    useState<EditAttendanceState | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  // Chỉ dùng để ẩn/hiện giao diện. Quyền thật phải được kiểm tra ở backend.
  const currentUser = (() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "{}");
    } catch {
      return {};
    }
  })();
  const isAdminHR = currentUser?.role === "admin_hr";
  const isManagerOrAdmin = isAdminHR || currentUser?.role === "manager";

  // Hủy hẹn giờ cũ trước khi hiện thông báo mới
  const showMessage = (text: string) => {
    clearTimeout(messageTimer.current);
    setMessage(text);
    messageTimer.current = setTimeout(() => setMessage(""), MESSAGE_DURATION);
  };

  // Gọi API chung: gắn token và xử lý lỗi xác thực / phân quyền
  const apiRequest = async (
    url: string,
    options: RequestInit,
    fallbackError: string,
  ) => {
    const token =
      localStorage.getItem("token") ||
      localStorage.getItem("accessToken") ||
      "";

    const res = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (
        res.status === 401 ||
        data.message?.includes("Token") ||
        data.message?.includes("hết hạn")
      ) {
        localStorage.clear();
        window.location.href = "/login";
      }
      if (res.status === 403) {
        throw new Error(
          data.message || "Bạn không có quyền thực hiện thao tác này",
        );
      }
      throw new Error(data.message || fallbackError);
    }
    return data;
  };

  const fetchAttendances = async () => {
    try {
      const result = await apiRequest(ATTENDANCE_URL, {}, "Lỗi tải dữ liệu");
      if (result.data) {
        const list: AttendanceRecord[] = result.data;
        setAttendances(list);
        const maxPage = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
        setCurrentPage((prev) => Math.min(prev, maxPage));
      }
    } catch (err: any) {
      console.error("Lỗi fetch attendances:", err);
      showMessage(`❌ ${err.message || "Lỗi tải dữ liệu"}`);
    }
  };

  useEffect(() => {
    fetchAttendances();
    return () => clearTimeout(messageTimer.current);
  }, []);

  const totalPages = Math.max(1, Math.ceil(attendances.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const goToPage = (page: number) => {
    setCurrentPage(Math.max(1, Math.min(totalPages, page)));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleShift = async (
    action: "check-in" | "check-out",
    successText: string,
  ) => {
    setLoading(true);
    try {
      const data = await apiRequest(
        `${ATTENDANCE_URL}/${action}`,
        { method: "POST" },
        `Lỗi ${action}`,
      );
      showMessage(`✅ ${data.message || successText}`);
      await fetchAttendances();
    } catch (err: any) {
      showMessage(`❌ ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenEdit = (att: AttendanceRecord) => {
    if (!isAdminHR) return;
    const workDate = normalizeDateInput4Year(
      att.workDate || formatDateVN(att.checkInAt),
    );
    setEditingRecord({
      id: att._id,
      employeeName: att.employeeId?.fullName || "Nhân viên",
      workDate,
      checkInTime: formatTimeVN(att.checkInAt) || "00:00",
      checkOutDate: formatDateVN(att.checkOutAt) || workDate,
      checkOutTime: formatTimeVN(att.checkOutAt),
      status: att.status || "present",
    });
  };

  const updateEditing = (changes: Partial<EditAttendanceState>) =>
    setEditingRecord((prev) => (prev ? { ...prev, ...changes } : prev));

  // Đổi ngày làm việc thì dời ngày tan ca theo, giữ nguyên ca qua đêm
  const handleWorkDateChange = (value: string) => {
    if (!editingRecord) return;
    const workDate = normalizeDateInput4Year(value);
    const { workDate: oldDate, checkOutDate } = editingRecord;
    const offset =
      isValidDate(oldDate) && isValidDate(checkOutDate)
        ? Math.round(
            (Date.parse(checkOutDate) - Date.parse(oldDate)) / 86400000,
          )
        : 0;
    updateEditing({
      workDate,
      checkOutDate: isValidDate(workDate)
        ? addDays(workDate, offset)
        : checkOutDate,
    });
  };

  const handleUpdateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAdminHR || !editingRecord) return;

    const { id, workDate, checkInTime, checkOutTime, status } = editingRecord;
    if (!isValidDate(workDate)) {
      showMessage("❌ Ngày làm việc không hợp lệ!");
      return;
    }

    const checkOutDate = checkOutTime ? editingRecord.checkOutDate : "";
    if (checkOutTime) {
      if (!isValidDate(checkOutDate)) {
        showMessage("❌ Ngày tan ca không hợp lệ!");
        return;
      }
      const duration =
        toTimestampVN(checkOutDate, checkOutTime) -
        toTimestampVN(workDate, checkInTime);
      if (duration <= 0) {
        showMessage("❌ Thời điểm ra phải sau thời điểm vào!");
        return;
      }
    }

    setSavingEdit(true);
    try {
      const data = await apiRequest(
        `${ATTENDANCE_URL}/${id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            workDate,
            checkInTime,
            checkOutDate,
            checkOutTime,
            status,
          }),
        },
        "Lỗi sửa ca chấm công",
      );
      setEditingRecord(null);
      showMessage(`✅ ${data.message || "Đã cập nhật ca chấm công!"}`);
      await fetchAttendances();
    } catch (err: any) {
      showMessage(`❌ ${err.message}`);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (att: AttendanceRecord) => {
    if (!isAdminHR) return;
    const confirmed = window.confirm(
      `Xác nhận xóa ca chấm công ngày ${att.workDate} của ${att.employeeId?.fullName || "nhân viên"}?`,
    );
    if (!confirmed) return;

    setLoading(true);
    try {
      const data = await apiRequest(
        `${ATTENDANCE_URL}/${att._id}`,
        { method: "DELETE" },
        "Lỗi xóa ca chấm công",
      );
      showMessage(`✅ ${data.message || "Đã xóa ca chấm công!"}`);
      await fetchAttendances();
    } catch (err: any) {
      showMessage(`❌ ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Ô giờ trong bảng: luôn hiển thị theo giờ Việt Nam
  const renderTime = (value: string | undefined, workDate: string) => {
    const time = formatTimeVN(value);
    if (!time) return <span style={mutedStyle}>--:--</span>;
    const date = formatDateVN(value);
    const otherDay = date !== workDate;
    return (
      <>
        <span style={{ fontWeight: 700, fontSize: "15px" }}>{time}</span>
        <br />
        <span
          style={{
            fontSize: "12px",
            fontWeight: otherDay ? 600 : "normal",
            color: otherDay ? "#ea580c" : "#64748b",
          }}
        >
          {date}
        </span>
      </>
    );
  };

  const isErrorMessage = message.startsWith("❌");

  const startIndex = (safePage - 1) * PAGE_SIZE;
  const paginatedAttendances = attendances.slice(
    startIndex,
    startIndex + PAGE_SIZE,
  );

  const halfWindow = Math.floor(MAX_VISIBLE_PAGES / 2);
  let startPage = Math.max(1, safePage - halfWindow);
  const endPage = Math.min(totalPages, startPage + MAX_VISIBLE_PAGES - 1);
  startPage = Math.max(1, endPage - MAX_VISIBLE_PAGES + 1);
  const visiblePages = Array.from(
    { length: endPage - startPage + 1 },
    (_, i) => startPage + i,
  );

  const headers = [
    ...(isManagerOrAdmin ? ["Nhân viên"] : []),
    "Giờ bắt đầu",
    "Giờ kết thúc",
    "Thời gian làm",
    "Thời gian chuẩn",
    "Tăng ca",
    "Trạng thái",
    ...(isAdminHR ? ["Thao tác"] : []),
  ];

  return (
    <div
      className="page-content"
      style={{
        fontFamily: "inherit",
        width: "100%",
        padding: "24px",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "24px",
        }}
      >
        <h2
          style={{
            fontSize: "20px",
            fontWeight: 700,
            color: "#1e293b",
            margin: 0,
            display: "flex",
            alignItems: "center",
            gap: "8px",
          }}
        >
          <span>⏱️</span> Bảng Chấm Công Thời Gian Thực
        </h2>
        <div style={{ display: "flex", gap: "12px" }}>
          <button
            type="button"
            onClick={() => handleShift("check-in", "Vào ca thành công!")}
            disabled={loading}
            style={{
              ...buttonStyle("#2563eb", "#fff"),
              display: "flex",
              alignItems: "center",
              gap: "6px",
              padding: "9px 18px",
              borderRadius: "8px",
              fontSize: "14px",
            }}
          >
            <Icon name="check" size={16} /> Vào ca
          </button>
          <button
            type="button"
            onClick={() =>
              handleShift(
                "check-out",
                "Tan ca thành công! Ca làm đã được chốt giờ.",
              )
            }
            disabled={loading}
            style={{
              ...buttonStyle("#10b981", "#fff"),
              display: "flex",
              alignItems: "center",
              gap: "6px",
              padding: "9px 18px",
              borderRadius: "8px",
              fontSize: "14px",
            }}
          >
            <Icon name="clock" size={16} /> Tan ca
          </button>
        </div>
      </div>

      {message && (
        <div
          role="status"
          style={{
            // Nổi trên cửa sổ sửa để lỗi nhập liệu không bị che
            position: "fixed",
            top: "16px",
            right: "16px",
            zIndex: 10000,
            padding: "12px 16px",
            backgroundColor: isErrorMessage ? "#fef2f2" : "#eff6ff",
            border: `1px solid ${isErrorMessage ? "#fecaca" : "#bfdbfe"}`,
            color: isErrorMessage ? "#b91c1c" : "#1d4ed8",
            borderRadius: "8px",
            fontSize: "14px",
          }}
        >
          {message}
        </div>
      )}

      <div
        style={{
          backgroundColor: "#ffffff",
          borderRadius: "12px",
          border: "1px solid #e2e8f0",
          overflowX: "auto",
          boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
        }}
      >
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: "14px",
            textAlign: "left",
          }}
        >
          <thead>
            <tr
              style={{
                backgroundColor: "#f8fafc",
                borderBottom: "1px solid #e2e8f0",
                color: "#64748b",
                fontWeight: 600,
              }}
            >
              {headers.map((title) => (
                <th key={title} style={cellStyle}>
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody style={{ color: "#334155" }}>
            {paginatedAttendances.length > 0 ? (
              paginatedAttendances.map((att) => {
                const overtimeMins = att.overtimeMinutes ?? 0;
                const isAbsent = att.status === "absent";

                return (
                  <tr
                    key={att._id}
                    style={{ borderBottom: "1px solid #f1f5f9" }}
                  >
                    {isManagerOrAdmin && (
                      <td style={cellStyle}>
                        <div style={{ fontWeight: 600, color: "#0f172a" }}>
                          {att.employeeId?.fullName || "—"}
                        </div>
                        <div style={{ fontSize: "12px", color: "#64748b" }}>
                          {att.employeeId?.employeeCode || ""}
                          {att.employeeId?.position
                            ? ` • ${att.employeeId.position}`
                            : ""}
                        </div>
                      </td>
                    )}
                    <td style={{ ...cellStyle, color: "#2563eb" }}>
                      {renderTime(att.checkInAt, att.workDate)}
                    </td>
                    <td style={{ ...cellStyle, color: "#059669" }}>
                      {renderTime(att.checkOutAt, att.workDate)}
                    </td>
                    <td style={cellStyle}>{att.minutesWorked || 0} phút</td>
                    <td
                      style={{
                        ...cellStyle,
                        fontWeight: 700,
                        color: "#0f172a",
                      }}
                    >
                      {att.standardMinutes ?? 0} phút
                    </td>
                    <td style={cellStyle}>
                      {overtimeMins > 0 ? (
                        <span style={{ color: "#16a34a", fontWeight: "bold" }}>
                          +{overtimeMins} phút
                        </span>
                      ) : (
                        <span style={mutedStyle}>0 phút</span>
                      )}
                    </td>
                    <td style={cellStyle}>
                      <span
                        style={{
                          padding: "4px 10px",
                          borderRadius: "20px",
                          fontSize: "12px",
                          fontWeight: 600,
                          backgroundColor: isAbsent ? "#fee2e2" : "#dcfce7",
                          color: isAbsent ? "#b91c1c" : "#15803d",
                        }}
                      >
                        {isAbsent ? "Vắng mặt" : "Có mặt"}
                      </span>
                    </td>
                    {isAdminHR && (
                      <td style={{ ...cellStyle, whiteSpace: "nowrap" }}>
                        <div style={{ display: "flex", gap: "8px" }}>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(att)}
                            style={{
                              ...buttonStyle(
                                "#f8fafc",
                                "#1e293b",
                                "1px solid #cbd5e1",
                              ),
                              padding: "5px 10px",
                              fontSize: "12px",
                            }}
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(att)}
                            disabled={loading}
                            style={{
                              ...buttonStyle(
                                "#fef2f2",
                                "#dc2626",
                                "1px solid #fecaca",
                              ),
                              padding: "5px 10px",
                              fontSize: "12px",
                            }}
                          >
                            Xóa
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })
            ) : (
              <tr>
                <td
                  colSpan={headers.length}
                  style={{
                    ...mutedStyle,
                    textAlign: "center",
                    padding: "36px",
                  }}
                >
                  Chưa có dữ liệu chấm công.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {attendances.length > 0 && (
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            gap: "6px",
            marginTop: "20px",
          }}
        >
          {safePage > 1 && (
            <button
              type="button"
              onClick={() => goToPage(safePage - 1)}
              style={pageButtonStyle()}
            >
              &lt; Trước
            </button>
          )}
          {visiblePages.map((pageNum) => (
            <button
              key={pageNum}
              type="button"
              onClick={() => goToPage(pageNum)}
              style={pageButtonStyle(pageNum === safePage)}
            >
              {pageNum}
            </button>
          ))}
          {safePage < totalPages && (
            <button
              type="button"
              onClick={() => goToPage(safePage + 1)}
              style={pageButtonStyle()}
            >
              Tiếp &gt;
            </button>
          )}
        </div>
      )}

      {isAdminHR && editingRecord && (
        <div
          onClick={() => !savingEdit && setEditingRecord(null)}
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(15, 23, 42, 0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 9999,
            padding: "16px",
          }}
        >
          <form
            onSubmit={handleUpdateSubmit}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: "420px",
              backgroundColor: "#fff",
              borderRadius: "12px",
              padding: "20px",
              display: "flex",
              flexDirection: "column",
              gap: "12px",
            }}
          >
            <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 700 }}>
              Sửa ca chấm công - {editingRecord.employeeName}
            </h3>

            <label style={fieldStyle}>
              Ngày làm việc (ngày vào ca)
              <input
                type="date"
                max="9999-12-31"
                value={editingRecord.workDate}
                onChange={(e) => handleWorkDateChange(e.target.value)}
                style={inputStyle}
              />
            </label>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "10px",
              }}
            >
              <TimeSelect
                label="Giờ vào"
                value={editingRecord.checkInTime}
                onChange={(checkInTime) => updateEditing({ checkInTime })}
              />
              <TimeSelect
                label="Giờ ra"
                value={editingRecord.checkOutTime}
                onChange={(checkOutTime) => updateEditing({ checkOutTime })}
                allowEmpty
              />
            </div>

            <label style={fieldStyle}>
              Ngày tan ca (chọn ngày hôm sau nếu làm qua đêm)
              <input
                type="date"
                min={editingRecord.workDate}
                max="9999-12-31"
                disabled={!editingRecord.checkOutTime}
                value={editingRecord.checkOutDate}
                onChange={(e) =>
                  updateEditing({
                    checkOutDate: normalizeDateInput4Year(e.target.value),
                  })
                }
                style={inputStyle}
              />
            </label>

            <label style={fieldStyle}>
              Trạng thái
              <select
                value={editingRecord.status}
                onChange={(e) => updateEditing({ status: e.target.value })}
                style={inputStyle}
              >
                <option value="present">Có mặt</option>
                <option value="absent">Vắng mặt</option>
              </select>
            </label>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "8px",
                marginTop: "6px",
              }}
            >
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                disabled={savingEdit}
                style={buttonStyle("#f8fafc", "#1e293b", "1px solid #cbd5e1")}
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                style={buttonStyle("#2563eb", "#fff")}
              >
                {savingEdit ? "Đang lưu..." : "Lưu"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
