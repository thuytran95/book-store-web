import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { isApiError } from "./api/errors";

/**
 * Gán lỗi VALIDATION_ERROR (422) của server vào các trường của react-hook-form.
 * Trả về true nếu gán được ít nhất một lỗi (để biết có cần hiện toast chung hay không).
 */
export function applyServerErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
): boolean {
  if (!isApiError(error) || error.code !== "VALIDATION_ERROR") return false;
  const entries = Object.entries(error.fieldErrors);
  for (const [field, message] of entries) {
    setError(field as Path<T>, { type: "server", message });
  }
  return entries.length > 0;
}
