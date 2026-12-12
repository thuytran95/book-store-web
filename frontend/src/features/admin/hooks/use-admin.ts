"use client";

// Hook TanStack Query cho khu quản trị: sách, ảnh, thể loại, tác giả, đơn hàng, người dùng.
// Mỗi mutation tự làm mới các khóa cache liên quan; lỗi hiển thị qua `errorMessage` (theo `ApiError.code`).

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { ADMIN_ORDER_TRANSITION_MESSAGES, errorMessage } from "@/lib/error-messages";
import { toast } from "@/lib/toast";

type S = components["schemas"];
export type BookCreate = S["BookCreate"];
export type BookUpdate = S["BookUpdate"];
export type CategoryRead = S["CategoryRead"];
export type AuthorRead = S["AuthorRead"];
export type AuthorRef = Pick<S["AuthorRead"], "id" | "name">;
export type OrderStatus = S["OrderStatus"];
export type BookAdminRead = S["BookAdminRead"];
export type BookBulkAction = S["BookBulkAction"];
export type BookBulkResult = S["BookBulkResult"];
export type StockStatus = S["StockStatus"];

/** Làm mới (invalidate) các khóa cache cấp một theo tên, vd `invalidate(qc, "admin", "books")`. */
const invalidate = (qc: ReturnType<typeof useQueryClient>, ...keys: string[]) =>
  Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));

/** Các cache sách phía cửa hàng (`useBookQuery`, `useBook`, tab trang chủ) bị ảnh hưởng khi admin sửa sách. */
const SHOP_BOOK_KEYS = ["books", "book", "home-books"];

// ---------------------------------------------------------------- Books

/** Bộ lọc danh sách sách của admin (chữ, thể loại, tác giả, độ mới, tình trạng kho, sắp xếp, phân trang). */
export type AdminBookFilters = {
  text?: string;
  category?: string;
  author_id?: number;
  condition_min?: number;
  condition_max?: number;
  in_stock?: boolean;
  visible?: boolean;
  stock?: StockStatus;
  sort?: S["BookSort"];
  page?: number;
  size?: number;
};

/** Số liệu tổng quan kho cho trang chủ admin. */
export function useInventoryOverview() {
  return useQuery({
    queryKey: ["admin", "inventory", "overview"],
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/inventory/overview");
      return data!;
    },
  });
}

/** Danh sách sách cho admin (giữ dữ liệu trang cũ khi đổi bộ lọc). */
export function useAdminBooks(filters: AdminBookFilters = {}) {
  return useQuery({
    queryKey: ["admin", "books", filters],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/books", { params: { query: filters } });
      return data!;
    },
  });
}

/** Chi tiết một sách cho admin (chỉ chạy khi có id). */
export function useAdminBook(id: number | undefined) {
  return useQuery({
    queryKey: ["admin", "book", id],
    enabled: id !== undefined && Number.isFinite(id),
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/books/{book_id}", {
        params: { path: { book_id: id! } },
      });
      return data!;
    },
  });
}

/** Tạo sách (không có `id`) hoặc cập nhật (có `id`); làm mới cache admin, cửa hàng và tổng quan kho. */
export function useSaveBook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id?: number; body: BookCreate | BookUpdate }) => {
      if (v.id === undefined) {
        const { data } = await api.POST("/api/v1/admin/books", { body: v.body as BookCreate });
        return data!;
      }
      const { data } = await api.PATCH("/api/v1/admin/books/{book_id}", {
        params: { path: { book_id: v.id } },
        body: v.body as BookUpdate,
      });
      return data!;
    },
    onSuccess: () =>
      Promise.all([
        invalidate(qc, "admin", ...SHOP_BOOK_KEYS),
        qc.invalidateQueries({ queryKey: ["admin", "inventory", "overview"] }),
      ]),
  });
}

