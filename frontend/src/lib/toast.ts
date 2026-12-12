import { toast as sonner } from "sonner";

/** Loại thông báo: thành công, lỗi hoặc thông tin. */
export type ToastKind = "success" | "error" | "info";

/** Tùy chọn thêm cho thông báo. */
export type ToastOptions = {
  /** Nút trong thông báo, vd "Hoàn tác". */
  action?: { label: string; onClick: () => void };
  /** Thời gian hiển thị (mili giây); mặc định theo sonner. */
  duration?: number;
};

/** Lớp bọc mỏng quanh sonner để hook không phụ thuộc chi tiết UI. `<Toaster />` nằm ở layout gốc. */
export function toast(message: string, kind: ToastKind = "info", options?: ToastOptions) {
  if (kind === "success") sonner.success(message, options);
  else if (kind === "error") sonner.error(message, options);
  else sonner(message, options);
}

toast.success = (m: string, options?: ToastOptions) => sonner.success(m, options);
toast.error = (m: string, options?: ToastOptions) => sonner.error(m, options);
