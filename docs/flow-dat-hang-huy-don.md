# Flow đặt hàng và huỷ đơn

## Phần A. Đặt hàng

### A1. Frontend: trang `/checkout`

File: `frontend/src/features/cart/components/checkout-view.tsx`, hook `usePlaceOrder`
(`features/orders/hooks/use-orders.ts`).

1. **Kiểm tra đăng nhập**: `middleware.ts` chặn `/checkout`. Chưa đăng nhập thì chuyển sang
   `/login?next=/checkout`.
2. **Tải giỏ hàng** qua `useCart()` (`GET /api/v1/cart`). Giỏ rỗng thì hiện "Giỏ hàng đang trống" và
   nút "Xem sách".
3. **Điền sẵn form** từ profile (`useSession`): người nhận = `full_name`, SĐT = `phone`. Ô nào user đã
   gõ thì không bị ghi đè.
4. **Chặn sớm trước khi submit**: có dòng nào thoả một trong các điều kiện sau thì hiện "Có sách trong
   giỏ đã hết hoặc không đủ số lượng. Sửa giỏ hàng":
   ```ts
   const blocked = items.some(i => !i.book.is_visible || i.available <= 0 || i.quantity > i.available);
   ```
   Lý do: tồn kho có thể đã thay đổi trong lúc user đi từ trang giỏ sang trang checkout.
5. **Validate form** bằng zod `checkoutSchema`: `ship_recipient`, `ship_phone`, `ship_address`,
   `payment_method` (`cod` hoặc `bank_transfer`), `note` (không bắt buộc).
6. **Submit**: `place.mutate(...)` gọi `POST /api/v1/orders` với body:
   ```json
   { "ship_recipient": "...", "ship_phone": "...", "ship_address": "...",
     "payment_method": "cod", "note": null }
   ```
   Body **không chứa danh sách sách**. Server tự lấy các dòng từ giỏ hàng trong DB, nên client không
   sửa được giá hay số lượng.

### A2. Backend: `orders/service.py::place_order`

Toàn bộ chạy trong **một transaction**. `get_session` commit một lần khi request kết thúc. Gặp lỗi ở
bất kỳ bước nào thì rollback hết: không có đơn nào được tạo và giỏ vẫn còn nguyên.

```
① Lấy cart_items của user
      └─ rỗng → 400 CART_EMPTY
② Load các Book, kiểm tra tồn tại + is_visible
      └─ không → BOOK_UNAVAILABLE {book_id}
③ Tạo Order(status=pending, code=BSyyMMdd-XXXXXX, total=0) → flush để có order.id
④ Inventory.allocate(lines, owner=order)
      ├─ SELECT books ... FOR UPDATE (khoá theo id tăng dần)
      ├─ available = quantity − SL trong các đơn pending khác
      └─ thiếu → OUT_OF_STOCK {book_id, requested, available}
⑤ Tạo OrderItem cho từng sách, price = book.price lúc này (chụp giá)
   subtotal = Σ price × qty;  shipping_fee = 0;  total = subtotal
⑥ Ghi OrderStatusHistory(from=None, to=pending, actor=user)
⑦ Xoá giỏ hàng (cart_service.clear)
⑧ Trả OrderDetail (items, history, allowed_transitions)
```

Giải thích thêm:
- **Mã đơn** (`generate_code`): `BS` + ngày `yyMMdd` + 6 ký tự ngẫu nhiên, đã bỏ các ký tự dễ nhầm như
  `0/O`, `1/I`. Cột `code` trong DB là unique để chắc chắn không trùng.
- **Cần flush ở ③** vì `allocate` dùng `order.id` làm "chủ" của phần giữ chỗ.
- **Khoá dòng ở ④** đảm bảo khi hai người cùng mua cuốn cuối, người thứ hai phải đợi transaction đầu
  xong. Lúc đó đơn đầu đã là `pending` và được tính vào phần giữ chỗ, nên người thứ hai nhận
  `OUT_OF_STOCK`.
- **Đặt hàng chưa trừ `books.quantity`**. Đơn `pending` chỉ được *tính* là đang giữ chỗ, vì
  `available` trừ đi số lượng trong các đơn pending. Kho chỉ bị trừ thật khi admin xác nhận đơn.
- **Chụp giá ở ⑤**: admin đổi giá sách sau đó thì đơn cũ vẫn giữ giá lúc đặt.

### A3. Frontend sau khi đặt

**Thành công:**
- Toast "Đặt hàng thành công. Mã đơn BS...".
- `router.replace("/orders/{id}?placed=1")`. Trang chi tiết thấy `placed=1` thì hiện banner chúc mừng.
  Dùng `replace` nên bấm Back không quay lại trang checkout.
- Invalidate các query `cart`, `orders`, `book`, `books` để badge giỏ hàng về 0 và số lượng còn lại của
  sách được cập nhật.