/** Xóa sách; trả về `{ deleted, hidden }` - sách đã có trong đơn hàng chỉ bị ẩn chứ không xóa. */
export function useDeleteBook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      const { data } = await api.DELETE("/api/v1/admin/books/{book_id}", {
        params: { path: { book_id: id } },
      });
      return data!;
    },
    onSuccess: () =>
      Promise.all([
        invalidate(qc, "admin", ...SHOP_BOOK_KEYS),
        qc.invalidateQueries({ queryKey: ["admin", "inventory", "overview"] }),
      ]),
  });
}

type BookPage = S["Page_BookAdminRead_"];
type BooksSnapshot = [readonly unknown[], BookPage | undefined][];

/** Cập nhật lạc quan một sách trong mọi danh sách admin đang cache; trả về bản chụp để hoàn tác khi lỗi. */
async function patchCachedBook(
  qc: ReturnType<typeof useQueryClient>,
  id: number,
  patch: Partial<BookAdminRead>,
): Promise<BooksSnapshot> {
  await qc.cancelQueries({ queryKey: ["admin", "books"] });
  const snapshot = qc.getQueriesData<BookPage>({ queryKey: ["admin", "books"] });
  qc.setQueriesData<BookPage>({ queryKey: ["admin", "books"] }, (page) =>
    page
      ? { ...page, items: page.items.map((b) => (b.id === id ? { ...b, ...patch } : b)) }
      : page,
  );
  return snapshot;
}

/** Khôi phục các danh sách từ bản chụp (dùng khi mutation lỗi). */
function restoreBooks(qc: ReturnType<typeof useQueryClient>, snapshot?: BooksSnapshot) {
  snapshot?.forEach(([key, data]) => qc.setQueryData(key, data));
}

/** Làm mới cache admin, cache cửa hàng và tổng quan kho sau khi tồn kho / hiển thị thay đổi. */
const refreshInventory = (qc: ReturnType<typeof useQueryClient>) =>
  Promise.all([
    invalidate(qc, "admin", ...SHOP_BOOK_KEYS),
    qc.invalidateQueries({ queryKey: ["admin", "inventory", "overview"] }),
  ]);

/** Hiện/ẩn sách trên cửa hàng. Lạc quan; lỗi thì hoàn tác (nơi gọi tự hiện thông báo). */
export function useToggleVisible() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, visible }: { id: number; visible: boolean }) => {
      const { data } = await api.PATCH("/api/v1/admin/books/{book_id}", {
        params: { path: { book_id: id } },
        body: { is_visible: visible },
      });
      return data!;
    },
    onMutate: ({ id, visible }) => patchCachedBook(qc, id, { is_visible: visible }),
    onError: (_e, _v, snapshot) => restoreBooks(qc, snapshot),
    onSettled: () => refreshInventory(qc),
  });
}

/**
 * Sửa tồn kho ngay trên dòng. Lạc quan; lỗi thì hoàn tác và báo
 * (`QUANTITY_BELOW_PENDING` -> "Không thể giảm dưới số bản đang chờ xác nhận."). Thành công không báo.
 */
export function useSetBookQuantity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, quantity }: { id: number; quantity: number }) => {
      const { data } = await api.PATCH("/api/v1/admin/books/{book_id}", {
        params: { path: { book_id: id } },
        body: { quantity },
      });
      return data!;
    },
    onMutate: ({ id, quantity }) => patchCachedBook(qc, id, { quantity }),
    onError: (e, _v, snapshot) => {
      restoreBooks(qc, snapshot);
      toast.error(errorMessage(e));
    },
    onSettled: () => refreshInventory(qc),
  });
}

/** Ẩn / hiện / xóa nhiều sách trong một request. Trả về `{ updated, deleted, hidden }`. */
export function useBulkBooks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { ids: number[]; action: BookBulkAction }) => {
      const { data } = await api.POST("/api/v1/admin/books/bulk", { body });
      return data!;
    },
    onSuccess: () => refreshInventory(qc),
  });
}

