# Các câu lệnh PostgreSQL: tìm kiếm, danh sách sách, người dùng, xoá sách, cập nhật đơn hàng

Tài liệu này dịch các truy vấn SQLAlchemy trong backend sang SQL thuần tương đương, để đọc hiểu,
chạy thử trong `psql` hoặc debug hiệu năng (`EXPLAIN ANALYZE`).

- SQL ở đây được viết lại bằng tay từ code. SQL do SQLAlchemy sinh ra có thể khác về alias và thứ tự
  cột, nhưng logic giống nhau.
- Tham số viết dạng `:ten_tham_so`. Khi chạy trong `psql`, thay bằng giá trị thật.
- Nguồn code:
  - Tìm kiếm sách: `backend/app/modules/catalog/search.py`
  - Danh sách và chi tiết sách: `backend/app/modules/catalog/service.py`
  - Tồn kho khả dụng: `backend/app/modules/inventory/service.py`
  - Người dùng: `backend/app/modules/users/service.py`, `backend/app/modules/auth/service.py`

---

## 0. Hạ tầng cho tìm kiếm

Extension (tạo bởi `backend/docker/init-db.sql` và migration `0001_baseline.py`):

```sql
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;
```

Hàm bỏ dấu dạng IMMUTABLE. `unaccent()` gốc chỉ là STABLE nên không dùng được trong index
(migration `0004_books.py`):

```sql
CREATE OR REPLACE FUNCTION immutable_unaccent(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT public.unaccent('public.unaccent', $1) $$;
```

Index trigram phục vụ tìm kiếm (`0004_books.py`, `0009_authors.py`):

```sql
CREATE INDEX ix_books_title_trgm  ON books   USING gin (immutable_unaccent(title) gin_trgm_ops);
CREATE INDEX ix_authors_name_trgm ON authors USING gin (immutable_unaccent(name) gin_trgm_ops);
CREATE UNIQUE INDEX uq_authors_name_norm ON authors (lower(immutable_unaccent(name)));
```

> Cột `books.search_vector` (tsvector) đã bị xoá ở migration `0011`. Hiện tại tìm kiếm chỉ dùng
> `unaccent` + `LIKE` + `pg_trgm.similarity`.

> Lưu ý hiệu năng: truy vấn tìm kiếm so sánh trên `immutable_unaccent(lower(title))`, trong khi
> index được tạo trên `immutable_unaccent(title)` (không có `lower`). Biểu thức khác nhau nên
> planner có thể không dùng được index trigram. Kiểm tra bằng `EXPLAIN ANALYZE` khi dữ liệu lớn.

---

## 1. Tìm kiếm sách (cửa hàng): `GET /api/v1/books?text=...`

Hàm: `catalog.search.search_books(..., public=True)` → `apply_text()` + `build_filters()`.

Cách khớp: một cuốn sách khớp khi **một trong hai** điều kiện đúng:
1. **Đủ mọi từ** (không phân biệt dấu): mỗi token của `text` (chỉ chữ/số, đã `lower`) xuất hiện trong
   `title + ' ' + authors.name`.
2. **Gần đúng** (chịu được lỗi gõ): `similarity()` của cả chuỗi với title hoặc tên tác giả lớn hơn `0.3`.

Tên tác giả lấy qua `LEFT JOIN authors a ON a.id = b.author_id` (mỗi sách tối đa 1 tác giả; sách không có
tác giả vẫn tìm được theo tên sách).

Điểm xếp hạng `rank = fuzzy + (1 nếu khớp đủ mọi từ, ngược lại 0)`.

Ví dụ `text = 'nha gia kim'` → tokens `nha`, `gia`, `kim`:

