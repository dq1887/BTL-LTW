import { useState, useEffect } from "react";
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
  checkOutTime: string;
  status: string;
}

const PAGE_SIZE = 20;
const MAX_VISIBLE_PAGES = 7;

const normalizeDateInput4Year = (val: string) => {
  if (!val) return "";
  const parts = val.split("-");
  if (!parts[0]) return val;
  if (parts[0].length > 4) {
    parts[0] = parts[0].slice(0, 4);
  }
  return parts.join("-");
};

const timeToMinutes = (timeStr?: string) => {
  if (!timeStr || !/^\d{2}:\d{2}$/.test(timeStr.trim())) return null;
  const [h, m] = timeStr.trim().split(":").map(Number);
  return h * 60 + m;
};

const parseHourMinute = (timeStr?: string) => {
  if (!timeStr || !/^\d{2}:\d{2}$/.test(timeStr.trim())) {
    return { hour: 0, minute: "00" };
  }
  const [hStr, mStr] = timeStr.trim().split(":");
  const hour = Math.min(24, Math.max(0, Number(hStr) || 0));
  const minute = hour === 24 ? "00" : mStr;
  return { hour, minute };
};

export default function AttendancePage() {
  const [attendances, setAttendances] = useState<AttendanceRecord[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [editingRecord, setEditingRecord] =
    useState<EditAttendanceState | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const formatDateVN = (dateInput?: string | Date) => {
    if (!dateInput) return "";
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
  };

  const formatTimeVN = (dateInput?: string | Date) => {
    if (!dateInput) return "";
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Ho_Chi_Minh",
    });
  };

  const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
  const isAdminHR = currentUser?.role === "admin_hr";
  const isManagerOrAdmin =
    currentUser?.role === "admin_hr" || currentUser?.role === "manager";

  const getHeaders = () => {
    const token =
      localStorage.getItem("token") ||
      localStorage.getItem("accessToken") ||
      "";
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  const fetchAttendances = async () => {
    try {
      const res = await fetch("http://localhost:5000/api/attendances", {
        headers: getHeaders(),
      });
      const result = await res.json();

      if (!res.ok) {
        if (
          result.message?.includes("Token") ||
          result.message?.includes("hết hạn")
        ) {
          localStorage.clear();
          window.location.href = "/login";
          return;
        }
        throw new Error(result.message);
      }

      if (result.data) {
        const list: AttendanceRecord[] = result.data;
        setAttendances(list);
        const maxPage = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
        setCurrentPage((prev) => Math.min(prev, maxPage));
      }
    } catch (err: any) {
      console.error("Lỗi fetch attendances:", err);
      setMessage(`❌ ${err.message || "Lỗi tải dữ liệu"}`);
    }
  };

  useEffect(() => {
    fetchAttendances();
  }, []);

  const totalPages = Math.max(1, Math.ceil(attendances.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const goToPage = (page: number) => {
    const nextPage = Math.max(1, Math.min(totalPages, page));
    setCurrentPage(nextPage);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleCheckIn = async () => {
    setLoading(true);
    try {
      const res = await fetch(
        "http://localhost:5000/api/attendances/check-in",
        {
          method: "POST",
          headers: getHeaders(),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Lỗi check-in");
      setMessage(`✅ ${data.message || "Vào ca thành công!"}`);
      fetchAttendances();
    } catch (err: any) {
      setMessage(`❌ ${err.message}`);
    } finally {
      setLoading(false);
      setTimeout(() => setMessage(""), 4000);
    }
  };

  const handleCheckOut = async () => {
    setLoading(true);
    try {
      const res = await fetch(
        "http://localhost:5000/api/attendances/check-out",
        {
          method: "POST",
          headers: getHeaders(),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Lỗi check-out");
      setMessage(
        `✅ ${data.message || "Tan ca thành công! Ca làm đã được chốt giờ."}`,
      );
      fetchAttendances();
    } catch (err: any) {
      setMessage(`❌ ${err.message}`);
    } finally {
      setLoading(false);
      setTimeout(() => setMessage(""), 4000);
    }
  };

  const handleOpenEdit = (att: AttendanceRecord) => {
    if (!isAdminHR) return;
    setEditingRecord({
      id: att._id,
      employeeName: att.employeeId?.fullName || "Nhân viên",
      workDate: normalizeDateInput4Year(
        att.workDate || formatDateVN(att.checkInAt),
      ),
      checkInTime: formatTimeVN(att.checkInAt) || "00:00",
      checkOutTime: formatTimeVN(att.checkOutAt),
      status: att.status || "present",
    });
  };

  const handleUpdateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdminHR || !editingRecord) return;

    const cleanDate = normalizeDateInput4Year(editingRecord.workDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      setMessage("❌ Năm làm việc chỉ được gồm đúng 4 chữ số!");
      setTimeout(() => setMessage(""), 4000);
      return;
    }

    const inMins = timeToMinutes(editingRecord.checkInTime);
    const outMins = timeToMinutes(editingRecord.checkOutTime);
    if (inMins !== null && outMins !== null && outMins <= inMins) {
      setMessage("❌ Giờ ra phải lớn hơn giờ vào!");
      setTimeout(() => setMessage(""), 4000);
      return;
    }

    setSavingEdit(true);
    try {
      const res = await fetch(
        `http://localhost:5000/api/attendances/${editingRecord.id}`,
        {
          method: "PATCH",
          headers: getHeaders(),
          body: JSON.stringify({
            workDate: cleanDate,
            checkInTime: editingRecord.checkInTime,
            checkOutTime: editingRecord.checkOutTime,
            status: editingRecord.status,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Lỗi sửa ca chấm công");
      setEditingRecord(null);
      setMessage(`✅ ${data.message || "Đã cập nhật ca chấm công!"}`);
      fetchAttendances();
    } catch (err: any) {
      setMessage(`❌ ${err.message}`);
    } finally {
      setSavingEdit(false);
      setTimeout(() => setMessage(""), 4000);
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
      const res = await fetch(
        `http://localhost:5000/api/attendances/${att._id}`,
        {
          method: "DELETE",
          headers: getHeaders(),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Lỗi xóa ca chấm công");
      setMessage(`✅ ${data.message || "Đã xóa ca chấm công!"}`);
      fetchAttendances();
    } catch (err: any) {
      setMessage(`❌ ${err.message}`);
    } finally {
      setLoading(false);
      setTimeout(() => setMessage(""), 4000);
    }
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

  const inParsed = editingRecord
    ? parseHourMinute(editingRecord.checkInTime)
    : { hour: 0, minute: "00" };
  const outParsed = editingRecord
    ? parseHourMinute(editingRecord.checkOutTime || "00:00")
    : { hour: 0, minute: "00" };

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
            fontWeight: "700",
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
            onClick={handleCheckIn}
            disabled={loading}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              padding: "9px 18px",
              backgroundColor: "#2563eb",
              color: "#fff",
              border: "none",
              borderRadius: "8px",
              fontWeight: "600",
              fontSize: "14px",
              cursor: "pointer",
            }}
          >
            <Icon name="check" size={16} /> Vào ca
          </button>
          <button
            onClick={handleCheckOut}
            disabled={loading}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              padding: "9px 18px",
              backgroundColor: "#10b981",
              color: "#fff",
              border: "none",
              borderRadius: "8px",
              fontWeight: "600",
              fontSize: "14px",
              cursor: "pointer",
            }}
          >
            <Icon name="clock" size={16} /> Tan ca
          </button>
        </div>
      </div>

      {message && (
        <div
          style={{
            padding: "12px 16px",
            backgroundColor: isErrorMessage ? "#fef2f2" : "#eff6ff",
            border: `1px solid ${isErrorMessage ? "#fecaca" : "#bfdbfe"}`,
            color: isErrorMessage ? "#b91c1c" : "#1d4ed8",
            borderRadius: "8px",
            marginBottom: "20px",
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
                fontWeight: "600",
              }}
            >
              {isManagerOrAdmin && (
                <th style={{ padding: "14px 16px" }}>Nhân viên</th>
              )}
              <th style={{ padding: "14px 16px" }}>Giờ bắt đầu</th>
              <th style={{ padding: "14px 16px" }}>Giờ kết thúc</th>
              <th style={{ padding: "14px 16px" }}>Thời gian làm</th>
              <th style={{ padding: "14px 16px" }}>Thời gian chuẩn</th>
              <th style={{ padding: "14px 16px" }}>Tăng ca</th>
              <th style={{ padding: "14px 16px" }}>Trạng thái</th>
              {isAdminHR && <th style={{ padding: "14px 16px" }}>Thao tác</th>}
            </tr>
          </thead>
          <tbody style={{ color: "#334155" }}>
            {paginatedAttendances.length > 0 ? (
              paginatedAttendances.map((att) => {
                const standardMins = att.standardMinutes ?? 0;
                const overtimeMins = att.overtimeMinutes ?? 0;
                const isAbsent = att.status === "absent";

                return (
                  <tr
                    key={att._id}
                    style={{ borderBottom: "1px solid #f1f5f9" }}
                  >
                    {isManagerOrAdmin && (
                      <td style={{ padding: "14px 16px" }}>
                        <div style={{ fontWeight: "600", color: "#0f172a" }}>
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
                    <td style={{ padding: "14px 16px", color: "#2563eb" }}>
                      {att.checkInAt ? (
                        <>
                          <span style={{ fontWeight: "700", fontSize: "15px" }}>
                            {new Date(att.checkInAt).toLocaleTimeString(
                              "vi-VN",
                              {
                                hour: "2-digit",
                                minute: "2-digit",
                              },
                            )}
                          </span>
                          <br />
                          <span style={{ fontSize: "12px", color: "#64748b" }}>
                            {formatDateVN(att.checkInAt) || att.workDate}
                          </span>
                        </>
                      ) : (
                        <span style={{ color: "#94a3b8" }}>--:--</span>
                      )}
                    </td>

                    <td style={{ padding: "14px 16px", color: "#059669" }}>
                      {att.checkOutAt ? (
                        <>
                          <span style={{ fontWeight: "700", fontSize: "15px" }}>
                            {new Date(att.checkOutAt).toLocaleTimeString(
                              "vi-VN",
                              {
                                hour: "2-digit",
                                minute: "2-digit",
                              },
                            )}
                          </span>
                          <br />
                          <span
                            style={{
                              fontSize: "12px",
                              fontWeight:
                                formatDateVN(att.checkOutAt) !== att.workDate
                                  ? "600"
                                  : "normal",
                              color:
                                formatDateVN(att.checkOutAt) !== att.workDate
                                  ? "#ea580c"
                                  : "#64748b",
                            }}
                          >
                            {formatDateVN(att.checkOutAt)}
                          </span>
                        </>
                      ) : (
                        <span style={{ color: "#94a3b8" }}>--:--</span>
                      )}
                    </td>

                    <td style={{ padding: "14px 16px" }}>
                      {att.minutesWorked || 0} phút
                    </td>

                    <td style={{ padding: "14px 16px", fontWeight: "700" }}>
                      <span style={{ color: "#0f172a" }}>
                        {standardMins} phút
                      </span>
                    </td>

                    <td style={{ padding: "14px 16px" }}>
                      {overtimeMins > 0 ? (
                        <span style={{ color: "#16a34a", fontWeight: "bold" }}>
                          +{overtimeMins} phút
                        </span>
                      ) : (
                        <span style={{ color: "#94a3b8" }}>0 phút</span>
                      )}
                    </td>

                    <td style={{ padding: "14px 16px" }}>
                      <span
                        style={{
                          padding: "4px 10px",
                          borderRadius: "20px",
                          fontSize: "12px",
                          fontWeight: "600",
                          backgroundColor: isAbsent ? "#fee2e2" : "#dcfce7",
                          color: isAbsent ? "#b91c1c" : "#15803d",
                        }}
                      >
                        {isAbsent ? "Vắng mặt" : "Có mặt"}
                      </span>
                    </td>

                    {isAdminHR && (
                      <td
                        style={{ padding: "14px 16px", whiteSpace: "nowrap" }}
                      >
                        <div style={{ display: "flex", gap: "8px" }}>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(att)}
                            style={{
                              padding: "5px 10px",
                              borderRadius: "6px",
                              border: "1px solid #cbd5e1",
                              backgroundColor: "#f8fafc",
                              color: "#1e293b",
                              fontSize: "12px",
                              fontWeight: "600",
                              cursor: "pointer",
                            }}
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(att)}
                            disabled={loading}
                            style={{
                              padding: "5px 10px",
                              borderRadius: "6px",
                              border: "1px solid #fecaca",
                              backgroundColor: "#fef2f2",
                              color: "#dc2626",
                              fontSize: "12px",
                              fontWeight: "600",
                              cursor: "pointer",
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
                  colSpan={(isManagerOrAdmin ? 7 : 6) + (isAdminHR ? 1 : 0)}
                  style={{
                    textAlign: "center",
                    padding: "36px",
                    color: "#94a3b8",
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
              style={{
                height: "34px",
                padding: "0 12px",
                borderRadius: "8px",
                border: "1px solid #e2e8f0",
                backgroundColor: "#ffffff",
                color: "#334155",
                fontSize: "13px",
                fontWeight: "600",
                cursor: "pointer",
              }}
            >
              &lt; Trước
            </button>
          )}

          {visiblePages.map((pageNum) => {
            const isActive = pageNum === safePage;
            return (
              <button
                key={pageNum}
                type="button"
                onClick={() => goToPage(pageNum)}
                style={{
                  minWidth: "34px",
                  height: "34px",
                  padding: "0 8px",
                  borderRadius: "8px",
                  border: isActive ? "1px solid #f97316" : "1px solid #e2e8f0",
                  backgroundColor: isActive ? "#f97316" : "#ffffff",
                  color: isActive ? "#ffffff" : "#334155",
                  fontSize: "13px",
                  fontWeight: "700",
                  cursor: "pointer",
                }}
              >
                {pageNum}
              </button>
            );
          })}

          {safePage < totalPages && (
            <button
              type="button"
              onClick={() => goToPage(safePage + 1)}
              style={{
                height: "34px",
                padding: "0 12px",
                borderRadius: "8px",
                border: "1px solid #e2e8f0",
                backgroundColor: "#ffffff",
                color: "#334155",
                fontSize: "13px",
                fontWeight: "600",
                cursor: "pointer",
              }}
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
            <h3 style={{ margin: 0, fontSize: "16px", fontWeight: "700" }}>
              Sửa ca chấm công - {editingRecord.employeeName}
            </h3>

            <label
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "4px",
                fontSize: "13px",
              }}
            >
              Ngày làm việc
              <input
                type="date"
                max="9999-12-31"
                value={editingRecord.workDate}
                onChange={(e) =>
                  setEditingRecord({
                    ...editingRecord,
                    workDate: normalizeDateInput4Year(e.target.value),
                  })
                }
                style={{
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "10px",
              }}
            >
              <label
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                  fontSize: "13px",
                }}
              >
                Giờ vào
                <div
                  style={{ display: "flex", alignItems: "center", gap: "4px" }}
                >
                  <select
                    value={String(inParsed.hour)}
                    onChange={(e) => {
                      const h = Number(e.target.value);
                      const m = h === 24 ? "00" : inParsed.minute;
                      const nextIn = `${String(h).padStart(2, "0")}:${m}`;
                      const inM = timeToMinutes(nextIn);
                      const outM = timeToMinutes(editingRecord.checkOutTime);
                      const shouldClearOut =
                        inM !== null && outM !== null && outM <= inM;
                      setEditingRecord({
                        ...editingRecord,
                        checkInTime: nextIn,
                        checkOutTime: shouldClearOut
                          ? ""
                          : editingRecord.checkOutTime,
                      });
                    }}
                    style={{
                      padding: "8px 6px",
                      borderRadius: "6px",
                      border: "1px solid #cbd5e1",
                      flex: 1,
                    }}
                  >
                    {Array.from({ length: 25 }, (_, i) => (
                      <option key={i} value={i}>
                        {i}h
                      </option>
                    ))}
                  </select>
                  <select
                    disabled={inParsed.hour === 24}
                    value={inParsed.minute}
                    onChange={(e) => {
                      const nextIn = `${String(inParsed.hour).padStart(2, "0")}:${e.target.value}`;
                      const inM = timeToMinutes(nextIn);
                      const outM = timeToMinutes(editingRecord.checkOutTime);
                      const shouldClearOut =
                        inM !== null && outM !== null && outM <= inM;
                      setEditingRecord({
                        ...editingRecord,
                        checkInTime: nextIn,
                        checkOutTime: shouldClearOut
                          ? ""
                          : editingRecord.checkOutTime,
                      });
                    }}
                    style={{
                      padding: "8px 6px",
                      borderRadius: "6px",
                      border: "1px solid #cbd5e1",
                      flex: 1,
                    }}
                  >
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
              </label>

              <label
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                  fontSize: "13px",
                }}
              >
                Giờ ra
                <div
                  style={{ display: "flex", alignItems: "center", gap: "4px" }}
                >
                  <select
                    value={String(outParsed.hour)}
                    onChange={(e) => {
                      const h = Number(e.target.value);
                      const m = h === 24 ? "00" : outParsed.minute;
                      setEditingRecord({
                        ...editingRecord,
                        checkOutTime: `${String(h).padStart(2, "0")}:${m}`,
                      });
                    }}
                    style={{
                      padding: "8px 6px",
                      borderRadius: "6px",
                      border: "1px solid #cbd5e1",
                      flex: 1,
                    }}
                  >
                    {Array.from({ length: 25 }, (_, i) => (
                      <option key={i} value={i}>
                        {i}h
                      </option>
                    ))}
                  </select>
                  <select
                    disabled={outParsed.hour === 24}
                    value={outParsed.minute}
                    onChange={(e) => {
                      setEditingRecord({
                        ...editingRecord,
                        checkOutTime: `${String(outParsed.hour).padStart(2, "0")}:${e.target.value}`,
                      });
                    }}
                    style={{
                      padding: "8px 6px",
                      borderRadius: "6px",
                      border: "1px solid #cbd5e1",
                      flex: 1,
                    }}
                  >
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
              </label>
            </div>

            <label
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "4px",
                fontSize: "13px",
              }}
            >
              Trạng thái
              <select
                value={editingRecord.status}
                onChange={(e) =>
                  setEditingRecord({ ...editingRecord, status: e.target.value })
                }
                style={{
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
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
                style={{
                  padding: "7px 14px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  backgroundColor: "#f8fafc",
                  cursor: "pointer",
                }}
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                style={{
                  padding: "7px 14px",
                  borderRadius: "6px",
                  border: "none",
                  backgroundColor: "#2563eb",
                  color: "#fff",
                  fontWeight: "600",
                  cursor: "pointer",
                }}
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
