/** Phép tính phân trang thuần túy, dùng chung cho hook và component. Trang đánh số từ 1. */

/** Một nút trang: số trang hoặc dấu "…" (khoảng bị rút gọn). */
export type PageItem = number | "…";

/** Thông tin một trang: vị trí, tổng số và khoảng phần tử đang hiển thị. */
export type PageInfo = {
  /** Trang hiện tại, đã giới hạn trong `1..pageCount`. */
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  /** Số thứ tự (từ 1) của phần tử đầu trang; 0 khi không có phần tử. */
  start: number;
  /** Số thứ tự (từ 1) của phần tử cuối trang; 0 khi không có phần tử. */
  end: number;
  /** Vị trí (từ 0) của phần tử đầu trang, dùng cho `slice(offset, offset + pageSize)` hoặc `offset` của API. */
  offset: number;
};

/** Số trang tối thiểu là 1, kể cả khi danh sách rỗng. */
export function getPageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/** Giới hạn `page` trong phạm vi hợp lệ và tính khoảng phần tử hiển thị trên trang đó. */
export function getPageInfo(page: number, pageSize: number, total: number): PageInfo {
  const pageCount = getPageCount(total, pageSize);
  const current = Math.min(Math.max(1, page), pageCount);
  const offset = (current - 1) * pageSize;
  return {
    page: current,
    pageCount,
    total,
    pageSize,
    start: total === 0 ? 0 : offset + 1,
    end: Math.min(offset + pageSize, total),
    offset,
  };
}

/** Các nút trang cần vẽ: tối đa 7 trang thì hiện hết; nhiều hơn thì hiện trang đầu, cuối, hai bên trang hiện tại và dấu "…". */
export function getPageWindow(page: number, pageCount: number): PageItem[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const pages: PageItem[] = [1];
  if (page > 3) pages.push("…");
  for (let p = Math.max(2, page - 1); p <= Math.min(pageCount - 1, page + 1); p++) pages.push(p);
  if (page < pageCount - 2) pages.push("…");
  pages.push(pageCount);
  return pages;
}