```sql
-- 1a. Đếm tổng (để phân trang)
SELECT count(*)
FROM (
  SELECT b.id
  FROM books b
  LEFT JOIN authors a ON a.id = b.author_id
  WHERE b.is_visible IS true
    AND (
      greatest(
        similarity(immutable_unaccent(lower(b.title)), immutable_unaccent('nha gia kim')),
        similarity(immutable_unaccent(lower(coalesce(a.name, ''))), immutable_unaccent('nha gia kim'))
      ) > 0.3
      OR (
            concat(immutable_unaccent(lower(b.title)), ' ', immutable_unaccent(lower(coalesce(a.name, ''))))
              LIKE concat('%', immutable_unaccent('nha'), '%')
        AND concat(immutable_unaccent(lower(b.title)), ' ', immutable_unaccent(lower(coalesce(a.name, ''))))
              LIKE concat('%', immutable_unaccent('gia'), '%')
        AND concat(immutable_unaccent(lower(b.title)), ' ', immutable_unaccent(lower(coalesce(a.name, ''))))
              LIKE concat('%', immutable_unaccent('kim'), '%')
      )
    )
) AS sub;

-- 1b. Lấy một trang, sắp xếp theo độ liên quan (sort=relevance)
WITH params AS (
  SELECT immutable_unaccent('nha gia kim') AS plain
), scored AS (
  SELECT b.*, a.name AS author_name,
         greatest(
           similarity(immutable_unaccent(lower(b.title)), p.plain),
           similarity(immutable_unaccent(lower(coalesce(a.name, ''))), p.plain)
         ) AS fuzzy,
         concat(immutable_unaccent(lower(b.title)), ' ',
                immutable_unaccent(lower(coalesce(a.name, '')))) AS haystack
  FROM books b
  LEFT JOIN authors a ON a.id = b.author_id
  CROSS JOIN params p
  WHERE b.is_visible IS true
)
SELECT s.*, c.id AS category_id, c.name AS category_name, c.slug AS category_slug,
       s.fuzzy + (s.haystack LIKE '%nha%' AND s.haystack LIKE '%gia%' AND s.haystack LIKE '%kim%')::int AS rank
FROM scored s
LEFT JOIN categories c ON c.id = s.category_id
WHERE s.fuzzy > 0.3
   OR (s.haystack LIKE '%nha%' AND s.haystack LIKE '%gia%' AND s.haystack LIKE '%kim%')
ORDER BY rank DESC, s.id DESC
LIMIT :size OFFSET (:page - 1) * :size;
```

(Câu 1b đã gom biểu thức vào CTE cho dễ đọc. Code gốc lặp lại biểu thức trực tiếp trong `WHERE` và
`ORDER BY`, kết quả như nhau.)

Xem nhanh điểm similarity của từng cuốn khi debug:

```sql
SELECT * FROM (
  SELECT b.id, b.title, a.name AS author,
         similarity(immutable_unaccent(lower(b.title)), immutable_unaccent('nha gia kim')) AS sim_title,
         similarity(immutable_unaccent(lower(coalesce(a.name, ''))), immutable_unaccent('nha gia kim')) AS sim_author
  FROM books b
  LEFT JOIN authors a ON a.id = b.author_id
) t
ORDER BY greatest(sim_title, sim_author) DESC
LIMIT 20;
```

---

## 2. Danh sách sách (cửa hàng): `GET /api/v1/books`

Vẫn là `search_books(public=True)`, nhưng không có `text`. Các bộ lọc tuỳ chọn được ghép bằng `AND`.

```sql
-- 2a. Đếm tổng
SELECT count(*) FROM (
  SELECT b.id
  FROM books b
  WHERE b.is_visible IS true
    -- ?category=<slug>
    AND b.category_id IN (SELECT id FROM categories WHERE slug = :category_slug)
    -- ?author_id=
    AND b.author_id = :author_id
    -- ?price_min= / ?price_max=   (VND, số nguyên)
    AND b.price >= :price_min
    AND b.price <= :price_max
    -- ?condition_min= / ?condition_max=   (10..100)
    AND b.condition_pct >= :condition_min
    AND b.condition_pct <= :condition_max
    -- ?in_stock=true
    AND b.quantity > 0
) AS sub;

-- 2b. Một trang dữ liệu (category được JOIN sẵn, lazy="joined")
SELECT b.*, c.id AS c_id, c.name AS c_name, c.slug AS c_slug, a.id AS a_id, a.name AS a_name
FROM books b
LEFT JOIN categories c ON c.id = b.category_id
LEFT JOIN authors a ON a.id = b.author_id
WHERE b.is_visible IS true
  /* ...các bộ lọc như 2a... */
ORDER BY b.created_at DESC, b.id DESC          -- sort=newest (mặc định)
LIMIT :size OFFSET (:page - 1) * :size;
```

