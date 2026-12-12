"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { SESSION_KEY, useSession } from "@/lib/session";

/** Các trường hồ sơ được phép sửa. */
export type UserUpdate = components["schemas"]["UserUpdate"];

/** Hồ sơ người dùng; dùng chung cache `["me"]` với phiên đăng nhập. */
export function useProfile() {
  const { session, isLoading } = useSession();
  return { data: session?.user ?? null, isLoading };
}

/** Cập nhật hồ sơ (`PATCH /me`) và ghi kết quả vào cache phiên. */
export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: UserUpdate) => {
      const { data } = await api.PATCH("/api/v1/me", { body });
      return data!;
    },
    onSuccess: (user) => {
      qc.setQueryData(SESSION_KEY, user);
      return qc.invalidateQueries({ queryKey: SESSION_KEY });
    },
  });
}
