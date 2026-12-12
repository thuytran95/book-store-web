import createClient from "openapi-fetch";
import type { paths } from "./schema";
import { parseApiError } from "./errors";

/** Địa chỉ gốc của backend cho trình duyệt (không kèm `/api/v1`). */
export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
/** Địa chỉ backend cho Server Components (trong Docker dùng tên service, không dùng localhost). */
export const SERVER_API_URL = process.env.API_INTERNAL_URL ?? API_URL;

/** Các endpoint xác thực: nếu trả 401 thì không thử refresh token. */
const AUTH_SKIP_REFRESH = [
  "/api/v1/auth/login",
  "/api/v1/auth/register",
  "/api/v1/auth/refresh",
  "/api/v1/auth/password/",
];
/** 401 ở đây nghĩa là "chưa đăng nhập" chứ không phải "hết phiên": không chuyển hướng. */
const AUTH_NO_REDIRECT = ["/api/v1/me"];

/** Promise refresh đang chạy; dùng chung để nhiều request 401 cùng lúc chỉ refresh một lần. */
let refreshing: Promise<boolean> | null = null;

/** Gọi `POST /auth/refresh` (một lần cho mọi request đồng thời). Trả về true nếu cấp lại cookie thành công. */
function refreshOnce(): Promise<boolean> {
  refreshing ??= fetch(`${API_URL}/api/v1/auth/refresh`, {
    method: "POST",
    credentials: "include",
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** Chuyển về `/login?next=<trang hiện tại>` (chỉ chạy ở trình duyệt). */
function redirectToLogin() {
  if (typeof window === "undefined") return;
  const next = window.location.pathname + window.location.search;
  window.location.assign(`/login?next=${encodeURIComponent(next)}`);
}

// Bọc `fetch` cho trình duyệt
export function browserFetch(input: Request): Promise<Response> {
  return (async () => {
    // Clone request
    const retry = input.clone();
    // Fetch request
    let res = await fetch(input);
    // Nếu lỗi 401 và trình duyệt thì refresh token
    if (res.status === 401 && typeof window !== "undefined") {
      // Lấy path của request
      const path = new URL(input.url).pathname;
      // Nếu path không phải là path của endpoint xác thực thì refresh token
      if (!AUTH_SKIP_REFRESH.some((p) => path.startsWith(p))) {
        // Refresh token
        if (await refreshOnce()) {
          // Fetch request lại
          res = await fetch(retry);
        }
        // Nếu lỗi 401 và path không phải là path của endpoint xác thực thì chuyển về trang đăng nhập
        if (res.status === 401 && !AUTH_NO_REDIRECT.includes(path)) {
          redirectToLogin();
        }
      }
    }
    // Nếu lỗi thì ném lỗi
    if (!res.ok) throw await parseApiError(res);
    // Trả về response
    return res;
  })();
}

/** Tạo client openapi-fetch có kiểu theo `paths`, luôn gửi cookie (`credentials: include`). */
export function createApi(
  fetchImpl: (r: Request) => Promise<Response>,
  baseUrl: string = API_URL,
) {
  return createClient<paths>({
    baseUrl,
    credentials: "include",
    fetch: fetchImpl,
  });
}

/** Client có kiểu dùng trong trình duyệt / Client Components (tự refresh khi 401). */
export const api = createApi(browserFetch);

export type { paths };
