import { cookies } from "next/headers";
import { createApi, SERVER_API_URL } from "./client";
import { parseApiError } from "./errors";

/**
 * Client có kiểu cho Server Components / route handler.
 * Chuyển tiếp cookie của request tới API, luôn `no-store`. Không refresh được vì không đặt được cookie.
 */
export async function serverApi() {
  const cookie = (await cookies()).toString();
  return createApi(async (req) => {
    if (cookie) req.headers.set("cookie", cookie);
    const res = await fetch(req, { cache: "no-store" });
    if (!res.ok) throw await parseApiError(res);
    return res;
  }, SERVER_API_URL);
}

/**
 * Giống serverApi nhưng không gửi cookie, dùng cho trang danh mục công khai.
 * Truyền `revalidate` (giây) để cache (ISR); bỏ trống thì luôn lấy dữ liệu mới (no-store).
 */
export function publicApi(revalidate?: number) {
  return createApi(async (req) => {
    const res = await fetch(
      req,
      revalidate === undefined ? { cache: "no-store" } : { next: { revalidate } },
    );
    if (!res.ok) throw await parseApiError(res);
    return res;
  }, SERVER_API_URL);
}
