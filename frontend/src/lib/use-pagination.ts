"use client";

import { useMemo, useState } from "react";
import { getPageInfo, type PageInfo } from "./pagination";

/** Thông tin phân trang kèm hàm đổi trang. */
export type Pagination = PageInfo & { setPage: (page: number) => void };

/**
 * Trạng thái trang cho danh sách `total` phần tử. Trang luôn được giới hạn nên vẫn hợp lệ khi
 * danh sách co lại (vd xóa phần tử cuối của trang cuối). Với phân trang phía server: truyền `total`
 * từ API và gửi `page` / `pageSize` trong request.
 */
export function usePagination({
  total,
  pageSize = 10,
  initialPage = 1,
}: {
  total: number;
  pageSize?: number;
  initialPage?: number;
}): Pagination {
  const [page, setPage] = useState(initialPage);
  const info = getPageInfo(page, pageSize, total);
  return { ...info, setPage };
}

/** Phân trang phía client cho danh sách đã tải sẵn; trả về các phần tử của trang hiện tại (`pageItems`). */
export function useClientPagination<T>(
  items: readonly T[] | undefined,
  pageSize = 10,
): Pagination & { pageItems: T[] } {
  const pagination = usePagination({ total: items?.length ?? 0, pageSize });
  const { offset } = pagination;
  const pageItems = useMemo(
    () => (items ?? []).slice(offset, offset + pageSize),
    [items, offset, pageSize],
  );
  return { ...pagination, pageItems };
}