Các kiểu sắp xếp (`BookSort`):

| `sort`           | `ORDER BY`                                   |
|------------------|----------------------------------------------|
| `newest`         | `created_at DESC, id DESC` (mặc định)        |
| `price_asc`      | `price ASC, id ASC`                          |
| `price_desc`     | `price DESC, id DESC`                        |
| `title_asc`      | `immutable_unaccent(title) ASC, id ASC`      |
| `condition_desc` | `condition_pct DESC, id DESC`                |
| `relevance`      | `rank DESC, id DESC` (chỉ khi có `text`)     |

Các truy vấn phụ chạy sau câu chính (eager load):

```sql
-- Ảnh (selectinload Book.images)
SELECT * FROM book_images
WHERE book_id IN (:id1, :id2, ...)
ORDER BY book_id, position;

-- Tác giả: không cần truy vấn riêng. Book.author là relationship lazy="joined",
-- nên câu chính có sẵn: LEFT JOIN authors a ON a.id = b.author_id
```

### 2c. Số lượng khả dụng (`Inventory.available`)

`available = quantity - tổng số lượng đang nằm trong đơn pending`, tối thiểu 0:

```sql
SELECT b.id,
       greatest(0, b.quantity - coalesce(p.held, 0)) AS available
FROM books b
LEFT JOIN (
  SELECT oi.book_id, sum(oi.quantity) AS held
  FROM order_items oi
  JOIN orders o ON o.id = oi.order_id
  WHERE o.status = 'pending'
    AND oi.book_id IN (:id1, :id2, ...)
  GROUP BY oi.book_id
) p ON p.book_id = b.id
WHERE b.id IN (:id1, :id2, ...);
```

(Code gốc chạy hai câu riêng, một câu lấy `quantity`, một câu lấy tổng pending, rồi trừ trong
Python. Câu trên gộp lại cho tiện chạy tay.)

### 2d. Chi tiết sách: `GET /api/v1/books/{slug}`

```sql
SELECT b.*, c.*
FROM books b
LEFT JOIN categories c ON c.id = b.category_id
WHERE b.slug = :slug AND b.is_visible IS true;
-- + truy vấn ảnh, tác giả, available như trên với 1 id
```

### 2e. Danh mục kèm số sách: `GET /api/v1/categories`

```sql
SELECT c.*, count(b.id) AS book_count
FROM categories c
LEFT JOIN books b ON b.category_id = c.id
GROUP BY c.id
ORDER BY c.name;
```

---

## 3. Danh sách và tìm kiếm sách (admin): `GET /api/v1/admin/books`

`search_books(public=False)`. Khác với bản cửa hàng:

- Không ép `is_visible = true`.
- Có thêm `?visible=` và `?stock=`:

| `stock`        | Điều kiện                                  |
|----------------|--------------------------------------------|
| `in_stock`     | `is_visible IS true AND quantity > 0`      |
| `out_of_stock` | `is_visible IS true AND quantity = 0`      |
| `hidden`       | `is_visible IS false`                      |

- Tìm theo **mã kho**: nếu `text` khớp regex `^\s*(?:ms-?)?0*(\d{1,9})\s*$` (ví dụ `MS-00012`,
  `ms12`, `12`) thì trả về sách có `id = 12` **cộng với** các sách khớp theo text:

```sql
SELECT b.*, c.*
FROM books b
LEFT JOIN categories c ON c.id = b.category_id
WHERE b.is_visible IS false               -- ví dụ ?stock=hidden
  AND (
    b.id = 12
    OR b.id IN (
      SELECT b2.id FROM books b2
      LEFT JOIN authors a ON a.id = b2.author_id
      WHERE greatest(
              similarity(immutable_unaccent(lower(b2.title)), immutable_unaccent('ms-00012')),
              similarity(immutable_unaccent(lower(coalesce(a.name, ''))), immutable_unaccent('ms-00012'))
            ) > 0.3
         OR (concat(immutable_unaccent(lower(b2.title)), ' ', immutable_unaccent(lower(coalesce(a.name, ''))))
               LIKE concat('%', immutable_unaccent('ms'), '%')
             AND concat(immutable_unaccent(lower(b2.title)), ' ', immutable_unaccent(lower(coalesce(a.name, ''))))
               LIKE concat('%', immutable_unaccent('00012'), '%'))
    )
  )
ORDER BY b.created_at DESC, b.id DESC
LIMIT :size OFFSET (:page - 1) * :size;
```

