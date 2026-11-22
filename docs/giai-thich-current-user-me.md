# Lấy thông tin user hiện tại (`GET /api/v1/me`)

Trong `backend/app/modules/users/router.py` không có logic xác thực nào. Endpoint `GET /me` chỉ trả về
`user` đã được FastAPI chuẩn bị sẵn:

```python
@router.get("", response_model=UserRead)
async def get_me(user: CurrentUser):
    return user
```

Phần lấy user hiện tại nằm ở **dependency `CurrentUser`** trong `backend/app/core/deps.py`.

## 1. `CurrentUser` là gì

```python
CurrentUser = Annotated[User, Depends(current_user)]
```

Khi khai báo tham số `user: CurrentUser`, FastAPI chạy hàm `current_user(...)` trước khi vào handler,
rồi truyền kết quả vào `user`. Nhờ vậy mọi endpoint cần đăng nhập (cart, orders, me…) chỉ cần thêm
tham số này.

## 2. Hàm `current_user` (`core/deps.py`) làm những gì

```python
async def current_user(
    session: SessionDep,
    access_token: Annotated[str | None, Cookie()] = None,
) -> User:
    payload = decode_token(access_token, "access") if access_token else None
    if payload is None:
        raise Unauthenticated("Not authenticated")
    user = await session.get(User, int(payload["sub"]))
    if user is None:
        raise Unauthenticated("Not authenticated")
    if user.is_locked:
        raise Forbidden("Account is locked", code="ACCOUNT_LOCKED")
    return user
```

Lần lượt từng bước:

| Bước | Việc làm | Nếu không hợp lệ |
|---|---|---|
| ① | FastAPI đọc cookie `access_token` từ request (`Cookie()`). Không cần header `Authorization` | Không có cookie → 401 |
| ② | `decode_token(token, "access")` (`core/security.py`) kiểm tra chữ ký JWT bằng `jwt_secret`, hạn `exp`, và `type == "access"` (refresh token bị từ chối ở đây) | Sai hoặc hết hạn → `None` → 401 |
| ③ | Lấy `payload["sub"]` (user id lúc tạo token) và query DB `session.get(User, id)` | User đã bị xoá → 401 |
| ④ | Kiểm tra `user.is_locked` | Bị khoá → 403 `ACCOUNT_LOCKED` |
| ⑤ | Trả về object `User` (SQLAlchemy model) | |

Lỗi `Unauthenticated` / `Forbidden` là `DomainError`, nên response có dạng
`{"error": {"code", "message", "details"}}`.

## 3. Token được tạo ở đâu

Khi login (`auth/service.py::set_auth_cookies`), server tạo token bằng
`create_access_token(user.id, role)`. Payload trông như sau:

```json
{ "sub": "12", "type": "access", "role": "admin", "iat": ..., "exp": ... }
```

Token được set vào cookie **httpOnly**: JS ở frontend không đọc được nhưng browser tự gửi kèm mỗi request.

Lưu ý: backend **không tin** field `role` trong token. Bước ③ luôn lấy user mới nhất từ DB, nên đổi
role hay khoá tài khoản có hiệu lực ngay ở request tiếp theo. Field `role` trong token chỉ được
`middleware.ts` của frontend dùng để điều hướng.

## 4. Trả response

`response_model=UserRead` (`users/schemas.py`) lọc object `User` chỉ còn các field
`id, email, full_name, phone, role, is_locked, created_at`. Vì vậy `password_hash` không bao giờ lộ ra
ngoài (`from_attributes=True` cho phép đọc trực tiếp từ ORM object).

## 5. Các endpoint khác dùng chung cơ chế này

- `PATCH /me` cũng nhận `user: CurrentUser`, rồi `update_profile` sửa đúng object đó.
- `AdminUser = Depends(require_admin)` xây trên `current_user` và thêm điều kiện `role == admin`.
  Các router admin gắn sẵn ở mức router: `dependencies=[Depends(require_admin)]`.

## 6. Phía frontend gọi `/me` thế nào

`frontend/src/lib/session.ts` → `useSession()`:

```ts
queryKey: ["me"],
queryFn: () => api.GET("/api/v1/me")   // lỗi → null (coi như chưa đăng nhập)
staleTime: 5 phút
```

- Browser client gửi cookie nhờ `credentials: "include"`.
- Khi access token hết hạn, `/me` trả 401. `browserFetch` (`lib/api/client.ts`) thử gọi `/auth/refresh`
  một lần rồi gọi lại `/me`. Riêng `/me` nằm trong `AUTH_NO_REDIRECT`, nên refresh thất bại thì
  **không** bị đẩy sang trang login: trả `null`, tức là khách.
- Header, giỏ hàng và checkout đều đọc user từ cache `["me"]` này.

## Tóm tắt luồng

```
Browser ──cookie access_token──► GET /api/v1/me
                                    │
                         Depends(current_user)
                                    │ decode JWT (chữ ký, exp, type=access)
                                    │ sub → SELECT user FROM DB
                                    │ check is_locked
                                    ▼
                         get_me(user) → return user
                                    │ lọc qua UserRead
                                    ▼
                         200 {id, email, full_name, phone, role, ...}
```
