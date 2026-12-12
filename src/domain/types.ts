export interface Person {
  id: string;
  name: string;
}

export interface Expense {
  id: string;
  name: string;
  /** Số tiền (đồng, số nguyên) lưu dạng chuỗi để giữ độ chính xác. */
  amount: string;
  payerId: string;
  participantIds: string[];
}

export interface Bill {
  id: string;
  name: string;
  /** Thời điểm tạo bill, ISO 8601. */
  date: string;
  people: Person[];
  expenses: Expense[];
  /** Mã ngân hàng nhận tiền (tùy chọn), xem BANK_NAMES. */
  bankCode?: string;
  /** Số tài khoản nhận tiền (tùy chọn). */
  accountNumber?: string;
  /** Tên chủ tài khoản (tùy chọn), hiển thị trên QR. */
  accountName?: string;
  /** Người đại diện thu tiền rồi chuyển lại cho ai cần nhận. Tài khoản nhận tiền là của người này. */
  collectorId?: string;
}

export interface Settlement {
  personId: string;
  personName: string;
  /** Dương: cần nhận thêm. Âm: cần trả thêm. */
  amountOwed: string;
}

export interface Transaction {
  from: string;
  to: string;
  amount: string;
}