Chi tiết sách admin `GET /api/v1/admin/books/{id}`:

```sql
SELECT b.*, c.* FROM books b LEFT JOIN categories c ON c.id = b.category_id WHERE b.id = :book_id;
```

### 3a. Tìm tác giả (admin): `GET /api/v1/admin/authors?q=...`

Khớp chuỗi con, không phân biệt hoa thường và dấu. Ký tự `\`, `%`, `_` trong `q` được escape trước.

```sql
SELECT a.*,
       (SELECT count(*) FROM books b WHERE b.author_id = a.id) AS book_count
FROM authors a
WHERE lower(immutable_unaccent(a.name)) LIKE concat('%', lower(immutable_unaccent(:q)), '%')
ORDER BY lower(immutable_unaccent(a.name)), a.id
LIMIT :size OFFSET (:page - 1) * :size;
```

### 3b. Tổng quan kho (admin): `reports/service.py`

```sql
SELECT
  coalesce(sum(quantity), 0)                                          AS total_copies,
  count(id)                                                           AS total_titles,
  coalesce(sum(price * quantity), 0)                                  AS estimated_stock_value,
  coalesce(sum(quantity) FILTER (WHERE condition_pct >= 80 AND quantity > 0), 0) AS good_condition_copies,
  count(id) FILTER (WHERE created_at >= date_trunc('week', now() AT TIME ZONE 'UTC')) AS intake_this_week,
  count(id) FILTER (WHERE is_visible AND quantity > 0)                AS in_stock_titles,
  count(id) FILTER (WHERE is_visible AND quantity = 0)                AS out_of_stock_titles,
  count(id) FILTER (WHERE NOT is_visible)                             AS hidden_titles
FROM books;
```

---

## 4. Người dùng

### 4a. Danh sách và tìm kiếm user (admin): `GET /api/v1/admin/users?search=&status=`

Hàm: `users.service.list_users`. Mỗi dòng kèm số đơn và số đơn đang xử lý
(`pending`, `confirmed`, `shipping`), lấy bằng **một subquery GROUP BY** (không bị N+1).

Điều kiện tìm kiếm (`_search_clause`), nối bằng `OR`:
- `full_name` chứa `term` (không phân biệt dấu và hoa thường).
- `email` chứa `term` (cột `citext` nên `ILIKE` không phân biệt hoa thường).
- Nếu `term` có từ 3 chữ số trở lên: số điện thoại (đã bỏ ký tự không phải số) chứa dãy số đó.

Ví dụ `search = 'Nguyễn 0912'` → digits = `0912`:

```sql
-- 4a-1. Đếm tổng
SELECT count(u.id)
FROM users u
WHERE (
        immutable_unaccent(u.full_name) ILIKE immutable_unaccent('%Nguyễn 0912%')
     OR u.email ILIKE '%Nguyễn 0912%'
     OR regexp_replace(u.phone, '\D', '', 'g') LIKE '%0912%'
      )
  AND u.is_locked IS false;      -- ?status=active   (locked → IS true)

-- 4a-2. Một trang kèm số đơn
SELECT u.*,
       coalesce(oc.order_count, 0)        AS order_count,
       coalesce(oc.active_order_count, 0) AS active_order_count
FROM users u
LEFT JOIN (
  SELECT o.user_id,
         count(*)                                                          AS order_count,
         count(*) FILTER (WHERE o.status IN ('pending', 'confirmed', 'shipping')) AS active_order_count
  FROM orders o
  GROUP BY o.user_id
) oc ON oc.user_id = u.id
WHERE (
        immutable_unaccent(u.full_name) ILIKE immutable_unaccent('%Nguyễn 0912%')
     OR u.email ILIKE '%Nguyễn 0912%'
     OR regexp_replace(u.phone, '\D', '', 'g') LIKE '%0912%'
      )
  AND u.is_locked IS false
