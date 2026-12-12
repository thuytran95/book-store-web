"use client";

// Hook xác thực: đăng nhập, đăng ký, đăng xuất. Mọi lời gọi đi qua `api` có kiểu của lib/api.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { SESSION_KEY } from "@/lib/session";

type LoginIn = components["schemas"]["LoginIn"];
type RegisterIn = components["schemas"]["RegisterIn"];

/** Chỉ cho phép chuyển hướng tới đường dẫn nội bộ (chặn `//host` và URL tuyệt đối để tránh open redirect). */
export function safeNext(next: string | null | undefined, fallback = "/"): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : fallback;
}

/**
 * Đăng nhập. Lỗi: INVALID_CREDENTIALS, ACCOUNT_LOCKED (phân biệt bằng `ApiError.code`).
 * Thành công: cập nhật cache phiên, tải lại dữ liệu rồi chuyển tới `next` (admin mặc định vào `/admin`).
 */
export function useLogin(next?: string | null) {
  const qc = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async (body: LoginIn) => {
      const { data } = await api.POST("/api/v1/auth/login", { body });
      return data!;
    },
    onSuccess: async (user) => {
      qc.setQueryData(SESSION_KEY, user);
      await qc.invalidateQueries();
      router.replace(safeNext(next, user.role === "admin" ? "/admin" : "/"));
      router.refresh();
    },
  });
}

/** Đăng ký. Lỗi: EMAIL_TAKEN, VALIDATION_ERROR. Việc đăng nhập sau đó do nơi gọi thực hiện qua `useLogin`. */
export function useRegister() {
  return useMutation({
    mutationFn: async (body: RegisterIn) => {
      const payload = { ...body, phone: body.phone || null };
      const { data } = await api.POST("/api/v1/auth/register", { body: payload });
      return data!;
    },
  });
}

/** Đăng xuất: xóa cookie ở server, xóa toàn bộ cache, về trang chủ (chạy cả khi API lỗi nhờ `onSettled`). */
export function useLogout() {
  const qc = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async () => {
      await api.POST("/api/v1/auth/logout");
    },
    onSettled: () => {
      qc.clear();
      qc.setQueryData(SESSION_KEY, null);
      router.replace("/");
      router.refresh();
    },
  });
}
