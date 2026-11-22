import Image from "next/image";
import { cn } from "@/lib/utils";
import type { AdminInventoryRow } from "../../inventory/types";

const PLACEHOLDER = ["bg-pod-mint", "bg-pod-honey", "bg-pod-lavender", "bg-pod-sky"];

/** Cover image, or a coloured spine with the title when the book has no image (prototype look). */
export function InventoryBookCover({
  row,
  className,
  sizes,
}: {
  row: AdminInventoryRow;
  className: string;
  sizes: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative flex shrink-0 items-end overflow-hidden rounded-[6px] p-1 shadow-book",
        row.coverUrl ? "bg-surface-container" : PLACEHOLDER[row.id % PLACEHOLDER.length],
        className,
      )}
    >
      {row.coverUrl ? (
        <Image src={row.coverUrl} alt="" fill className="object-cover" sizes={sizes} />
      ) : (
        <>
          <span className="absolute inset-y-0 left-0 w-1 bg-black/10" />
          <span className="line-clamp-3 text-[8px] font-semibold leading-tight text-on-surface/80">
            {row.title}
          </span>
        </>
      )}
    </span>
  );
}

/** Author name as a filter button. */
export function InventoryAuthors({
  row,
  onAuthorClick,
}: {
  row: AdminInventoryRow;
  onAuthorClick?: (authorId: number) => void;
}) {
  const { authorId, author } = row;
  if (authorId == null || !author) return <span>—</span>;
  if (!onAuthorClick) return <span>{author}</span>;
  return (
    <button
      type="button"
      title="Lọc theo tác giả"
      onClick={() => onAuthorClick(authorId)}
      className="hover:text-primary hover:underline"
    >
      {author}
    </button>
  );
}
