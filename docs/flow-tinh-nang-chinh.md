# Flow các tính năng chính

Tài liệu mô tả luồng xử lý end-to-end (UI → hook → API → service → DB) của các tính năng chính.
Quét từ code hiện tại trên `master`. Đường dẫn backend tính từ `backend/app/`, frontend từ `frontend/src/`.

## Mục lục

1. [Xác thực: đăng ký, đăng nhập, refresh, đăng xuất](#1-xác-thực)
2. [Tìm kiếm & lọc sách (shop)](#2-tìm-kiếm--lọc-sách-shop)
3. [Xem chi tiết sách](#3-xem-chi-tiết-sách)
4. [Giỏ hàng](#4-giỏ-hàng)
5. [Đặt hàng (checkout)](#5-đặt-hàng-checkout)
6. [Đơn hàng của tôi: xem, huỷ](#6-đơn-hàng-của-tôi)
7. [Admin: tạo / sửa sách + ảnh](#7-admin-tạo--sửa-sách)
8. [Admin: kho sách (tìm kiếm, ẩn/hiện, số lượng, xoá, bulk)](#8-admin-kho-sách)
9. [Admin: tìm kiếm & xử lý đơn hàng](#9-admin-tìm-kiếm--xử-lý-đơn-hàng)
10. [Admin: tác giả & thể loại](#10-admin-tác-giả--thể-loại)
11. [Admin: người dùng (tìm, khoá/mở khoá)](#11-admin-người-dùng)
12. [Hồ sơ cá nhân](#12-hồ-sơ-cá-nhân)
13. [Cơ chế tồn kho (dùng chung)](#13-cơ-chế-tồn-kho-dùng-chung)
14. [Bảng tổng hợp endpoint](#14-bảng-tổng-hợp-endpoint)

---

## 1. Xác thực

**Trang:** `/login`, `/register` → `features/auth/components/auth-forms.tsx`
**Hook:** `features/auth/hooks/use-auth.ts` (`useLogin`, `useRegister`, `useLogout`)
**Backend:** `modules/auth/router.py`, `modules/auth/service.py`

### Đăng ký
1. User điền form (zod schema trong `lib/validation/`).
2. `useRegister` → `POST /api/v1/auth/register` (rate limit 10/phút).
3. `service.register`: hash password, insert `users`. Trùng email → `409 EMAIL_TAKEN`.
4. Thành công → form gọi tiếp `useLogin` với email/password vừa nhập (tự đăng nhập).

### Đăng nhập
1. `useLogin(next)` → `POST /api/v1/auth/login` (rate limit 10/phút).
2. `service.login`: kiểm tra email + `verify_password`.
   - Sai → `401 INVALID_CREDENTIALS`; tài khoản bị khoá → `403 ACCOUNT_LOCKED`.
3. `set_auth_cookies`: set 2 cookie httpOnly `access_token` (JWT có `role`) và `refresh_token`.
4. FE: ghi user vào cache `SESSION_KEY`, invalidate toàn bộ query, redirect tới `next`
   (chỉ chấp nhận đường dẫn nội bộ qua `safeNext`), mặc định `/admin` cho admin và `/` cho buyer.

### Refresh token tự động
- `lib/api/client.ts` → `browserFetch`: khi API trả 401 (trừ các endpoint auth), gọi
  `POST /api/v1/auth/refresh` **một lần** (dùng chung promise cho các request song song), rồi retry.
- Refresh thất bại → redirect `/login?next=...` (trừ `/api/v1/me`: 401 ở đây nghĩa là "chưa đăng nhập").
- `serverApi()` (RSC) không refresh được, chỉ browser client làm việc này.

### Đăng xuất
`useLogout` → `POST /api/v1/auth/logout` → xoá cookie → FE `qc.clear()`, về `/`.

### Bảo vệ route (`middleware.ts`)
- `/account`, `/checkout`, `/orders` cần đăng nhập; `/admin` cần role `admin` (đọc từ payload JWT,
  không verify, chỉ để điều hướng).
- Chưa đăng nhập → `/login?next=...`; không phải admin → `/`.
- API mới là nơi enforce thật (`CurrentUser`, `require_admin` trong `core/deps.py`).

---

## 2. Tìm kiếm & lọc sách (shop)

**Điểm vào:**
- Ô tìm kiếm trên header (`features/home/components/home-header-main.tsx`): submit → `router.push("/books?text=...")`.
- Trang `/books` (`app/(shop)/books/page.tsx`) → `BookList` (`features/catalog/components/book-list.tsx`).

**Luồng:**
1. **SSR lần đầu:** page đọc `searchParams` → `parseBookQuery` (`lib/book-query.ts`) → `getBooks(query)`
   (`features/catalog/server.ts`, `publicApi`) → truyền `initial` xuống client.
2. **Client:** `useBookQuery("/books", initial)` (`features/catalog/hooks/use-catalog.ts`):
   - Bộ lọc nằm trên **URL** (nguồn sự thật duy nhất). `setFilters` merge + reset về page 1,
     `router.replace` không scroll.
   - Ô text có **debounce 350ms** trước khi ghi lên URL.
   - `useQuery(["books", filters])` với `keepPreviousData`; dùng `initialData` nếu URL vẫn khớp query SSR.
   - Gọi `GET /api/v1/books?text=&category=&price_min=&price_max=&condition_min=&in_stock=&sort=&page=&size=`.
3. **Backend:** `catalog/router.py::list_books` → `service.search_books` → `search.search_books(public=True)`:
   - `build_filters`: luôn lọc `is_visible = true`; thêm thể loại (slug), tác giả, khoảng giá,
     khoảng `condition_pct`, `in_stock` (`quantity > 0`).
   - `apply_text` (nếu có text), tìm theo **tiêu đề + tác giả**:
     - bỏ dấu tiếng Việt bằng `immutable_unaccent`;
     - khớp khi **mọi từ** đều xuất hiện (`LIKE %từ%`) **hoặc** độ giống trigram (`pg_trgm similarity`)
       > 0.3, nên chịu được lỗi gõ sai;
     - `rank = similarity + (khớp đủ từ ? 1 : 0)`.
   - Đếm `total`, sắp xếp theo `sort`: `newest` (mặc định), `price_asc`, `price_desc`, `title_asc`,
     `condition_desc`, `relevance` (theo `rank`).
   - Phân trang offset/limit, eager-load ảnh.
   - Tính `available` cho từng sách qua `Inventory.available()` (xem [§13](#13-cơ-chế-tồn-kho-dùng-chung)).
4. Trả `Page[BookCard]` → render grid `BookCard`, skeleton khi loading, `EmptyState` + nút "Xoá bộ lọc"
   khi rỗng, `Pagination`.

**Danh sách thể loại cho bộ lọc:** `useCategories` → `GET /api/v1/categories` (kèm `book_count`), cache 5 phút.

---

## 3. Xem chi tiết sách

**Trang:** `/books/[slug]` (`app/(shop)/books/[slug]/page.tsx`, Server Component)

1. `getBook(slug)` → `GET /api/v1/books/{slug}`.
2. `catalog.service.get_book`: tìm theo `slug` + `is_visible = true`, không có → `404` → `notFound()`.
3. Trả `BookDetail` kèm `available`.
4. `getRelatedBooks(book.id, category.slug)`: sách cùng thể loại.
5. Render gallery, thông tin, bảng thông số, mô tả, sách liên quan. `BookDetailBuyBox` (client) có nút
   thêm vào giỏ ([§4](#4-giỏ-hàng)), giới hạn theo `available`.
6. `generateMetadata` sinh title/description/OG image từ sách.

---

## 4. Giỏ hàng

**Trang:** `/cart` → `features/cart/components/cart-view.tsx`
**Hook:** `features/cart/hooks/use-cart.ts`
**Backend:** `modules/cart/router.py`, `modules/cart/service.py`

> Giỏ hàng lưu trên server theo user (bảng `carts`, `cart_items`), tạo lazily ở lần dùng đầu.
> Khách chưa đăng nhập: giỏ rỗng, không gọi API.

### Thêm vào giỏ (`useAddToCart`)
1. Chưa đăng nhập → chuyển `/login?next=<trang hiện tại>`.
2. Các lần bấm được **xếp hàng tuần tự** (`scope: "cart-add"`) để tránh race.
3. Đọc giỏ mới nhất từ server (`GET /api/v1/cart`) → lấy SL hiện tại → `PUT /api/v1/cart/items/{book_id}`
   với `quantity = hiện tại + thêm` (PUT là số lượng tuyệt đối).
4. `cart.service.set_item`:
   - sách không tồn tại / bị ẩn → `BOOK_UNAVAILABLE`;
   - `quantity > Inventory.available()` → `OUT_OF_STOCK`;
   - upsert `cart_items`.
5. Cập nhật badge header từ response, toast "Đã thêm vào giỏ hàng"; lỗi tồn kho → toast tương ứng.

### Đổi số lượng / xoá / xoá hết (`useCart`)
- `setQty` → `PUT /cart/items/{id}` (qty = 0 nghĩa là xoá), `remove` → `DELETE /cart/items/{id}`,
  `clear` → `DELETE /cart`.
- **Optimistic update**: sửa cache ngay, rollback nếu lỗi, rồi invalidate `["cart"]`.

### Xem giỏ
`GET /api/v1/cart` → mỗi dòng có snapshot sách, `available` (chỉ để hiển thị) và `line_total`.
**Giỏ không giữ hàng**: tồn kho chỉ bị giữ khi đặt đơn.

---

## 5. Đặt hàng (checkout)

**Trang:** `/checkout` (cần login) → `features/cart/components/checkout-view.tsx`
**Hook:** `features/orders/hooks/use-orders.ts::usePlaceOrder`
**Backend:** `orders/router.py::place_order` → `orders/service.py::place_order`

### Frontend
1. Load giỏ; giỏ rỗng → `EmptyState` "Giỏ hàng đang trống".
2. Prefill người nhận + SĐT từ profile (không ghi đè nếu user đã gõ).
3. Form (zod `checkoutSchema`): `ship_recipient`, `ship_phone`, `ship_address`,
   `payment_method` (`cod` | `bank_transfer`), `note`.
4. **Chặn sớm** nếu có dòng bị ẩn, hết hàng hoặc vượt `available`.
5. Submit → `POST /api/v1/orders`.

### Backend (một transaction, commit một lần ở cuối request)
1. Lấy `cart_items` của user; rỗng → `CART_EMPTY`.
2. Kiểm tra mọi sách tồn tại & `is_visible`; không → `BOOK_UNAVAILABLE` (`details.book_id`).
3. Tạo `Order` trạng thái `pending`, mã `BSyyMMdd-XXXXXX` (`generate_code`), flush để có `id`.
4. **`Inventory.allocate(lines, owner=order)`**: khoá các dòng `books` (`SELECT ... FOR UPDATE`,
   theo thứ tự id tăng dần để tránh deadlock), tính lại `available`, thiếu → `OUT_OF_STOCK`
   (`book_id`, `requested`, `available`) và rollback toàn bộ.
5. Tạo `OrderItem` với **giá chụp tại thời điểm đặt**, tính `subtotal`/`total` (phí ship = 0).
6. Ghi `OrderStatusHistory` (null → pending), **xoá giỏ hàng**.
7. Trả `OrderDetail`.

> Đơn `pending` **không trừ** `books.quantity`, nhưng được tính là đang giữ chỗ
> (`available = quantity − SL trong các đơn pending`).

### Sau khi đặt
- Thành công: toast "Đặt hàng thành công. Mã đơn ...", `router.replace("/orders/{id}?placed=1")`,
  invalidate `cart`, `orders`, `book`, `books`.
- Lỗi `OUT_OF_STOCK`/`BOOK_UNAVAILABLE`: hiện thông báo + nút xử lý dòng sách gây lỗi; lỗi 422 gắn vào
  field qua `applyServerErrors`.

---

## 6. Đơn hàng của tôi

**Trang:** `/orders` (`order-list.tsx`), `/orders/[id]` (`order-detail.tsx`, `status-timeline.tsx`)
**Hook:** `useOrders(page)`, `useOrder(id)`, `useCancelOrder`

### Danh sách / chi tiết
- `GET /api/v1/orders?page=&size=` → `service.list_orders(OrderFilter(user_id=me))`, mới nhất trước.
- `GET /api/v1/orders/{id}` → `service.get_order`: đơn của người khác → `404` (không lộ việc đơn tồn tại).
  Response có `items`, `history` (timeline) và `allowed_transitions` theo role người xem.

### Huỷ đơn (buyer)
1. Nút huỷ chỉ hiện khi `allowed_transitions` có `cancelled`. Buyer chỉ được huỷ khi đơn **`pending`**.
2. `POST /api/v1/orders/{id}/cancel` `{ reason? }` → `service.transition(..., cancelled)`.
3. Đơn không còn pending → `INVALID_TRANSITION` / `Forbidden`.
4. `Inventory.release`: với đơn pending không cần cộng lại kho, chỉ cần đổi trạng thái là hết giữ chỗ.
5. Lưu `cancelled_reason`, ghi history, invalidate `order`, `orders`, `book`.

---

## 7. Admin: tạo / sửa sách

**Trang:** `/admin/books/new`, `/admin/books/[id]` → `features/admin/components/book/book-form.tsx`
**Hook:** `useAdminBook`, `useAdminCategories`, `useSaveBook`, `useUploadBookImage`,
`useDeleteBookImage`, `useReorderBookImages` (`features/admin/hooks/use-admin.ts`)
**Backend:** `catalog/admin_router.py`, `catalog/service.py`, `media/router.py`, `media/service.py`

### Tạo sách
1. Form (zod `lib/validation/book.ts`): thể loại, tiêu đề, 1 tác giả (`AuthorPicker` chọn một, tìm qua
   `GET /admin/authors?q=`), NXB, năm XB, giá (VND nguyên), tình trạng `condition_pct` (10–100),
   mô tả, số lượng, hiển thị.
2. Ảnh chọn **trước khi có sách** được giữ tạm trong state (`drafts`).
3. Submit → `POST /api/v1/admin/books` với `author_id` (hoặc `null` nếu không có tác giả).
4. `service.create_book`:
   - kiểm tra thể loại tồn tại (`404` nếu không);
   - sinh `slug` duy nhất từ tiêu đề (`slugify`, xử lý `đ`);
   - kiểm tra tác giả tồn tại (`AUTHOR_NOT_FOUND`), insert `books` với cột `author_id`.
5. FE: thành công thì **upload lần lượt** từng ảnh draft → `POST /admin/books/{id}/images`;
   ảnh lỗi thì báo "Đã tạo sách nhưng N ảnh tải lên thất bại". Xong → `router.push("/admin")`.
6. Lỗi: `AUTHOR_NOT_FOUND` gắn vào field tác giả; 422 qua `applyServerErrors`.

### Sửa sách
1. `GET /admin/books/{id}` → `form.reset(...)` (chờ hydrate xong mới hiện form để không nháy trống).
2. Submit → `PATCH /admin/books/{id}` → `service.update_book`:
   - chỉ cập nhật field được gửi; đổi tiêu đề thì sinh lại slug;
   - `quantity` đi qua **`Inventory.set_quantity`**: không được nhỏ hơn số bản đang giữ bởi đơn pending
     → `QUANTITY_BELOW_PENDING` (`details.pending`);
   - `author_id` → kiểm tra tồn tại rồi ghi vào `books.author_id`; gửi `null` để bỏ tác giả.

### Ảnh sách (`image-uploader.tsx`)
- **Upload** (kéo-thả hoặc chọn file): `POST /admin/books/{id}/images` (multipart).
  `media.service.save_image`: giới hạn `MAX_UPLOAD_MB` (`IMAGE_TOO_LARGE`), kiểm tra nội dung thật bằng
  Pillow (chỉ JPEG/PNG/WebP, nếu không → `INVALID_IMAGE`), resize cạnh dài tối đa 1600px, chuyển sang
  **WebP q85**, lưu `media/books/<uuid>.webp`. Ảnh mới có `position` = max + 1.
- **Sắp xếp lại**: `PUT /admin/books/{id}/images` `{ids: [...]}`, phải đủ và đúng bộ id
  (`INVALID_IMAGE_ORDER`). Ảnh `position = 0` là ảnh bìa.
- **Xoá**: `DELETE /admin/books/{id}/images/{image_id}` → xoá DB rồi xoá file.

---

## 8. Admin: kho sách

**Trang:** `/admin` → `features/admin/components/inventory/inventory-home.tsx`
(header thống kê, status strip, toolbar, bảng/thẻ, bulk bar)
**Hook:** `useInventoryOverview`, `useAdminBooks(filters)`, `use-admin-inventory-filters.ts` (filter trên URL),
`useToggleVisible`, `useSetBookQuantity` + `use-quantity-draft.ts`, `useDeleteBook`, `useBulkBooks`

### Thống kê đầu trang
`GET /admin/inventory/overview` → `reports/service.py::inventory_overview`: tổng bản, tổng đầu sách,
số thể loại, % đã phân loại, giá trị tồn ước tính (`Σ price × quantity`), % bản tình trạng ≥ 80%,
số sách nhập trong tuần (từ thứ Hai 00:00 UTC), số đầu sách còn hàng / hết hàng / ẩn, số đơn pending.

### Tìm kiếm & lọc sách (admin)
`GET /admin/books` dùng chung `BookQuery` với shop, nhưng `public=False`:
- Không ép `is_visible`; thêm filter `visible` và `stock` (`in_stock` | `out_of_stock` | `hidden`).
- **Tìm theo mã kho**: text dạng `MS-00012` / `ms12` / `12` → khớp `book.id = 12` **hoặc** khớp text.
- Còn lại giống shop (bỏ dấu, trigram, sort, phân trang).

### Thao tác trên từng dòng
- **Ẩn/hiện**: `PATCH /admin/books/{id}` `{is_visible}`.
- **Sửa số lượng inline**: `PATCH ... {quantity}` → `Inventory.set_quantity` (có thể `QUANTITY_BELOW_PENDING`).
- **Xoá**: `DELETE /admin/books/{id}` → `service.delete_book`:
  - sách **đã có trong đơn hàng** → không xoá, chỉ **ẩn** (`{deleted:false, hidden:true}`);
  - chưa từng bán → xoá thật.

### Bulk
`POST /admin/books/bulk` `{ids, action: hide|show|delete}`: hide/show dùng một câu UPDATE;
delete chạy `delete_book` cho từng id (cùng quy tắc ẩn/xoá), trả `{updated, deleted, hidden}`. Bỏ qua id không tồn tại.

---

## 9. Admin: tìm kiếm & xử lý đơn hàng

**Trang:** `/admin/orders` → `orders-page.tsx` (pipeline trạng thái, toolbar, bảng/thẻ,
drawer chi tiết `?order={id}`); `/admin/orders/[id]`
**Hook:** `useAdminOrders`, `useAdminOrderCounts`, `useAdminOrder`, `useTransitionOrder`,
`use-admin-order-filters.ts` (filter trên URL)

### Đếm theo trạng thái (pipeline)
`GET /admin/orders/counts` → số đơn mỗi trạng thái + `all` + `stale_pending`
(đơn pending quá 24h, hiển thị badge "Chờ hơn 1 ngày"). Không phụ thuộc bộ lọc.

### Tìm kiếm & lọc đơn
`GET /admin/orders?status=&q=&sort=&user_id=&page=&size=` → `service.list_orders`:
- `status`: lọc theo trạng thái.
- `q` (hoặc `code`, alias), khớp **một trong**:
  - mã đơn (`icontains`);
  - tên người nhận, **không dấu** (`unaccent ILIKE`);
  - **số điện thoại** nếu chuỗi có ≥ 3 chữ số (so khớp sau khi bỏ ký tự không phải số).
- `user_id`: đơn của một khách (dùng từ trang Người dùng).
- `sort`: `newest` | `oldest` | `total_desc`.
- Mỗi dòng có `copies` (tổng số bản) và **`has_shortage`**: đơn pending có dòng mà `books.quantity`
  < SL đặt, nghĩa là xác nhận sẽ lỗi. FE khoá nút xác nhận và cảnh báo.

### Chi tiết đơn (drawer / trang)
`GET /admin/orders/{id}` → như buyer, thêm `user_email` và cờ `short` trên từng item (đơn pending).

### Chuyển trạng thái
`POST /admin/orders/{id}/transition` `{to, reason?}` → `service.transition`:

```
pending ──► confirmed ──► shipping ──► completed
   │            │            │
   └────────────┴────────────┴──► cancelled
```

| Bước | Ai được làm | Ảnh hưởng kho (`Inventory`) |
|---|---|---|
| pending → confirmed | admin | `commit`: khoá sách, **trừ `books.quantity`**; thiếu → `OUT_OF_STOCK` |
| confirmed → shipping | admin | không đổi |
| shipping → completed | admin | không đổi |
| pending → cancelled | admin, buyer | `release`: không cộng (chưa trừ), chỉ hết giữ chỗ |
| confirmed/shipping → cancelled | admin | `release`: **cộng lại** `books.quantity` |
| completed / cancelled | không ai | trạng thái cuối |

Quy trình trong service:
1. `SELECT order FOR UPDATE`.
2. `state_machine.is_legal`, không hợp lệ → `INVALID_TRANSITION`.
3. `state_machine.may_transition(role)`, không có quyền → `Forbidden`.
4. Gọi `Inventory` **trước** khi đổi status (vì Inventory dựa vào status hiện tại).
5. Đổi `status`, lưu `cancelled_reason` nếu huỷ, ghi `OrderStatusHistory` (actor = admin).

FE: nút "bước tiếp theo" lấy từ `allowed_transitions` (`nextStepFor`), huỷ qua
`order-cancel-dialog.tsx` (nhập lý do).

---

## 10. Admin: tác giả & thể loại

### Tác giả (`/admin/authors` → `authors-page.tsx`, `author-form-dialog.tsx`, `author-delete-dialog.tsx`)
- **Danh sách/tìm**: `GET /admin/authors?q=`, tìm tên không dấu, có `book_count`, sắp theo tên.
- **Tạo / sửa**: `POST` / `PATCH /admin/authors/{id}`. Tên trùng (không phân biệt hoa thường, dấu)
  → `AUTHOR_EXISTS`. Sách lấy tên qua `books.author_id` nên đổi tên không cần cập nhật gì thêm.
- **Xoá**: `DELETE /admin/authors/{id}?merge_into=`:
  - còn sách và không có `merge_into` → `AUTHOR_IN_USE` (`book_count`); dialog cho chọn tác giả để gộp;
  - gộp: `UPDATE books SET author_id = <đích>` cho các sách của tác giả cũ, rồi xoá tác giả.
  - `merge_into` trùng chính nó → `INVALID_MERGE_TARGET`.

### Thể loại (`/admin/categories` → `categories-page.tsx`, ...)
- `GET /admin/categories` (kèm `book_count`), `POST`, `PATCH` (sinh lại slug); trùng tên → `CATEGORY_EXISTS`.
- **Xoá**: `DELETE /admin/categories/{id}?move_to=`: còn sách mà không có `move_to` → `CATEGORY_NOT_EMPTY`;
  có `move_to` thì chuyển sách sang thể loại đó rồi xoá. Trùng chính nó → `INVALID_MOVE_TARGET`.

---

## 11. Admin: người dùng

**Trang:** `/admin/users` → `users-page.tsx` (header thống kê, toolbar, bảng/thẻ, `user-detail-dialog`, `user-lock-dialog`)
**Hook:** `useAdminUsers`, `useAdminUserCounts`, `useSetUserLocked`, `use-admin-user-filters.ts`

- **Thống kê**: `GET /admin/users/counts` → tổng, đang hoạt động, bị khoá, mới trong tuần.
- **Tìm kiếm**: `GET /admin/users?search=&status=active|locked`: khớp họ tên (không dấu), email,
  hoặc SĐT (≥ 3 chữ số). Mỗi user kèm `order_count` và `active_order_count` (một subquery gom nhóm, không N+1).
- **Khoá / mở khoá**: `POST /admin/users/{id}/lock|unlock`.
  Không tự khoá mình (`CANNOT_LOCK_SELF`), không khoá admin (`CANNOT_LOCK_ADMIN`). Ghi `locked_at`.
  User bị khoá sẽ bị chặn ở **login và refresh** (`ACCOUNT_LOCKED`), nên phiên hiện tại hết hiệu lực
  khi access token hết hạn.
- Xem đơn của user: từ `user-detail-dialog` có link sang `/admin/orders?user={id}` (bộ lọc FE đổi
  thành param API `user_id`).

---

## 12. Hồ sơ cá nhân

**Trang:** `/account/profile` → `features/account/components/profile-form.tsx`, hook `use-account.ts`
- `GET /api/v1/me` lấy user hiện tại (cũng là nguồn của `useSession`).
- `PATCH /api/v1/me` cập nhật họ tên / SĐT (`users.service.update_profile`).
- Dữ liệu này được dùng để prefill form checkout.

---

## 13. Cơ chế tồn kho (dùng chung)

File: `modules/inventory/service.py` (lớp `Inventory`). **Chỉ module này được đọc/sửa `books.quantity`.**

| Hàm | Dùng ở | Ý nghĩa |
|---|---|---|
| `available(ids, owner?)` | list/detail sách, giỏ hàng | `quantity − Σ SL trong đơn pending` (≥ 0) |
| `allocate(lines, owner)` | đặt hàng | Khoá sách (FOR UPDATE, id tăng dần), tất cả hoặc không, thiếu → `OUT_OF_STOCK` |
| `commit(owner)` | pending → confirmed | Trừ thật `quantity` |
| `release(owner)` | huỷ đơn | Cộng lại nếu đơn đã confirmed/shipping |
| `set_quantity(id, qty)` | admin sửa SL | Không cho nhỏ hơn SL đang giữ bởi đơn pending |
| `shortages_for(order_ids)` | admin list/chi tiết đơn | Dự đoán đơn pending nào xác nhận sẽ lỗi |

Không có bảng "allocation" riêng: phần giữ chỗ được suy ra từ `order_items` của các đơn `pending`.
Row lock được giữ đến hết transaction, nên hai người cùng mua bản cuối không thể cùng đặt thành công.

```
Thêm giỏ ──(chỉ kiểm tra available, không giữ)──► Đặt hàng ──allocate──► pending (giữ chỗ)
                                                                          │
                                         admin xác nhận ──commit (trừ kho)┤
                                                                          │
                                         huỷ ──release (cộng lại nếu đã trừ)
```

---

## 14. Bảng tổng hợp endpoint

Tất cả dưới prefix `/api/v1`. Lỗi trả dạng `{"error": {"code", "message", "details"}}`,
FE hiển thị text theo `code` qua `lib/error-messages.ts`.

| Nhóm | Method & path | Quyền |
|---|---|---|
| Auth | `POST /auth/register`, `/auth/login`, `/auth/logout`, `/auth/refresh` | public / login |
| Me | `GET`, `PATCH /me` | login |
| Catalog | `GET /categories`, `GET /books`, `GET /books/{slug}` | public |
| Cart | `GET /cart`, `PUT /cart/items/{book_id}`, `DELETE /cart/items/{book_id}`, `DELETE /cart` | login |
| Orders | `POST /orders`, `GET /orders`, `GET /orders/{id}`, `POST /orders/{id}/cancel` | login |
| Admin books | `GET`, `POST /admin/books`; `GET`, `PATCH`, `DELETE /admin/books/{id}`; `POST /admin/books/bulk` | admin |
| Admin images | `POST`, `PUT /admin/books/{id}/images`; `DELETE /admin/books/{id}/images/{image_id}` | admin |
| Admin authors | `GET`, `POST /admin/authors`; `GET`, `PATCH`, `DELETE /admin/authors/{id}` | admin |
| Admin categories | `GET`, `POST /admin/categories`; `PATCH`, `DELETE /admin/categories/{id}` | admin |
| Admin orders | `GET /admin/orders`, `GET /admin/orders/counts`, `GET /admin/orders/{id}`, `POST /admin/orders/{id}/transition` | admin |
| Admin users | `GET /admin/users`, `GET /admin/users/counts`, `POST /admin/users/{id}/lock`, `/unlock` | admin |
| Admin inventory | `GET /admin/inventory/overview` | admin |

Mã lỗi nghiệp vụ hay gặp: `EMAIL_TAKEN`, `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED`, `INVALID_REFRESH`,
`BOOK_UNAVAILABLE`, `OUT_OF_STOCK`, `CART_EMPTY`, `INVALID_TRANSITION`, `QUANTITY_BELOW_PENDING`,
`AUTHOR_NOT_FOUND`, `AUTHOR_EXISTS`, `AUTHOR_IN_USE`, `INVALID_MERGE_TARGET`, `CATEGORY_EXISTS`,
`CATEGORY_NOT_EMPTY`, `INVALID_MOVE_TARGET`, `INVALID_IMAGE`, `IMAGE_TOO_LARGE`, `INVALID_IMAGE_ORDER`,
`CANNOT_LOCK_SELF`, `CANNOT_LOCK_ADMIN`.
