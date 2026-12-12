"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./api/client";
import type { components } from "./api/schema";

/** Người dùng đang đăng nhập, theo schema của backend. */
export type User = components["schemas"]["UserRead"];
/** Phiên đăng nhập: người dùng và vai trò (`buyer` | `admin`). */
export type Session = { user: User; role: User["role"] };

/** Khóa cache TanStack Query của phiên (`["me"]`). */
export const SESSION_KEY = ["me"] as const;

/** Hook client: trả `{ session, isLoading }`; `session` là null khi chưa đăng nhập. Dùng chung cache `["me"]`. */
export function useSession() {
  const query = useQuery({
    queryKey: SESSION_KEY,
    queryFn: async (): Promise<User | null> => {
      try {
        const { data } = await api.GET("/api/v1/me");
        return data ?? null;
      } catch {
        return null;
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  const user = query.data ?? null;
  const session: Session | null = user ? { user, role: user.role } : null;
  return { session, isLoading: query.isLoading };
}
