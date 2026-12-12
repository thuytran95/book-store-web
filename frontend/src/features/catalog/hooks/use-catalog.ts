"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { parseBookQuery, toApiQuery, toSearchParams, type BookQuery } from "@/lib/book-query";

/** Một trang kết quả danh sách sách. */
export type BookPage = components["schemas"]["Page_BookCard_"];

/** Danh sách thể loại (cache 5 phút vì ít thay đổi). */
export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/categories");
      return data ?? [];
    },
  });
}

/**
 * Bộ lọc sách lưu trên URL. `setFilters` gộp thay đổi và quay về trang 1 (trừ khi truyền `page`).
 * Ô nhập chữ dùng `textInput` / `setTextInput` (có debounce 350 ms) thay vì `setFilters`.
 * Có `initial` (trang đầu do server render) thì dùng làm dữ liệu ban đầu khi URL còn khớp.
 */
export function useBookQuery(
  basePath?: string,
  /** Trang đầu lấy từ server; chỉ dùng khi URL còn khớp `initial.query`. */
  initial?: { query: BookQuery; data: BookPage },
) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filters = useMemo(() => parseBookQuery(searchParams), [searchParams]);

  const push = useCallback(
    (next: BookQuery) => {
      const qs = toSearchParams(next).toString();
      const path = basePath ?? pathname;
      router.replace(qs ? `${path}?${qs}` : path, { scroll: false });
    },
    [router, pathname, basePath],
  );

  const setFilters = useCallback(
    (patch: Partial<BookQuery>) => push({ ...filters, page: 1, ...patch }),
    [filters, push],
  );

  const setPage = useCallback((page: number) => push({ ...filters, page }), [filters, push]);

  // Trạng thái ô tìm kiếm có debounce, đồng bộ lại từ URL khi URL đổi từ bên ngoài.
  const [textInput, setTextInput] = useState(filters.text ?? "");
  useEffect(() => setTextInput(filters.text ?? ""), [filters.text]);
  useEffect(() => {
    if ((filters.text ?? "") === textInput.trim()) return;
    const id = setTimeout(() => setFilters({ text: textInput.trim() || undefined }), 350);
    return () => clearTimeout(id);
  }, [textInput, filters.text, setFilters]);

  const query = useQuery({
    queryKey: ["books", filters],
    placeholderData: keepPreviousData,
    initialData:
      initial && JSON.stringify(initial.query) === JSON.stringify(filters) ? initial.data : undefined,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/books", { params: { query: toApiQuery(filters) } });
      return data!;
    },
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    filters,
    setFilters,
    page: filters.page,
    setPage,
    textInput,
    setTextInput,
    reset: () => push({ page: 1, size: filters.size }),
  };
}

/** Chi tiết một cuốn sách theo slug. */
export function useBook(slug: string) {
  return useQuery({
    queryKey: ["book", slug],
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/books/{slug}", { params: { path: { slug } } });
      return data!;
    },
  });
}