ORDER BY u.id DESC
LIMIT :size OFFSET (:page - 1) * :size;
```

> Lưu ý: khác với tìm sách, `term` ở đây **không** được escape `%` / `_`. Người dùng gõ `%` sẽ
> thành wildcard.

### 4b. Đếm user theo trạng thái: `GET /api/v1/admin/users/counts`

```sql
SELECT count(*)                                                AS all,
       count(*) FILTER (WHERE is_locked IS false)              AS active,
       count(*) FILTER (WHERE is_locked IS true)               AS locked,
       count(*) FILTER (WHERE created_at >= now() - interval '7 days') AS new_this_week
FROM users;
```

### 4c. Một user kèm số đơn (sau khi khoá / mở khoá)

```sql
SELECT u.*, coalesce(oc.order_count, 0), coalesce(oc.active_order_count, 0)
FROM users u
LEFT JOIN ( /* subquery số đơn như 4a-2 */ ) oc ON oc.user_id = u.id
WHERE u.id = :user_id;
```

### 4d. Đăng nhập: tìm user theo email (`auth.service.login`)

```sql
SELECT * FROM users WHERE email = :email;   -- citext nên không phân biệt hoa thường
```

### 4e. Lấy user theo id (refresh token, `/me`, khoá user)

```sql
SELECT * FROM users WHERE id = :user_id;
```

---

## 5. Truy vấn tay hữu ích khi vận hành

```sql
-- Danh sách sách đầy đủ kèm danh mục, tồn kho khả dụng, ảnh bìa
SELECT b.id, b.title, a.name AS author, c.name AS category, b.price, b.condition_pct,
       b.quantity,
       greatest(0, b.quantity - coalesce(p.held, 0)) AS available,
       b.is_visible,
       (SELECT url FROM book_images i WHERE i.book_id = b.id ORDER BY position LIMIT 1) AS cover_url,
       b.created_at
FROM books b
JOIN categories c ON c.id = b.category_id
LEFT JOIN authors a ON a.id = b.author_id
LEFT JOIN (
  SELECT oi.book_id, sum(oi.quantity) AS held
  FROM order_items oi JOIN orders o ON o.id = oi.order_id
  WHERE o.status = 'pending'
  GROUP BY oi.book_id
) p ON p.book_id = b.id
ORDER BY b.created_at DESC, b.id DESC;

-- Danh sách user kèm tổng đơn
SELECT u.id, u.email, u.full_name, u.phone, u.role, u.is_locked, u.locked_at, u.created_at,
       count(o.id) AS order_count
FROM users u
LEFT JOIN orders o ON o.user_id = u.id
GROUP BY u.id
ORDER BY u.id DESC;

-- Danh sách admin
SELECT id, email, full_name FROM users WHERE role = 'admin';
```

---

## 6. Tìm sách theo tên (viết lại từ `LIKE '%hoang%'`)

Câu gốc `title LIKE '%hoang%'` phân biệt hoa thường và dấu, nên không tìm ra "Hoàng ...".

```sql
-- Không phân biệt dấu và hoa thường (giống cách app tìm)
SELECT *
FROM public.books
WHERE is_visible = true
  AND immutable_unaccent(lower(title)) LIKE '%' || immutable_unaccent(lower('hoang')) || '%';

-- Tìm cả trong tên tác giả (books.author_id → authors.name)
SELECT b.*, a.name AS author
FROM public.books b
LEFT JOIN authors a ON a.id = b.author_id
WHERE b.is_visible = true
  AND immutable_unaccent(lower(b.title || ' ' || coalesce(a.name, '')))
      LIKE '%' || immutable_unaccent(lower('hoang')) || '%';

-- Gần giống app nhất: chịu được gõ sai, xếp theo độ liên quan
SELECT b.*, a.name AS author,
       greatest(
         similarity(immutable_unaccent(lower(b.title)), immutable_unaccent('hoang')),
         similarity(immutable_unaccent(lower(coalesce(a.name, ''))), immutable_unaccent('hoang'))
       ) AS score