**Lỗi:**

| Mã lỗi | UI |
|---|---|
| `OUT_OF_STOCK`, `BOOK_UNAVAILABLE` | Hiện thông báo lỗi kèm nút **Xoá "<tên sách>" khỏi giỏ** (tìm dòng gây lỗi theo `details.book_id`) |
| `CART_EMPTY` | Thông báo lỗi |
| 422 validation | `applyServerErrors` gắn lỗi vào từng ô input |

---

## Phần B. Huỷ đơn

### B1. Quy tắc trạng thái (`orders/state_machine.py`)

```
pending ──► confirmed ──► shipping ──► completed
   │            │            │
   └────────────┴────────────┴──► cancelled
```

```python
BUYER_ALLOWED = {(S.pending, S.cancelled)}   # buyer chỉ huỷ được khi đơn đang pending
# admin: được làm mọi bước hợp lệ, kể cả huỷ đơn confirmed/shipping
```

`completed` và `cancelled` là trạng thái cuối, không chuyển đi đâu được nữa.

### B2. Buyer huỷ: trang `/orders/[id]`

File: `features/orders/components/order-detail.tsx`, hook `useCancelOrder`.

1. Backend trả về `allowed_transitions` tính theo role người xem. Nút **Huỷ đơn** chỉ hiện khi danh
   sách này có `cancelled`, tức là đơn đang `pending`.
2. Bấm nút thì mở `ConfirmDialog` "Huỷ đơn hàng? Chỉ huỷ được khi đơn còn chờ xác nhận."
3. Xác nhận thì gọi `POST /api/v1/orders/{id}/cancel`. Màn của buyer hiện **không gửi lý do**, dù API
   có nhận `reason`.
4. Thành công: toast "Đã huỷ đơn hàng", invalidate `order`, `orders`, `book`.
5. Lỗi `INVALID_TRANSITION` hiện "Đơn hàng đã được xử lý, không thể huỷ". Trường hợp này xảy ra khi
   admin xác nhận đơn trong lúc buyer đang mở trang.

### B3. Admin huỷ: `/admin/orders`

Dùng `order-cancel-dialog.tsx` (có ô nhập lý do), gọi `POST /api/v1/admin/orders/{id}/transition` với
`{ "to": "cancelled", "reason": "..." }`. Admin huỷ được đơn ở các trạng thái `pending`, `confirmed`
và `shipping`.

### B4. Backend: `orders/service.py::transition`

Cả buyer lẫn admin đều đi qua hàm này. Đây là **nơi duy nhất thay đổi `order.status`**.

```
① SELECT order ... FOR UPDATE           (khoá đơn để không xử lý song song)
   └─ không có, hoặc buyer xem đơn của người khác → 404 (không lộ việc đơn tồn tại)
② state_machine.is_legal(src, cancelled)
   └─ src là completed/cancelled → INVALID_TRANSITION {from, to}
③ state_machine.may_transition(role, src, cancelled)
   └─ buyer huỷ đơn confirmed/shipping → 403 Forbidden
④ Inventory.release(order)              ← gọi TRƯỚC khi đổi status
⑤ order.cancelled_reason = reason
   order.status = cancelled
⑥ Ghi OrderStatusHistory(from=src, to=cancelled, actor)
⑦ Trả OrderDetail
```

### B5. Kho được trả lại thế nào (`Inventory.release`)

| Trạng thái trước khi huỷ | Đã trừ `books.quantity` chưa? | `release` làm gì |
|---|---|---|
| `pending` | Chưa, mới chỉ giữ chỗ | Không làm gì. Status đổi sang `cancelled` thì đơn không còn bị tính là pending, phần giữ chỗ tự mất |
| `confirmed` / `shipping` | Đã trừ lúc xác nhận (`commit`) | Khoá sách và **cộng lại** `quantity` |

Vì vậy `release` phải chạy **trước** bước ⑤. Nó cần đọc status cũ để biết đơn đã bị trừ kho hay chưa.
Nếu đổi status trước, `release` sẽ thấy `cancelled` và bỏ qua, làm mất số sách lẽ ra phải cộng lại.

---

## Tóm tắt vòng đời số lượng tồn kho

```
           Thêm giỏ          Đặt hàng              Admin xác nhận        Huỷ
quantity:     10       →       10          →             8         →     10 (nếu đã confirmed)
available:    10       →        8 (giữ 2)  →             8         →     10
           (chỉ check)   allocate + lock         commit (trừ thật)     release (cộng lại)
```

Ví dụ: đặt 2 cuốn trong kho có 10 cuốn. Phần giữ chỗ được tính lúc đặt, kho chỉ bị trừ thật lúc xác
nhận, và huỷ thì trả lại đúng trạng thái ban đầu.
