"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { AdminUserFilters, UserStatusFilter } from "./use-admin";

/** Số dòng mỗi trang ở bảng người dùng. */
const PAGE_SIZE = 20;

/** Các trạng thái hợp lệ trên URL (rỗng = tất cả). */
const STATUSES: readonly UserStatusFilter[] = ["active", "locked"];

/** Đọc trạng thái từ URL; giá trị lạ -> undefined (tất cả). */
function parseStatus(raw: string | null): UserStatusFilter | undefined {
  return STATUSES.includes(raw as UserStatusFilter) ? (raw as UserStatusFilter) : undefined;
}

/** Đọc số trang từ URL; sai thì về trang 1. */
function parsePage(raw: string | null): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/** Các khóa bộ lọc người dùng trên URL. */
export type UserFilterKey = "status" | "q" | "page";

/** Trạng thái danh sách người dùng của admin nằm trên URL: `status` (`active`/`locked`, rỗng = tất cả), `q`, `page`. */
export function useAdminUserFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const filters: AdminUserFilters = useMemo(
    () => ({
      status: parseStatus(params.get("status")),
      q: params.get("q")?.trim() || undefined,
      page: parsePage(params.get("page")),
      size: PAGE_SIZE,
    }),
    [params],
  );

  /** Đổi khóa nào ngoài `page` cũng quay về trang 1. */
  const setFilter = useCallback(
    (key: UserFilterKey, value: string | number | null | undefined) => {
      const next = new URLSearchParams(params.toString());
      let v = value == null ? "" : String(value);
      if (key === "page" && v === "1") v = "";
      if (v) next.set(key, v);
      else next.delete(key);
      if (key !== "page") next.delete("page");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  return { filters, setFilter };
}
