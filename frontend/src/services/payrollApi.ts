import api from "./api";

export interface PayrollRow {
  _id: string | null;
  employeeId: {
    _id: string;
    fullName: string;
    employeeCode?: string;
    position?: string;
  };
  month: string;
  totalCredit: number;
  totalHours: number;
  baseSalary: number;
  hourRate: number;
  allowance: number;
  adjustment: number;
  hourBonus: number;
  leaveDays: number;
  leaveDeduction: number;
  totalLeaveDays: number;
  total: number;
  note: string;
  status: "draft" | "finalized";
}

export interface SalaryRequestRow {
  _id: string;
  employeeId: { _id: string; fullName: string; employeeCode?: string };
  month: string;
  message: string;
  status: "pending" | "resolved" | "rejected";
  reply: string;
}

export interface PayrollEdit {
  employeeId: string;
  month: string;
  baseSalary: number;
  hourRate: number;
  allowance: number;
  adjustment: number;
  note: string;
}

export interface PayrollListResponse {
  canManage: boolean;
  monthEnded: boolean;
  currentUserId: string;
  data: PayrollRow[];
}

export interface FinalizeResponse {
  message: string;
  count: number;
  saved: number;
  total: number;
  finalizedAt: string;
}

export interface RequestListResponse {
  canManage: boolean;
  data: SalaryRequestRow[];
}

export interface MessageResponse {
  message: string;
}

// Mọi hàm bên dưới dùng chung api.ts (BASE_URL, gắn token, xử lý lỗi).
// api.ts trả về { data }, ta bóc data ra để giữ nguyên kiểu trả về cũ.

export const getPayrolls = async (month: string) => {
  const { data } = await api.get("/payroll", { params: { month } });
  return data as PayrollListResponse;
};

export const updatePayroll = async (body: PayrollEdit) => {
  const { data } = await api.put("/payroll/edit", body);
  return data as MessageResponse;
};

export const finalizePayroll = async (month: string) => {
  const { data } = await api.post("/payroll/finalize", { month });
  return data as FinalizeResponse;
};

export const getRequests = async () => {
  const { data } = await api.get("/payroll/requests");
  return data as RequestListResponse;
};

export const createRequest = async (body: {
  month: string;
  message: string;
}) => {
  const { data } = await api.post("/payroll/requests", body);
  return data as MessageResponse;
};

export const handleRequest = async (
  id: string,
  body: { status: "resolved" | "rejected"; reply: string },
) => {
  const { data } = await api.put(`/payroll/requests/${id}`, body);
  return data as MessageResponse;
};
