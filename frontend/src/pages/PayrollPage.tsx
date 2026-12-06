import { useEffect, useMemo, useState } from "react";
import {
  createRequest,
  deleteRequest,
  finalizePayroll,
  getPayrolls,
  getRequests,
  handleRequest,
  updatePayroll,
  type PayrollRow,
  type SalaryRequestRow,
} from "../services/payrollApi";
import "./PayrollPage.css";

const money = (n: number) => (n ?? 0).toLocaleString("vi-VN") + " đ";
const signed = (n: number) => (n > 0 ? "+" : "") + money(n);
const PAGE_SIZE = 12;
const REFRESH_MS = 30_000;
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const initial = (name?: string) =>
  (name || "?").trim().split(/\s+/).pop()!.charAt(0).toUpperCase();
const REQUEST_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "Chờ xử lý", cls: "pending" },
  resolved: { label: "Đã xử lý", cls: "resolved" },
  rejected: { label: "Từ chối", cls: "rejected" },
};
const getErr = (e: unknown) =>
  e instanceof Error ? e.message : "Đã có lỗi xảy ra!";
const detectDark = (): boolean => {
  if (typeof document === "undefined") return true;
  const el = document.querySelector(".page-content") || document.body;
  const m = getComputedStyle(el).color.match(/[\d.]+/g);
  if (!m || m.length < 3) return true;
  const [r, g, b] = m.map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b > 140;
};
type NumberField = "baseSalary" | "hourRate" | "allowance" | "adjustment";

