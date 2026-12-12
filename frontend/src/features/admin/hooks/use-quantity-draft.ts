"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSetBookQuantity } from "./use-admin";

/** Chờ bao lâu (ms) sau lần bấm cuối thì mới lưu số lượng. */
const SAVE_DELAY_MS = 500;

/**
 * Giá trị bộ tăng/giảm số lượng cục bộ cho một sách. Nhiều lần bấm liên tiếp được gộp: chỉ lưu một lần,
 * `SAVE_DELAY_MS` sau lần đổi cuối và chỉ khi khác số lượng đã lưu.
 */
export function useQuantityDraft(id: number, saved: number) {
  const mutation = useSetBookQuantity();
  const [value, setDraft] = useState(saved);
  const timer = useRef<number | undefined>(undefined);
  const pendingSave = useRef(false);

  // Theo giá trị từ server (tải lại, hoàn tác) trừ khi đang có một lần lưu chờ chạy.
  useEffect(() => {
    if (!pendingSave.current) setDraft(saved);
  }, [saved]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const { mutate } = mutation;
  const setValue = useCallback(
    (next: number, immediate = false) => {
      const v = Math.max(0, Math.floor(next));
      setDraft(v);
      window.clearTimeout(timer.current);
      pendingSave.current = true;
      const save = () => {
        pendingSave.current = false;
        if (v !== saved) mutate({ id, quantity: v });
      };
      if (immediate) save();
      else timer.current = window.setTimeout(save, SAVE_DELAY_MS);
    },
    [id, saved, mutate],
  );

  const step = useCallback((delta: number) => setValue(value + delta), [setValue, value]);

  return { value, setValue, step, saving: mutation.isPending };
}
