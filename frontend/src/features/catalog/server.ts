import { cache } from "react";
import { homeBookQuery, type HomeBookTabId } from "@/config/catalog-home";
import { ApiError } from "@/lib/api/errors";
import { publicApi } from "@/lib/api/server";
import { toApiQuery, type BookQuery, DEFAULT_PAGE_SIZE } from "@/lib/book-query";

/**
 * Hàm lấy dữ liệu phía server cho các Server Component của danh mục.
 * Không gửi cookie; sách không bị cache để chỉnh sửa của admin hiện ra ngay (thể loại cache 300 giây).
 */

/** Danh sách thể loại (cache ISR 5 phút, và `cache()` của React trong một lần render). */
export const getCategories = cache(async () => {
  const { data } = await publicApi(300).GET("/api/v1/categories");
  return data ?? [];
});

/** Một trang sách theo `BookQuery`; lỗi/không có dữ liệu thì trả trang rỗng. */
export const getBooks = cache(async (q: BookQuery) => {
  const { data } = await publicApi().GET("/api/v1/books", { params: { query: toApiQuery(q) } });
  return data ?? { items: [], total: 0, page: q.page, size: q.size };
});

/** Sách mới nhất còn hàng. */
export const getNewestBooks = (size = 12) =>
  getBooks({ sort: "newest", page: 1, size, in_stock: true });

/** Sách của một tab ở trang chủ. */
export const getHomeBookTab = (tabId: HomeBookTabId) => getBooks(homeBookQuery(tabId));

/** Dữ liệu trang chủ (`/`): thể loại + sách của tab mặc định + sách cho khu hero (gọi song song). */
export const getHomeData = cache(async () => {
  const [categories, defaultTabBooks, heroBooks] = await Promise.all([
    getCategories(),
    getHomeBookTab("featured"),
    getNewestBooks(3),
  ]);
  return { categories, defaultTabBooks, heroBooks };
});

/** Chi tiết sách theo slug; trả null khi không tồn tại (dùng với `notFound()`). */
export const getBook = cache(async (slug: string) => {
  try {
    const { data } = await publicApi().GET("/api/v1/books/{slug}", { params: { path: { slug } } });
    return data ?? null;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
});

/** Sách cùng thể loại còn hàng cho mục "liên quan" (loại trừ sách hiện tại). */
export const getRelatedBooks = cache(async (bookId: number, categorySlug: string) => {
  const page = await getBooks({
    category: categorySlug,
    page: 1,
    size: 4,
    in_stock: true,
    sort: "newest",
  });
  return page.items.filter((b) => b.id !== bookId);
});

export { DEFAULT_PAGE_SIZE };