FROM public.books b
LEFT JOIN authors a ON a.id = b.author_id
WHERE b.is_visible = true
  AND (
        immutable_unaccent(lower(b.title || ' ' || coalesce(a.name, '')))
          LIKE '%' || immutable_unaccent('hoang') || '%'
     OR greatest(
          similarity(immutable_unaccent(lower(b.title)), immutable_unaccent('hoang')),
          similarity(immutable_unaccent(lower(coalesce(a.name, ''))), immutable_unaccent('hoang'))
        ) > 0.3
      )
ORDER BY score DESC, b.id DESC;
```

- **Chỉ cần bỏ phân biệt hoa thường:** dùng `title ILIKE '%hoang%'`. Cách này vẫn phân biệt dấu.
- **Muốn dùng được index `ix_books_title_trgm`:** viết `immutable_unaccent(title) ILIKE '%hoang%'`, đúng như
  biểu thức của index (không có `lower`).
- **Báo lỗi `immutable_unaccent does not exist`:** database chưa chạy migration `0004`. Tạm dùng
  `unaccent(lower(title))`.

---

## 7. Xoá sách

Làm theo logic của app (`catalog.service.delete_book`): sách đã có trong đơn hàng chỉ được **ẩn**, sách chưa
có đơn thì **xoá hẳn**.

| Bảng | Khi xoá sách |
|---|---|
| `book_images`, `cart_items` | Tự xoá theo (`ON DELETE CASCADE`) |
| `order_items` | **Chặn**: báo lỗi foreign key nếu sách đã có đơn |

### 7a. Xoá 1 sách theo id

```sql
BEGIN;

-- Đã có đơn hàng thì ẩn
UPDATE books
SET is_visible = false, updated_at = now()
WHERE id = :book_id
  AND EXISTS (SELECT 1 FROM order_items WHERE book_id = :book_id);

-- Chưa có đơn hàng thì xoá hẳn (ảnh, tác giả, giỏ hàng tự xoá theo)
DELETE FROM books
WHERE id = :book_id
  AND NOT EXISTS (SELECT 1 FROM order_items WHERE book_id = :book_id);

COMMIT;
```

### 7b. Xoá nhiều sách (giống `POST /admin/books/bulk`, action=delete)

```sql
BEGIN;

UPDATE books b
SET is_visible = false, updated_at = now()
WHERE b.id IN (1, 2, 3)
  AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.book_id = b.id);

DELETE FROM books b
WHERE b.id IN (1, 2, 3)
  AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.book_id = b.id);

COMMIT;
```

### 7c. Xoá theo điều kiện, ví dụ tên chứa "hoang"

```sql
-- Xem trước sẽ xoá hay ẩn những sách nào
SELECT id, title,
       EXISTS (SELECT 1 FROM order_items oi WHERE oi.book_id = b.id) AS co_don_hang
FROM books b
WHERE immutable_unaccent(lower(title)) LIKE '%hoang%';

BEGIN;
UPDATE books b SET is_visible = false, updated_at = now()
WHERE immutable_unaccent(lower(title)) LIKE '%hoang%'
  AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.book_id = b.id);

DELETE FROM books b
WHERE immutable_unaccent(lower(title)) LIKE '%hoang%'
  AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.book_id = b.id);
COMMIT;
```

### 7d. Xoá hẳn cả sách đã có đơn hàng (không khuyến khích)

Câu này **xoá luôn lịch sử đơn hàng** của sách đó. Tổng tiền các đơn cũ sẽ không còn khớp với các dòng trong
đơn. Chỉ dùng với dữ liệu test.

```sql
BEGIN;
DELETE FROM order_items WHERE book_id = :book_id;
DELETE FROM books WHERE id = :book_id;
COMMIT;
```

- **Chạy thử trước:** luôn chạy câu `SELECT` với cùng điều kiện `WHERE` trước khi `DELETE`. Nếu kết quả sai,
  gõ `ROLLBACK;` thay cho `COMMIT;`.
- **Khi đang có đơn `pending`:** sách được ẩn vẫn nằm trong các đơn `pending` đó. App cũng xử lý như vậy.

---

## 8. Cập nhật trạng thái đơn hàng

Làm theo logic của app (`orders/service.py` `transition`, `orders/state_machine.py`). Đổi trạng thái phải làm
3 việc trong **cùng một transaction**:
1. Kiểm tra bước chuyển có hợp lệ không.
2. Trừ hoặc hoàn lại tồn kho (`books.quantity`).
3. Ghi lịch sử vào `order_status_history`.

```
pending ──► confirmed ──► shipping ──► completed
   │            │            │
   └────────────┴────────────┴──► cancelled