const FIELDS: { key: NumberField; label: string }[] = [
  { key: "baseSalary", label: "Lương cơ bản" },
  { key: "hourRate", label: "Thưởng mỗi giờ" },
  { key: "allowance", label: "Phụ cấp" },
  { key: "adjustment", label: "Điều chỉnh (+/-)" },
];
export default function PayrollPage() {
  const [month, setMonth] = useState(thisMonth());
  const [rows, setRows] = useState<PayrollRow[]>([]);
  const [requests, setRequests] = useState<SalaryRequestRow[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [monthEnded, setMonthEnded] = useState(false);
  const [currentUserId, setCurrentUserId] = useState("");
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState<PayrollRow | null>(null);
  const [reqMsg, setReqMsg] = useState("");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [finalizing, setFinalizing] = useState(false);
  const [isDark, setIsDark] = useState(detectDark);
  const [page, setPage] = useState(1);
  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      setIsDark(detectDark());
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIsDark(detectDark()), 400);
    };
    const observer = new MutationObserver(check);
    const opts = {
      attributes: true,
      subtree: true,
      attributeFilter: ["class", "data-theme", "style"],
    };
    observer.observe(document.documentElement, opts);
    observer.observe(document.body, opts);

    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);
  const reload = () => {
    setLoading(true);
    setReloadKey((k) => k + 1);
  };

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const [p, r] = await Promise.all([getPayrolls(month), getRequests()]);
        if (cancelled) return;
        setRows(p.data);
        setCanManage(p.canManage);
        setMonthEnded(p.monthEnded);
        setCurrentUserId(p.currentUserId);
        setRequests(r.data);
      } catch (e) {
        if (!cancelled) alert(getErr(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [month, reloadKey]);
  useEffect(() => {
    const timer = window.setInterval(async () => {
      if (document.hidden || editing) return;
      try {
        const p = await getPayrolls(month);
        setRows(p.data);
        setMonthEnded(p.monthEnded);
      } catch {
      }
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [month, editing]);
  const sttMap = useMemo(
    () => new Map(rows.map((r, i) => [r.employeeId._id, i + 1])),
    [rows],
  );
  const visibleRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (!term) return true;
      return (
        (r.employeeId?.fullName || "").toLowerCase().includes(term) ||
        (r.employeeId?.employeeCode || "").toLowerCase().includes(term) ||
        (r.employeeId?.position || "").toLowerCase().includes(term)
      );
    });
    return filtered;
  }, [rows, search]);
  const totalPages = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = visibleRows.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const hasData = rows.length > 0;
  const monthLabel = month.split("-").reverse().join("/");
  const finalizedCount = monthEnded
    ? rows.filter((r) => r.status === "finalized").length
    : 0;
  const draftCount = rows.length - finalizedCount;
  const allFinalized = hasData && monthEnded && draftCount === 0;
  const totalPay = rows.reduce((s, r) => s + (r.total || 0), 0);
  const totalHours = rows.reduce((s, r) => s + (r.totalHours || 0), 0);
  const totalCredit = rows.reduce((s, r) => s + (r.totalCredit || 0), 0);

  const totalBase = rows.reduce((s, r) => s + (r.baseSalary || 0), 0);
  const totalHourBonus = rows.reduce((s, r) => s + (r.hourBonus || 0), 0);
  const fixedPlusHours = totalBase + totalHourBonus;
  const onFinalize = async () => {
    if (
      !confirm(
        `Chốt lương tháng ${month} cho ${draftCount} bảng lương chưa chốt và lưu vào cơ sở dữ liệu?`,
      )
    )
      return;
    try {
      setFinalizing(true);
      const res = await finalizePayroll(month);
      setNotice(
        `✔ Đã lưu vào cơ sở dữ liệu ${res.count} bảng lương. Tháng ${month} hiện có ${res.saved} bảng đã chốt, tổng chi lương ${money(res.total)}.`,
      );
      reload();
    } catch (e) {
      alert(getErr(e));
    } finally {
      setFinalizing(false);
    }
  };
  const onSave = async () => {
    if (!editing) return;
    try {
      await updatePayroll({
        employeeId: editing.employeeId._id,
        month,
        baseSalary: Number(editing.baseSalary),
        hourRate: Number(editing.hourRate),
        allowance: Number(editing.allowance),
        adjustment: Number(editing.adjustment),
        note: editing.note,
      });
      setNotice(
        `✔ Đã lưu thay đổi lương của ${editing.employeeId.fullName}. Phiếu lương chuyển về Nháp, hãy bấm "Chốt lương tháng" để chốt lại.`,
      );
      setEditing(null);
      reload();
    } catch (e) {
      alert(getErr(e));
    }
  };
  const onSendRequest = async () => {
    try {
      await createRequest({ month, message: reqMsg });
      setReqMsg("");
      reload();
    } catch (e) {
      alert(getErr(e));
    }
  };
  const onHandle = async (id: string, status: "resolved" | "rejected") => {
    const reply = prompt("Phản hồi cho nhân viên (có thể bỏ trống):") ?? "";
    try {
      await handleRequest(id, { status, reply });
      reload();
    } catch (e) {
      alert(getErr(e));
    }
  };
  const onCancelRequest = async (id: string) => {
    if (!confirm("Hủy yêu cầu này?")) return;
    try {
      await deleteRequest(id);
      reload();
    } catch (e) {
      alert(getErr(e));
    }
  };
  const preview = editing
    ? Number(editing.baseSalary) +
      Math.round(editing.totalHours * Number(editing.hourRate)) +
      Number(editing.allowance) +
      Number(editing.adjustment) -
      (editing.leaveDeduction || 0)
    : 0;
  
  return (
    <div className="pay-page" data-pay-theme={isDark ? "dark" : "light"}>
      <div className="pay-header">
        <div>
          <h1>💰 Bảng lương</h1>
          <p className="pay-sub">
            {canManage
              ? "Lương tính tự động từ chấm công. Dữ liệu chỉ được lưu vào cơ sở dữ liệu khi bấm Chốt lương"
              : "Lương được tính tự động từ dữ liệu chấm công trong tháng"}
          </p>
        </div>
        <div className="pay-tools">
          <input
            type="month"
            value={month}
            onChange={(e) => {
              setLoading(true);
              setNotice("");
              setPage(1);
              setMonth(e.target.value);
            }}
            className="pay-input"
          />
          {canManage && hasData && (
            <input
              type="text"
              placeholder="🔍 Tìm nhân viên..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="pay-input pay-search"
            />
          )}
          {canManage && (
            <button
              onClick={onFinalize}
              disabled={
                !hasData || !monthEnded || allFinalized || loading || finalizing
              }
              title={
                !monthEnded
                  ? "Chỉ chốt được lương sau khi hết tháng"
                  : undefined
              }
              className="pay-btn green"
            >
              {finalizing
                ? "Đang lưu..."
                : !hasData
                  ? "Chưa có dữ liệu để chốt"
                  : !monthEnded
                    ? "Chưa hết tháng, chưa thể chốt"
                    : allFinalized
                      ? "✔ Đã chốt lương"
                      : `Chốt lương tháng (${draftCount})`}
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="pay-notice">
          <span>{notice}</span>
          <button onClick={() => setNotice("")} aria-label="Đóng">
            ✕
          </button>
        </div>
      )}

      {!loading && !hasData && (
        <div className="pay-nodata">
          <div className="pay-nodata-icon">📭</div>
          <h3>Không có dữ liệu</h3>
          <p>
            Tháng {monthLabel} chưa có dữ liệu chấm công nên chưa tính lương.
            Chọn tháng khác hoặc chờ nhân viên chấm công.
          </p>
        </div>
      )}

      {(loading || hasData) && (
        <div className="pay-stats">
          {canManage ? (
            <>
              <div className="pay-stat">
                <span className="pay-stat-label">Số nhân viên</span>
                <span className="pay-stat-value">{rows.length}</span>
              </div>
              <div className="pay-stat">
                <span className="pay-stat-label">Tổng lương cứng</span>
                <span className="pay-stat-value">{money(fixedPlusHours)}</span>
                <span className="pay-stat-sub">
                  Lương cơ bản {money(totalBase)}
                  <br />
                  {totalHours.toFixed(1)} giờ làm · thưởng giờ{" "}
                  {signed(totalHourBonus)}
                </span>
              </div>
              <div className="pay-stat accent">
                <span className="pay-stat-label">Tổng chi lương</span>
                <span className="pay-stat-value">{money(totalPay)}</span>
                <span className="pay-stat-sub">
                  Gồm cả phụ cấp và điều chỉnh
                </span>
              </div>
              <div className="pay-stat">
                <span className="pay-stat-label">Đã chốt</span>
                <span className="pay-stat-value">
                  {finalizedCount}/{rows.length}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="pay-stat">
                <span className="pay-stat-label">Tổng công</span>
                <span className="pay-stat-value">{totalCredit.toFixed(1)}</span>
              </div>
              <div className="pay-stat">
                <span className="pay-stat-label">Tổng giờ làm</span>
                <span className="pay-stat-value">
                  {totalHours.toFixed(1)} giờ
                </span>
              </div>
              <div className="pay-stat accent">
                <span className="pay-stat-label">Thực nhận</span>
                <span className="pay-stat-value">{money(totalPay)}</span>
              </div>
            </>
          )}
        </div>
      )}

      {(loading || hasData) && (
        <div className="pay-grid">
          {loading &&
            Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="pc skeleton">
                <div className="sk-line w60" />
                <div className="sk-line w40 big" />
                <div className="sk-line" />
                <div className="sk-line" />
                <div className="sk-line w80" />
              </div>
            ))}

          {!loading && visibleRows.length === 0 && (
            <div className="pay-empty">Không tìm thấy nhân viên phù hợp</div>
          )}

          {!loading &&
            pageRows.map((r) => {
              const isMe = r.employeeId?._id === currentUserId;
              const isFinal = r.status === "finalized";
              return (
                <div
                  key={r.employeeId._id}
                  className={`pc ${isMe ? "me" : ""} ${isFinal ? "final" : ""}`}
                >
                  <span className="pc-stt">
                    #{sttMap.get(r.employeeId._id)}
                  </span>
                  <div className="pc-top">
                    <span className="pay-avatar">
                      {initial(r.employeeId?.fullName)}
                    </span>
                    <div className="pc-id">
                      <div className="pc-name">
                        {r.employeeId?.fullName}
                        {isMe && <span className="pay-me">Bạn</span>}
                      </div>
                      <div className="pc-sub">
                        {r.employeeId?.employeeCode} ·{" "}
                        {r.employeeId?.position || "Nhân viên"}
                      </div>
                    </div>
                    <span className={`pay-pill ${isFinal ? "final" : "draft"}`}>
                      {isFinal ? "Đã chốt" : "Nháp"}
                    </span>
                  </div>

                  <div className="pc-net">
                    <span className="pc-net-label">Thực nhận</span>
                    <span className="pc-net-value">{money(r.total)}</span>
                  </div>

                  <div className="pc-meta">
                    <span>⏱ {r.totalHours} giờ</span>

                  </div>

                  <ul className="pc-lines">
                    <li>
                      <span>Lương cơ bản</span>
                      <b>{money(r.baseSalary)}</b>
                    </li>
                    <li>
                      <span>
                        Thưởng giờ ({r.totalHours}h ×{" "}
                        {r.hourRate.toLocaleString("vi-VN")})
                      </span>
                      <b className="plus">{signed(r.hourBonus)}</b>
                    </li>
                    <li>
                      <span>Phụ cấp</span>
                      <b className="plus">{signed(r.allowance)}</b>
                    </li>
                    <li className="leave-row">
                      <span>
                        Nghỉ bị trừ ({r.leaveDays ?? 0} ngày)
                        <small>
                          {(r.leaveDays ?? 0) > 0
                            ? `Trừ ${r.leaveDays * 100}k (100k/ngày)`
                            : "Không bị trừ"}
                        </small>
                      </span>
                      <b className={(r.leaveDeduction ?? 0) > 0 ? "minus" : ""}>
                        {(r.leaveDeduction ?? 0) > 0
                          ? "-" + money(r.leaveDeduction)
                          : "0 đ"}
                      </b>
                    </li>
                    <li className="leave-row">
                      <span>
                        Tổng số ngày nghỉ
                        <small>Gồm nghỉ có lương và không lương</small>
                      </span>
                      <b>{r.totalLeaveDays ?? 0} ngày</b>
                    </li>
                    <li>
                      <span>Điều chỉnh</span>
                      <b
                        className={
                          r.adjustment > 0
                            ? "plus"
                            : r.adjustment < 0
                              ? "minus"
                              : ""
                        }
                      >
                        {r.adjustment === 0 ? "0 đ" : signed(r.adjustment)}
                      </b>
                    </li>
                  </ul>

                  {r.note && <p className="pc-note">📝 {r.note}</p>}

                  {canManage && (
                    <button
                      onClick={() => setEditing({ ...r })}
                      className="pay-edit pc-btn"
                    >
                      ✏️ Sửa lương
                    </button>
                  )}
                </div>
              );
            })}
        </div>
      )}

      {!loading && totalPages > 1 && (
        <div className="pay-pager">
          <button
            disabled={currentPage === 1}
            onClick={() => setPage(currentPage - 1)}
          >
            ‹
          </button>
          {Array.from({ length: totalPages }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              className={n === currentPage ? "active" : ""}
              onClick={() => setPage(n)}
            >
              {n}
            </button>
          ))}
          <button
            disabled={currentPage === totalPages}
            onClick={() => setPage(currentPage + 1)}
          >
            ›
          </button>
        </div>
      )}

      {!canManage && (
        <div className="pay-card">
          <h2>📨 Gửi yêu cầu sửa lương cho kế toán</h2>
          <textarea
            value={reqMsg}
            onChange={(e) => setReqMsg(e.target.value)}
            rows={3}
            placeholder="Ví dụ: Ngày 05 tôi làm đủ ca nhưng bị thiếu công..."
            className="pay-textarea"
          />
          <div>
            <button
              onClick={onSendRequest}
              disabled={!reqMsg.trim()}
              className="pay-btn blue"
            >
              Gửi kế toán
            </button>
          </div>
        </div>
      )}

      <div className="pay-section">
        <h2>{canManage ? "📥 Yêu cầu từ nhân viên" : "📋 Yêu cầu của tôi"}</h2>
        {requests.length === 0 && (
          <p className="pay-muted">Chưa có yêu cầu nào.</p>
        )}
        {requests.map((q) => (
          <div key={q._id} className="pay-request">
            <div className="pay-request-head">
              <b>{q.employeeId?.fullName}</b>
              <span className="pay-muted">Tháng {q.month}</span>
              <span
                className={`pay-pill ${REQUEST_STATUS[q.status].cls} right`}
              >
                {REQUEST_STATUS[q.status].label}
              </span>
            </div>
            <p>{q.message}</p>
            {q.reply && <p className="pay-muted">💬 Phản hồi: {q.reply}</p>}
            {canManage && q.status === "pending" && (
              <div className="pay-request-actions">
                <button
                  onClick={() => onHandle(q._id, "resolved")}
                  className="pay-link green"
                >
                  ✔ Đã xử lý
                </button>
                <button
                  onClick={() => onHandle(q._id, "rejected")}
                  className="pay-link red"
                >
                  ✖ Từ chối
                </button>
              </div>
            )}
            {!canManage && q.status === "pending" && (
              <div className="pay-request-actions">
                <button
                  onClick={() => onCancelRequest(q._id)}
                  className="pay-link red"
                >
                  🗑 Hủy yêu cầu
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {editing && (
        <div className="pay-overlay" onClick={() => setEditing(null)}>
          <div className="pay-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Sửa lương: {editing.employeeId?.fullName}</h3>
            <p className="pay-muted">
              Tháng {editing.month} · {editing.totalHours} giờ làm
            </p>
            {editing.status === "finalized" && (
              <p className="warn">
                Phiếu này đã chốt. Sau khi lưu, phiếu sẽ chuyển về Nháp và bạn
                cần bấm "Chốt lương tháng" để chốt lại.
              </p>
            )}
            {FIELDS.map((f) => (
              <label key={f.key}>
                {f.label}
                <input
                  type="number"
                  value={editing[f.key]}
                  onChange={(e) =>
                    setEditing({ ...editing, [f.key]: Number(e.target.value) })
                  }
                  className="pay-input"
                />
              </label>
            ))}
            <label>
              Ghi chú
              <input
                value={editing.note || ""}
                onChange={(e) =>
                  setEditing({ ...editing, note: e.target.value })
                }
                className="pay-input"
              />
            </label>
            <div className="pay-preview">
              Thực nhận dự kiến: <b>{money(preview)}</b>
            </div>
            <div className="pay-modal-actions">
              <button
                onClick={() => setEditing(null)}
                className="pay-btn ghost"
              >
                Hủy
              </button>
              <button onClick={onSave} className="pay-btn blue">
                Lưu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
