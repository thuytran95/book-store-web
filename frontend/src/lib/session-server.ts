import { cache } from "react";
import { serverApi } from "./api/server";
import type { Session } from "./session";

/** Phiên cho Server Components (gọi `/me` kèm cookie của request). Null nếu chưa đăng nhập; được cache trong một lần render. */
export const getSession = cache(async (): Promise<Session | null> => {
  try {
    const api = await serverApi();
    const { data } = await api.GET("/api/v1/me");
    return data ? { user: data, role: data.role } : null;
  } catch {
    return null;
  }
});
