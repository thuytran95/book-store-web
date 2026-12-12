import { NextResponse, type NextRequest } from "next/server";

/** Các trang người mua bắt buộc đăng nhập. */
const LOGIN_PATHS = [
  /^\/account(\/|$)/,
  /^\/checkout(\/|$)/,
  /^\/orders(\/|$)/,
];
/** Khu vực quản trị: cần đăng nhập và vai trò admin. */
const ADMIN_PATH = /^\/admin(\/|$)/;

/** Đọc vai trò trong JWT mà KHÔNG xác minh chữ ký (API mới là nơi xác minh; ở đây chỉ để điều hướng). */
function roleFromToken(token: string | undefined): string | null {
  if (!token) return null;
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part)).role ?? null;
  } catch {
    return null;
  }
}

/**
 * Route guard: chưa đăng nhập -> `/login?next=...`; vào `/admin` mà không phải admin -> `/`.
 * Chỉ điều hướng; quyền truy cập thật sự do API kiểm tra.
 */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const access = req.cookies.get("access_token")?.value;
  const loggedIn = Boolean(access || req.cookies.get("refresh_token")?.value);

  const needsAdmin = ADMIN_PATH.test(pathname);
  const needsLogin = needsAdmin || LOGIN_PATHS.some((r) => r.test(pathname));
  if (!needsLogin) return NextResponse.next();

  if (
    !loggedIn ||
    (needsAdmin && access && roleFromToken(access) !== "admin")
  ) {
    const url = req.nextUrl.clone();
    url.pathname = loggedIn ? "/" : "/login";
    url.search = loggedIn
      ? ""
      : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

/** Chỉ chạy middleware trên các route cần bảo vệ. Thêm route bảo vệ mới phải sửa cả đây lẫn LOGIN_PATHS / ADMIN_PATH. */
export const config = {
  matcher: [
    "/account",
    "/account/:path*",
    "/checkout",
    "/checkout/:path*",
    "/orders",
    "/orders/:path*",
    "/admin",
    "/admin/:path*",
  ],
};
