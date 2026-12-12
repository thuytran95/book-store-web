"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { CART_KEY } from "@/features/cart/hooks/use-cart";

/** Dữ liệu đặt hàng: người nhận, điện thoại, địa chỉ, phương thức thanh toán, ghi chú. */
export type PlaceOrderIn = components["schemas"]["PlaceOrderIn"];
/** Chi tiết đơn: dòng hàng, lịch sử trạng thái, các bước chuyển được phép. */
export type OrderDetail = components["schemas"]["OrderDetail"];
/** Dòng tóm tắt đơn trong danh sách. */
export type OrderSummary = components["schemas"]["OrderSummary"];

/**
 * Đặt hàng từ giỏ. Lỗi (phân biệt bằng `ApiError.code`):
 * - OUT_OF_STOCK: kèm `details.book_id`, `requested`, `available`
 * - CART_EMPTY, BOOK_UNAVAILABLE, VALIDATION_ERROR
 * Xong (kể cả lỗi) tải lại giỏ, danh sách đơn và sách vì tồn kho có thể đã đổi.
 */
export function usePlaceOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: PlaceOrderIn) => {
      const { data } = await api.POST("/api/v1/orders", { body });
      return data!;
    },
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: CART_KEY }),
        qc.invalidateQueries({ queryKey: ["orders"] }),
        qc.invalidateQueries({ queryKey: ["book"] }),
        qc.invalidateQueries({ queryKey: ["books"] }),
      ]),
  });
}

/** Danh sách đơn của người mua, phân trang; giữ dữ liệu trang cũ trong lúc tải trang mới. */
export function useOrders(page = 1, size = 10) {
  return useQuery({
    queryKey: ["orders", page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/orders", { params: { query: { page, size } } });
      return data!;
    },
  });
}

/** Chi tiết một đơn theo id (chỉ chạy khi id hợp lệ). */
export function useOrder(id: number) {
  return useQuery({
    queryKey: ["order", id],
    enabled: Number.isFinite(id),
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/orders/{order_id}", {
        params: { path: { order_id: id } },
      });
      return data!;
    },
  });
}

/** Người mua hủy đơn (kèm lý do tùy chọn). Lỗi: INVALID_TRANSITION khi đơn không còn `pending`. */
export function useCancelOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: number; reason?: string }) => {
      const { data } = await api.POST("/api/v1/orders/{order_id}/cancel", {
        params: { path: { order_id: id } },
        body: { reason: reason || null },
      });
      return data!;
    },
    onSettled: (_d, _e, { id }) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["order", id] }),
        qc.invalidateQueries({ queryKey: ["orders"] }),
        qc.invalidateQueries({ queryKey: ["book"] }),
      ]),
  });
}
