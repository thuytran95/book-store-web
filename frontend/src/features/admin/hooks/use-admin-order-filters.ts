"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { AdminOrderFilters, OrderSort, OrderStatus } from "./use-admin";

/** Số dòng mỗi trang ở bảng đơn hàng. */
const PAGE_SIZE = 20;

/** Các trạng thái hợp lệ trên URL. */
const STATUSES: readonly OrderStatus[] = [
  "pending",
  "confirmed",
  "shipping",
  "completed",
  "cancelled",
];
/** Các kiểu sắp xếp hợp lệ trên URL. */
const SORTS: readonly OrderSort[] = ["newest", "oldest", "total_desc"];

/** Đọc trạng thái từ URL; giá trị lạ -> undefined (không lọc). */
function parseStatus(raw: string | null): OrderStatus | undefined {
  return STATUSES.includes(raw as OrderStatus) ? (raw as OrderStatus) : undefined;
}

/** Đọc kiểu sắp xếp từ URL; giá trị lạ -> `newest`. */
function parseSort(raw: string | null): OrderSort {
  return SORTS.includes(raw as OrderSort) ? (raw as OrderSort) : "newest";
}

/** Đọc số nguyên dương từ URL; sai -> undefined. */
function parsePositive(raw: string | null): number | undefined {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
}

/** Các khóa bộ lọc đơn hàng trên URL. */
export type OrderFilterKey = "status" | "q" | "sort" | "page";

/**
 * Trạng thái danh sách đơn của admin nằm trên URL: `status`, `user` (id người mua), `q`, `sort`
 * (bỏ khi là `newest`), `page` và `order` (id đơn đang mở trong ngăn kéo chi tiết).
 */
export function useAdminOrderFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const filters: AdminOrderFilters = useMemo(
    () => ({
      status: parseStatus(params.get("status")),
      user_id: parsePositive(params.get("user")),
      q: params.get("q")?.trim() || undefined,
      sort: parseSort(params.get("sort")),
      page: parsePositive(params.get("page")) ?? 1,
      size: PAGE_SIZE,
    }),
    [params],
  );

  const openId = parsePositive(params.get("order"));

/** Ghi các khóa vào URL (giá trị null/rỗng thì xóa khóa), không cuộn trang. */
  const setParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") next.delete(k);
        else next.set(k, v);
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  /** Đổi nhiều khóa trong một lần cập nhật URL. Đổi khóa nào ngoài `page` cũng quay về trang 1. Không đụng tới `order`. */
  const setFilters = useCallback(
    (patch: Partial<Record<OrderFilterKey, string | number | null | undefined>>) => {
      const next: Record<string, string | null> = {};
      for (const [key, value] of Object.entries(patch)) {
        let v = value == null ? null : String(value);
        if (key === "sort" && v === "newest") v = null;
        if (key === "page" && v === "1") v = null;
        next[key] = v;
      }
      if (!("page" in patch)) next.page = null;
      setParams(next);
    },
    [setParams],
  );

  const setFilter = useCallback(
    (key: OrderFilterKey, value: string | number | null | undefined) =>
      setFilters({ [key]: value }),
    [setFilters],
  );

  const openOrder = useCallback((id: number) => setParams({ order: String(id) }), [setParams]);
  const closeOrder = useCallback(() => setParams({ order: null }), [setParams]);
  /** Bỏ lọc theo người mua (`user`, đặt bởi liên kết "N đơn" ở /admin/users). */
  const clearUser = useCallback(() => setParams({ user: null, page: null }), [setParams]);

  return { filters, openId, setFilter, setFilters, openOrder, closeOrder, clearUser };
}