/** Tải một ảnh lên cho sách (gửi multipart/form-data). */
export function useUploadBookImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ bookId, file }: { bookId: number; file: File }) => {
      const fd = new FormData();
      fd.append("file", file);
      const { data } = await api.POST("/api/v1/admin/books/{book_id}/images", {
        params: { path: { book_id: bookId } },
        body: { file: "" },
        bodySerializer: () => fd,
      });
      return data!;
    },
    onSuccess: () => invalidate(qc, "admin", ...SHOP_BOOK_KEYS),
  });
}

/** Xóa một ảnh của sách. */
export function useDeleteBookImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ bookId, imageId }: { bookId: number; imageId: number }) => {
      await api.DELETE("/api/v1/admin/books/{book_id}/images/{image_id}", {
        params: { path: { book_id: bookId, image_id: imageId } },
      });
    },
    onSuccess: () => invalidate(qc, "admin", ...SHOP_BOOK_KEYS),
  });
}

/** Đổi thứ tự ảnh: `ids` là toàn bộ id ảnh của sách theo thứ tự mới (vị trí trong mảng = thứ tự). */
export function useReorderBookImages() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ bookId, ids }: { bookId: number; ids: number[] }) => {
      const { data } = await api.PUT("/api/v1/admin/books/{book_id}/images", {
        params: { path: { book_id: bookId } },
        body: { ids },
      });
      return data!;
    },
    onSuccess: () => invalidate(qc, "admin", ...SHOP_BOOK_KEYS),
  });
}

// ---------------------------------------------------------------- Categories

/** Danh sách thể loại cho admin. */
export function useAdminCategories() {
  return useQuery({
    queryKey: ["admin", "categories"],
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/categories");
      return data ?? [];
    },
  });
}

/** Tạo thể loại (không có `id`) hoặc đổi tên. Lỗi: CATEGORY_EXISTS. */
export function useSaveCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id?: number; name: string }) => {
      if (v.id === undefined) {
        const { data } = await api.POST("/api/v1/admin/categories", { body: { name: v.name } });
        return data!;
      }
      const { data } = await api.PATCH("/api/v1/admin/categories/{category_id}", {
        params: { path: { category_id: v.id } },
        body: { name: v.name },
      });
      return data!;
    },
    onSuccess: () => invalidate(qc, "admin", "categories"),
  });
}

/** Xóa thể loại. Lỗi: CATEGORY_NOT_EMPTY (thử lại kèm `moveTo`), INVALID_MOVE_TARGET. */
export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, moveTo }: { id: number; moveTo?: number }) => {
      await api.DELETE("/api/v1/admin/categories/{category_id}", {
        params: { path: { category_id: id }, query: { move_to: moveTo ?? null } },
      });
    },
    onSuccess: () => invalidate(qc, "admin", "categories", ...SHOP_BOOK_KEYS),
  });
}

// ---------------------------------------------------------------- Authors

/** Trả về `value` sau khi nó ngừng đổi `ms` mili giây (giảm số lần gọi API khi gõ). */
export function useDebouncedValue<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/** Bộ lọc danh sách tác giả. */
export type AdminAuthorFilters = { q?: string; page?: number; size?: number };

/** Danh sách tác giả (tìm theo tên, phân trang). */
export function useAdminAuthors(filters: AdminAuthorFilters = {}) {
  return useQuery({
    queryKey: ["admin", "authors", filters],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/authors", {
        params: { query: { q: filters.q || null, page: filters.page, size: filters.size } },
      });
      return data!;
    },
  });
}

/** Một tác giả theo id (chỉ chạy khi có id). */
export function useAdminAuthor(id: number | undefined) {
  return useQuery({
    queryKey: ["admin", "authors", "one", id],
    enabled: id !== undefined && Number.isFinite(id),
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/authors/{author_id}", {
        params: { path: { author_id: id! } },
      });
      return data!;
    },
  });
}

