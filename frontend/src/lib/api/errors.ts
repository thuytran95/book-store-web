/** Một lỗi validate của trường: `loc` là đường dẫn trường, `msg` là nội dung lỗi. */
export type FieldError = { loc: (string | number)[]; msg: string; type: string };

/** Lỗi backend trả về dạng `{ error: { code, message, details } }`. Giao diện dựa vào `code`. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status = 0,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }

  /** Lỗi theo từng trường (VALIDATION_ERROR), khóa là phần cuối của `loc`. */
  get fieldErrors(): Record<string, string> {
    const fields = this.details.fields as FieldError[] | undefined;
    const out: Record<string, string> = {};
    for (const f of fields ?? []) {
      const key = String(f.loc[f.loc.length - 1]);
      if (!(key in out)) out[key] = f.msg;
    }
    return out;
  }
}

/** Kiểm tra giá trị bắt được có phải `ApiError` không. */
export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

/** True nếu `e` là `ApiError` có `code` nằm trong danh sách (vd `hasCode(e, "OUT_OF_STOCK")`). */
export function hasCode(e: unknown, ...codes: string[]): boolean {
  return isApiError(e) && codes.includes(e.code);
}

/** Đọc phản hồi lỗi thành `ApiError`; không đọc được JSON thì tạo mã `HTTP_<status>`. */
export async function parseApiError(res: Response): Promise<ApiError> {
  try {
    const body = await res.json();
    const err = body?.error;
    if (err?.code) {
      return new ApiError(err.code, err.message ?? err.code, res.status, err.details ?? {});
    }
  } catch {
    // không phải JSON hợp lệ: rơi xuống lỗi chung bên dưới
  }
  return new ApiError(`HTTP_${res.status}`, res.statusText || "Request failed", res.status);
}