```

`completed` và `cancelled` là trạng thái cuối. Người mua chỉ được tự huỷ khi đơn còn `pending`, admin được
làm mọi bước hợp lệ.

| Bước chuyển | Ảnh hưởng tồn kho |
|---|---|
| `pending → confirmed` | **Trừ** `books.quantity` |
| `confirmed/shipping → cancelled` | **Cộng lại** `books.quantity` |
| `pending → cancelled` | Không đổi. Đơn pending chỉ giữ chỗ, chưa trừ kho |
| `confirmed → shipping`, `shipping → completed` | Không đổi |

### 8a. Xác nhận đơn: `pending → confirmed` (trừ kho)

```sql
BEGIN;

-- Khoá đơn và kiểm tra trạng thái hiện tại
SELECT id, status FROM orders WHERE id = :order_id FOR UPDATE;
-- Phải là 'pending', nếu không thì ROLLBACK

-- Khoá sách theo thứ tự id tăng dần (tránh deadlock)
SELECT id, quantity FROM books
WHERE id IN (SELECT book_id FROM order_items WHERE order_id = :order_id)
ORDER BY id FOR UPDATE;

-- Kiểm tra đủ hàng: phải trả về 0 dòng, nếu có dòng thì ROLLBACK
SELECT b.id, b.title, b.quantity, oi.quantity AS can
FROM order_items oi JOIN books b ON b.id = oi.book_id
WHERE oi.order_id = :order_id AND b.quantity < oi.quantity;

-- Trừ kho
UPDATE books b
SET quantity = b.quantity - oi.quantity, updated_at = now()
FROM order_items oi
WHERE oi.order_id = :order_id AND oi.book_id = b.id;

-- Đổi trạng thái (thêm điều kiện status để không đổi nhầm)
UPDATE orders SET status = 'confirmed', updated_at = now()
WHERE id = :order_id AND status = 'pending';

-- Ghi lịch sử
INSERT INTO order_status_history (order_id, from_status, to_status, actor_id)
VALUES (:order_id, 'pending', 'confirmed', :admin_id);

COMMIT;
```

`CHECK` `ck_books_quantity` (`quantity >= 0`) cũng sẽ báo lỗi nếu trừ quá số tồn, nên đây là lớp bảo vệ
thứ hai.

### 8b. Giao hàng: `confirmed → shipping`

```sql
BEGIN;
UPDATE orders SET status = 'shipping', updated_at = now()
WHERE id = :order_id AND status = 'confirmed';
-- Nếu báo "UPDATE 0" thì đơn không ở trạng thái confirmed: ROLLBACK

INSERT INTO order_status_history (order_id, from_status, to_status, actor_id)
VALUES (:order_id, 'confirmed', 'shipping', :admin_id);
COMMIT;
```

### 8c. Hoàn tất: `shipping → completed`

```sql
BEGIN;
UPDATE orders SET status = 'completed', updated_at = now()
WHERE id = :order_id AND status = 'shipping';

INSERT INTO order_status_history (order_id, from_status, to_status, actor_id)
VALUES (:order_id, 'shipping', 'completed', :admin_id);
COMMIT;
```

### 8d. Huỷ đơn `pending` (không đổi kho)

```sql
BEGIN;
UPDATE orders
SET status = 'cancelled', cancelled_reason = :ly_do, updated_at = now()
WHERE id = :order_id AND status = 'pending';

INSERT INTO order_status_history (order_id, from_status, to_status, actor_id)
VALUES (:order_id, 'pending', 'cancelled', :actor_id);
COMMIT;
```

### 8e. Huỷ đơn `confirmed` / `shipping` (cộng lại kho)

```sql
BEGIN;

SELECT id, status FROM orders WHERE id = :order_id FOR UPDATE;
-- Ghi lại status cũ ('confirmed' hoặc 'shipping') để dùng cho câu INSERT bên dưới