/** Ô chọn tác giả: 20 kết quả đầu cho từ khóa (đã debounce). */
export function useAuthorOptions(q: string, enabled = true) {
  const term = useDebouncedValue(q.trim(), 300);
  return useQuery({
    queryKey: ["admin", "authors", "options", term],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/authors", {
        params: { query: { q: term || null, size: 20 } },
      });
      return data?.items ?? [];
    },
  });
}

/** Tạo tác giả (không có `id`) hoặc cập nhật. Lỗi: AUTHOR_EXISTS. */
export function useSaveAuthor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id?: number; name: string; bio?: string | null }) => {
      const body = { name: v.name, bio: v.bio || null };
      if (v.id === undefined) {
        const { data } = await api.POST("/api/v1/admin/authors", { body });
        return data!;
      }
      const { data } = await api.PATCH("/api/v1/admin/authors/{author_id}", {
        params: { path: { author_id: v.id } },
        body,
      });
      return data!;
    },
    // Đổi tên tác giả làm tên hiển thị trên các sách của họ đổi theo.
    onSuccess: () => invalidate(qc, "admin", ...SHOP_BOOK_KEYS),
  });
}

/** Xóa tác giả. Lỗi: AUTHOR_IN_USE (thử lại kèm `mergeInto` để gộp sách), INVALID_MERGE_TARGET. */
export function useDeleteAuthor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, mergeInto }: { id: number; mergeInto?: number }) => {
      await api.DELETE("/api/v1/admin/authors/{author_id}", {
        params: { path: { author_id: id }, query: { merge_into: mergeInto ?? null } },
      });
    },
    onSuccess: () => invalidate(qc, "admin", ...SHOP_BOOK_KEYS),
  });
}

// ---------------------------------------------------------------- Orders

export type AdminOrderSummary = S["AdminOrderSummary"];
export type OrderDetail = S["OrderDetail"];
export type OrderItemRead = S["OrderItemRead"];
export type OrderStatusCounts = S["OrderStatusCounts"];
export type OrderSort = S["OrderSort"];

/** Bộ lọc danh sách đơn của admin (trạng thái, người mua, từ khóa, sắp xếp, phân trang). */
export type AdminOrderFilters = {
  status?: OrderStatus;
  user_id?: number;
  q?: string;
  sort?: OrderSort;
  page?: number;
  size?: number;
};

/** Danh sách đơn hàng cho admin; mỗi dòng có `has_shortage` khi đơn pending thiếu hàng. */
export function useAdminOrders(filters: AdminOrderFilters = {}) {
  return useQuery({
    queryKey: ["admin", "orders", filters],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/orders", {
        params: {
          query: {
            status: filters.status ?? null,
            user_id: filters.user_id ?? null,
            q: filters.q || null,
            sort: filters.sort,
            page: filters.page,
            size: filters.size,
          },
        },
      });
      return data!;
    },
  });
}

/** Số đơn theo từng trạng thái (không phụ thuộc tìm kiếm) + `stale_pending` (đơn pending quá 24 giờ). */
export function useAdminOrderCounts() {
  return useQuery({
    queryKey: ["admin", "orders", "counts"],
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/orders/counts");
      return data!;
    },
  });
}

/** Chi tiết một đơn; không chạy khi chưa có `id` để ngăn kéo có thể gắn sẵn ở trạng thái đóng. */
export function useAdminOrder(id: number | null | undefined) {
  return useQuery({
    queryKey: ["admin", "order", id],
    enabled: !!id,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/orders/{order_id}", {
        params: { path: { order_id: id! } },
      });
      return data!;
    },
  });
}

