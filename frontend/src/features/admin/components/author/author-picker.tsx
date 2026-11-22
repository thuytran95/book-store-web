"use client";

import { Check, ChevronDown, Loader2, Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "@/lib/utils";
import { type AuthorRef, useAuthorOptions } from "../../hooks/use-admin";
import { AuthorFormDialog } from "./author-form-dialog";

type Props = {
  /** The book's author (`books.author_id`), or null. */
  value: AuthorRef | null;
  onChange: (value: AuthorRef | null) => void;
  invalid?: boolean;
};

const PLACEHOLDER = "Chọn tác giả";

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .trim();

/**
 * Single author select, styled like `NativeSelect`. Typing filters the list (server search),
 * with an inline "add new author" option. The placeholder only shows while no author is chosen.
 */
export function AuthorPicker({ value, onChange, invalid }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  /** False until the user types, so opening the list shows every author, not just the chosen one. */
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState<string | null>(null);
  const options = useAuthorOptions(typed ? q : "", open);

  const results = options.data ?? [];
  const term = typed ? q.trim() : "";
  const exact = results.some((a) => norm(a.name) === norm(term));
  const canCreate = term.length > 0 && !exact;
  const itemCount = results.length + (canCreate ? 1 : 0);

  const openList = () => {
    setQ(value?.name ?? "");
    setTyped(false);
    setActive(Math.max(0, results.findIndex((a) => a.id === value?.id)));
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setTyped(false);
  };
  const select = (a: AuthorRef) => {
    onChange({ id: a.id, name: a.name });
    close();
  };
  const pick = (i: number) => {
    if (i < results.length) select(results[i]);
    else if (canCreate) {
      setCreating(term);
      close();
    }
  };

  return (
    <div className="relative">
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        autoComplete="off"
        className={cn(
          "w-full min-w-0 cursor-pointer rounded-lg border border-input bg-transparent py-3 pl-4 pr-16 text-base leading-6 text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30",
          open && "cursor-text",
        )}
        placeholder={value ? undefined : PLACEHOLDER}
        value={open ? q : (value?.name ?? "")}
        onChange={(e) => {
          setQ(e.target.value);
          setTyped(true);
          setActive(0);
          setOpen(true);
        }}
        onFocus={(e) => {
          openList();
          e.currentTarget.select();
        }}
        onClick={() => !open && openList()}
        onBlur={() => setTimeout(close, 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open) openList();
            else setActive((i) => Math.min(i + 1, Math.max(itemCount - 1, 0)));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault(); // never submit the book form from here
            if (open && itemCount > 0) pick(active);
          } else if (e.key === "Escape") {
            close();
          }
        }}
      />

      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center gap-1 text-muted-foreground">
        {value && (
          <button
            type="button"
            aria-label="Bỏ chọn tác giả"
            title="Bỏ chọn tác giả"
            className="pointer-events-auto rounded p-0.5 hover:text-destructive"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange(null);
              close();
            }}
          >
            <X className="size-4" />
          </button>
        )}
        <ChevronDown className="size-4" aria-hidden />
      </span>

      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border bg-popover p-1 text-sm shadow-md"
        >
          {options.isFetching && results.length === 0 && (
            <li className="flex items-center gap-2 px-2 py-1.5 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Đang tìm...
            </li>
          )}
          {!options.isFetching && itemCount === 0 && (
            <li className="px-2 py-1.5 text-muted-foreground">Không tìm thấy tác giả</li>
          )}
          {results.map((a, i) => {
            const selected = a.id === value?.id;
            return (
              <li
                key={a.id}
                role="option"
                aria-selected={selected}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5",
                  i === active && "bg-muted",
                  selected && "font-medium",
                )}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(i)}
              >
                <Check
                  className={cn("size-4 shrink-0", !selected && "invisible")}
                  aria-hidden
                />
                <span className="flex-1">{a.name}</span>
                <span className="text-xs text-muted-foreground">{a.book_count} sách</span>
              </li>
            );
          })}
          {canCreate && (
            <li
              role="option"
              aria-selected={false}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-primary",
                active === results.length && "bg-muted",
              )}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(results.length)}
              onClick={() => pick(results.length)}
            >
              <Plus className="size-4" aria-hidden /> Thêm tác giả «{term}»
            </li>
          )}
        </ul>
      )}

      <AuthorFormDialog
        author={creating !== null ? "new" : null}
        defaultName={creating ?? ""}
        onClose={() => setCreating(null)}
        onSaved={(a) => select(a)}
      />
    </div>
  );
}