SELECT id FROM books
WHERE id IN (SELECT book_id FROM order_items WHERE order_id = :order_id)
ORDER BY id FOR UPDATE;

-- Hoàn kho
UPDATE books b
SET quantity = b.quantity + oi.quantity, updated_at = now()
FROM order_items oi
WHERE oi.order_id = :order_id AND oi.book_id = b.id;

UPDATE orders
SET status = 'cancelled', cancelled_reason = :ly_do, updated_at = now()
WHERE id = :order_id AND status IN ('confirmed', 'shipping');

INSERT INTO order_status_history (order_id, from_status, to_status, actor_id)
VALUES (:order_id, :status_cu, 'cancelled', :admin_id);

COMMIT;
```

### 8f. Bản gọn: một câu cho bước chuyển không ảnh hưởng kho

Dùng được cho `confirmed→shipping`, `shipping→completed`, `pending→cancelled`. Câu này đổi trạng thái và ghi
lịch sử cùng lúc, chỉ khi đơn đang đúng trạng thái nguồn:

```sql
WITH changed AS (
  UPDATE orders
  SET status = 'shipping', updated_at = now()
  WHERE id = :order_id AND status = 'confirmed'
  RETURNING id
)
INSERT INTO order_status_history (order_id, from_status, to_status, actor_id)
SELECT id, 'confirmed', 'shipping', :admin_id FROM changed;
-- Báo "INSERT 0 0" nghĩa là đơn không ở trạng thái confirmed, không có gì thay đổi
```

### 8g. Kiểm tra sau khi đổi

```sql
SELECT o.code, o.status, o.cancelled_reason,
       h.from_status, h.to_status, h.actor_id, h.at
FROM orders o
LEFT JOIN order_status_history h ON h.order_id = o.id
WHERE o.id = :order_id
ORDER BY h.at;
```

**Không nên chỉ chạy `UPDATE orders SET status = ...`:**
- **Kho sai:** xác nhận đơn mà không trừ kho thì bán vượt số sách có. Huỷ đơn đã xác nhận mà không cộng lại
  thì mất hàng trong kho.
- **Thiếu lịch sử:** trang chi tiết đơn sẽ không hiện bước vừa đổi.
- **Không chặn bước sai:** có thể đổi ngược, ví dụ `completed → pending`, điều app không cho phép.

Nếu backend đang chạy, cách an toàn nhất là gọi API admin đổi trạng thái đơn (`orders/admin_router.py`).
Khi đó app tự lo cả 3 việc trên.

---

## 9. Tác giả của sách (từ migration `0013`)

Mỗi sách có **tối đa 1 tác giả**, lưu ở cột `books.author_id` (FK → `authors.id`, `ON DELETE RESTRICT`,
index `ix_books_author_id`). Bảng `book_authors` và cột chữ `books.author` đã bị xoá.

```sql
-- Sách kèm tên tác giả
SELECT b.id, b.title, b.author_id, a.name AS author
FROM books b
LEFT JOIN authors a ON a.id = b.author_id
ORDER BY b.id;

-- Lọc sách theo tác giả (?author_id=)
SELECT * FROM books WHERE author_id = :author_id;

-- Gán / đổi tác giả cho sách (kiểm tra tác giả tồn tại trước, app báo AUTHOR_NOT_FOUND)
UPDATE books SET author_id = :author_id, updated_at = now() WHERE id = :book_id;

-- Bỏ tác giả khỏi sách
UPDATE books SET author_id = NULL, updated_at = now() WHERE id = :book_id;

-- Số sách của mỗi tác giả
SELECT a.id, a.name, count(b.id) AS book_count
FROM authors a
LEFT JOIN books b ON b.author_id = a.id
GROUP BY a.id
ORDER BY lower(immutable_unaccent(a.name));

-- Xoá tác giả, gộp sách sang tác giả khác (DELETE /admin/authors/{id}?merge_into=)
BEGIN;
UPDATE books SET author_id = :merge_into, updated_at = now() WHERE author_id = :author_id;
DELETE FROM authors WHERE id = :author_id;  -- báo lỗi FK nếu vẫn còn sách trỏ tới
COMMIT;
```
