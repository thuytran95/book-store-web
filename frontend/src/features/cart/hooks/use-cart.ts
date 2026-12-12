"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api/client";
import { hasCode } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { useSession } from "@/lib/session";
import { toast } from "@/lib/toast";

/** Giỏ hàng theo schema của backend. */
export type Cart = components["schemas"]["CartRead"];
/** Khóa cache TanStack Query của giỏ hàng. */
export const CART_KEY = ["cart"] as const;
/** Giỏ rỗng dùng cho khách chưa đăng nhập hoặc khi chưa tải xong. */
const EMPTY: Cart = { items: [], total: 0 };

/** Trả về giỏ mới sau khi đặt số lượng một sách (0 = bỏ dòng) và tính lại tổng; dùng cho cập nhật lạc quan. */
function withQty(cart: Cart, bookId: number, qty: number): Cart {
  const items = cart.items
    .map((i) =>
      i.book.id === bookId
        ? { ...i, quantity: qty, line_total: i.book.price * qty }
        : i,
    )
    .filter((i) => i.quantity > 0);
  return { items, total: items.reduce((s, i) => s + i.line_total, 0) };
}

/** Đổi lỗi tồn kho (OUT_OF_STOCK / BOOK_UNAVAILABLE) thành thông báo; lỗi khác trả null. */
function stockMessage(e: unknown): string | null {
  if (hasCode(e, "OUT_OF_STOCK")) return "Sách không đủ số lượng trong kho.";
  if (hasCode(e, "BOOK_UNAVAILABLE")) return "Sách này hiện không còn bán.";
  return null;
}

/** Mutation lạc quan dùng chung: áp `patch` lên giỏ trong cache ngay, lỗi thì hoàn lại bản cũ, xong thì tải lại từ server. */
function useCartMutation<V>(
  mutationFn: (v: V) => Promise<unknown>,
  patch: (cart: Cart, v: V) => Cart,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onMutate: async (v: V) => {
      await qc.cancelQueries({ queryKey: CART_KEY });
      const previous = qc.getQueryData<Cart>(CART_KEY);
      qc.setQueryData<Cart>(CART_KEY, (c) => patch(c ?? EMPTY, v));
      return { previous };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(CART_KEY, ctx.previous);
      const msg = stockMessage(e);
      if (msg) toast.error(msg);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: CART_KEY }),
  });
}

/**
 * Giỏ hàng của người dùng đang đăng nhập (khách nhận giỏ rỗng và không gọi API).
 * Trả về danh sách dòng, tổng tiền, tổng số cuốn và các hàm `setQty` / `remove` / `clear`.
 */
export function useCart() {
  const { session, isLoading: sessionLoading } = useSession();
  const query = useQuery({
    queryKey: CART_KEY,
    enabled: Boolean(session),
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/cart");
      return data ?? EMPTY;
    },
  });

  const setQtyM = useCartMutation(
    async ({ bookId, quantity }: { bookId: number; quantity: number }) => {
      await api.PUT("/api/v1/cart/items/{book_id}", {
        params: { path: { book_id: bookId } },
        body: { quantity },
      });
    },
    (c, v) => withQty(c, v.bookId, v.quantity),
  );

  const removeM = useCartMutation(
    async (bookId: number) => {
      await api.DELETE("/api/v1/cart/items/{book_id}", { params: { path: { book_id: bookId } } });
    },
    (c, id) => withQty(c, id, 0),
  );

  const clearM = useCartMutation(
    async () => {
      await api.DELETE("/api/v1/cart");
    },
    () => EMPTY,
  );

  const cart = query.data ?? EMPTY;
  return {
    items: cart.items,
    total: cart.total,
    count: cart.items.reduce((s, i) => s + i.quantity, 0),
    setQty: (bookId: number, quantity: number) => setQtyM.mutate({ bookId, quantity }),
    remove: (bookId: number) => removeM.mutate(bookId),
    clear: () => clearM.mutate(),
    isLoading: sessionLoading || (Boolean(session) && query.isLoading),
    isMutating: setQtyM.isPending || removeM.isPending || clearM.isPending,
  };
}

/** Số cuốn trong giỏ cho huy hiệu trên header (khách thấy 0). */
export function useCartCount() {
  return useCart().count;
}

/**
 * Thêm sách vào giỏ từ thẻ sách / trang chi tiết. Khách được chuyển tới trang đăng nhập.
 * `quantity` là số lượng cộng thêm vào số đang có trong giỏ.
 */
export function useAddToCart() {
  const router = useRouter();
  const qc = useQueryClient();
  const { session } = useSession();

  return useMutation({
    // Chạy tuần tự các lệnh thêm vào giỏ (trên mọi nút của trang) để mỗi lần đọc-rồi-PUT
    // thấy kết quả của lần trước thay vì cùng một số lượng cũ.
    scope: { id: "cart-add" },
    mutationFn: async ({ bookId, quantity = 1 }: { bookId: number; quantity?: number }) => {
      // PUT đặt số lượng tuyệt đối nên phải đọc giỏ hiện tại từ server,
      // không đọc từ cache có thể đã cũ.
      await qc.cancelQueries({ queryKey: CART_KEY });
      const { data: current } = await api.GET("/api/v1/cart");
      const existing = current?.items.find((i) => i.book.id === bookId)?.quantity ?? 0;
      const { data } = await api.PUT("/api/v1/cart/items/{book_id}", {
        params: { path: { book_id: bookId } },
        body: { quantity: existing + quantity },
      });
      // Cập nhật huy hiệu giỏ hàng ở header ngay từ phản hồi của server.
      if (data) qc.setQueryData<Cart>(CART_KEY, data);
      return data;
    },
    onMutate: () => {
      if (!session) {
        const next = window.location.pathname + window.location.search;
        router.push(`/login?next=${encodeURIComponent(next)}`);
        throw new Error("login-required");
      }
    },
    onSuccess: () => {
      toast.success("Đã thêm vào giỏ hàng");
    },
    onError: (e) => {
      const msg = stockMessage(e);
      if (msg) toast.error(msg);
      qc.invalidateQueries({ queryKey: CART_KEY });
    },
  });
}