/**
 * Đổi trạng thái đơn; giao diện chỉ nên đưa ra các bước trong `allowed_transitions` của đơn.
 * Lỗi (`OUT_OF_STOCK` khi tranh chấp, `INVALID_TRANSITION` khi người khác đã đổi) được báo tại đây;
 * lần tải lại sau đó sẽ cập nhật/vô hiệu nút. `pendingId` = id đơn đang được xử lý.
 */
export function useTransitionOrder() {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: async ({ id, to, reason }: { id: number; to: OrderStatus; reason?: string }) => {
      const { data } = await api.POST("/api/v1/admin/orders/{order_id}/transition", {
        params: { path: { order_id: id } },
        body: { to, reason: reason || null },
      });
      return data!;
    },
    onSuccess: (data, { id }) => qc.setQueryData(["admin", "order", id], data),
    onError: (e) => toast.error(errorMessage(e, ADMIN_ORDER_TRANSITION_MESSAGES)),
    onSettled: () =>
      Promise.all([
        // danh sách + số đếm
        qc.invalidateQueries({ queryKey: ["admin", "orders"] }),
        qc.invalidateQueries({ queryKey: ["admin", "order"] }),
        qc.invalidateQueries({ queryKey: ["admin", "books"] }),
        qc.invalidateQueries({ queryKey: ["admin", "book"] }),
        // huy hiệu đơn chờ ở sidebar và số tồn kho
        qc.invalidateQueries({ queryKey: ["admin", "inventory", "overview"] }),
      ]),
  });
  return { ...mutation, pendingId: mutation.isPending ? mutation.variables?.id : undefined };
}

// ---------------------------------------------------------------- Users

export type AdminUserRead = S["AdminUserRead"];
export type UserCounts = S["UserCounts"];
export type UserStatusFilter = S["UserStatusFilter"];
type AdminUserPage = S["Page_AdminUserRead_"];

/** Bộ lọc danh sách người dùng (trạng thái, từ khóa, phân trang). */
export type AdminUserFilters = {
  status?: UserStatusFilter;
  q?: string;
  page: number;
  size: number;
};

/** Danh sách người dùng cho admin (tìm theo tên / email / số điện thoại). */
export function useAdminUsers(filters: AdminUserFilters) {
  return useQuery({
    queryKey: ["admin", "users", filters],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/users", {
        params: {
          query: {
            search: filters.q || null,
            status: filters.status ?? null,
            page: filters.page,
            size: filters.size,
          },
        },
      });
      return data!;
    },
  });
}

/** Số tài khoản toàn hệ thống (không phụ thuộc tìm kiếm/lọc): all, active, locked, new_this_week. */
export function useAdminUserCounts() {
  return useQuery({
    queryKey: ["admin", "users", "counts"],
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/users/counts");
      return data!;
    },
  });
}

/**
 * Khóa / mở khóa tài khoản. Cập nhật ngay dòng trong các trang danh sách đã cache rồi tải lại danh sách + số đếm.
 * Lỗi: CANNOT_LOCK_SELF, CANNOT_LOCK_ADMIN, NOT_FOUND (báo lỗi, tải lại danh sách).
 * `savingId` = id người dùng đang lưu, để hiện vòng quay trên đúng dòng.
 */
export function useSetUserLocked() {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: async ({ id, locked }: { id: number; locked: boolean }) => {
      const path = { user_id: id };
      const { data } = locked
        ? await api.POST("/api/v1/admin/users/{user_id}/lock", { params: { path } })
        : await api.POST("/api/v1/admin/users/{user_id}/unlock", { params: { path } });
      return data!;
    },
    onSuccess: (user) => {
      qc.setQueriesData<AdminUserPage>({ queryKey: ["admin", "users"] }, (page) =>
        page && "items" in page
          ? { ...page, items: page.items.map((u) => (u.id === user.id ? user : u)) }
          : page,
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => qc.invalidateQueries({ queryKey: ["admin", "users"] }),
  });
  return { ...mutation, savingId: mutation.isPending ? mutation.variables?.id : undefined };
}
