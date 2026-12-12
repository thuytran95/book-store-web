/** Hàm định dạng hiển thị: tiền VND, ngày giờ, tình trạng sách, trạng thái đơn, thanh toán. */

import type { components } from "./api/schema";

type OrderStatus = components["schemas"]["OrderStatus"];

// Bộ định dạng Intl dùng chung (tạo một lần cho cả ứng dụng).
const vnd = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const dateFmt = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" });
const dayFmt = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium" });

/** Định dạng số tiền VND, vd `55.000 ₫`. */
export function formatVnd(amount: number | string): string {
  return vnd.format(Number(amount));
}

/** Định dạng ngày giờ theo locale vi-VN; `withTime=false` chỉ hiện ngày. */
export function formatDate(value: string | Date, withTime = true): string {
  return (withTime ? dateFmt : dayFmt).format(typeof value === "string" ? new Date(value) : value);
}

/** Nhãn chữ cho độ mới 10-100%: Như mới / Rất tốt / Tốt / Khá / Cũ. */
export function conditionLabel(pct: number): string {
  if (pct >= 95) return "Như mới";
  if (pct >= 85) return "Rất tốt";
  if (pct >= 70) return "Tốt";
  if (pct >= 50) return "Khá";
  return "Cũ";
}

/** Nhãn tiếng Việt của từng trạng thái đơn. */
const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
  shipping: "Đang giao",
  completed: "Hoàn thành",
  cancelled: "Đã huỷ",
};

/** Lớp Tailwind (nền + chữ) theo trạng thái, dùng cho huy hiệu. */
const STATUS_COLOR: Record<OrderStatus, string> = {
  pending: "bg-amber-100 text-amber-800",
  confirmed: "bg-blue-100 text-blue-800",
  shipping: "bg-indigo-100 text-indigo-800",
  completed: "bg-green-100 text-green-800",
  cancelled: "bg-red-100 text-red-800",
};

/** Nhãn hiển thị của trạng thái đơn; màu huy hiệu tương ứng ở `orderStatusColor`. */
export const orderStatusLabel = (s: OrderStatus): string => STATUS_LABEL[s];
export const orderStatusColor = (s: OrderStatus): string => STATUS_COLOR[s];

type PaymentMethod = components["schemas"]["PaymentMethod"];

/** Nhãn đầy đủ của phương thức thanh toán. */
export function paymentLabel(method: PaymentMethod): string {
  return method === "cod" ? "Thu tiền khi giao (COD)" : "Chuyển khoản";
}

/** Dạng ngắn cho cột bảng: "COD" / "Chuyển khoản". */
export function paymentShortLabel(method: PaymentMethod): string {
  return method === "cod" ? "COD" : "Chuyển khoản";
}

/** Mã kho hiện ở giao diện admin, suy từ id sách (vd id 12 -> `MS-00012`); khớp bộ lọc tìm mã ở backend. */
export function formatStockCode(bookId: number): string {
  return `MS-${String(bookId).padStart(5, "0")}`;
}

/** Nhóm tình trạng sách dùng cho bộ lọc / huy hiệu. */
export type ConditionBand = "mint" | "good" | "fair" | "vintage";

/** Phân độ mới (%) vào nhóm: >=95 mint, >=80 good, >=60 fair, còn lại vintage. */
export function conditionBand(pct: number): ConditionBand {
  if (pct >= 95) return "mint";
  if (pct >= 80) return "good";
  if (pct >= 60) return "fair";
  return "vintage";
}

const BAND_LABEL: Record<ConditionBand, string> = {
  mint: "Rất mới",
  good: "Tốt",
  fair: "Khá",
  vintage: "Hiếm",
};

/** Nhãn kèm phần trăm theo thiết kế mẫu, vd "Tốt (85%)". */
export function conditionBandLabel(pct: number): string {
  const band = conditionBand(pct);
  return `${BAND_LABEL[band]} (${pct}%)`;
}

/** Định dạng số đếm theo locale vi-VN (dấu chấm ngăn cách hàng nghìn). */
export function formatCompactCount(n: number): string {
  return new Intl.NumberFormat("vi-VN").format(n);
}
