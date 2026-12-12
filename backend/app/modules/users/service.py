"""Nghiệp vụ người dùng: cập nhật hồ sơ (người mua) và quản lý tài khoản (admin)."""

import re
from datetime import UTC, datetime, timedelta

from sqlalchemy import Select, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import Conflict, NotFound
from app.core.pagination import Page, PageParams
from app.modules.orders.models import Order, OrderStatus
from app.modules.users.models import User, UserRole
from app.modules.users.schemas import (
    AdminUserRead,
    UserCounts,
    UserStatusFilter,
    UserUpdate,
)

# Số ngày gần đây để tính "đăng ký trong tuần".
NEW_USER_DAYS = 7
# Đơn đang xử lý (chưa hoàn tất/hủy) - dùng đếm active_order_count.
ACTIVE_ORDER_STATUSES = (OrderStatus.pending, OrderStatus.confirmed, OrderStatus.shipping)
# Chỉ tìm theo số điện thoại khi người dùng gõ từ ngần này chữ số trở lên.
MIN_PHONE_DIGITS = 3


async def update_profile(session: AsyncSession, user: User, data: UserUpdate) -> User:
    """Cập nhật hồ sơ của chính người dùng (chỉ các trường được gửi lên)."""
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(user, key, value)
    await session.flush()
    return user


# ---- admin ----

def _order_counts():
    """Subquery đếm đơn theo từng người dùng (tổng và đang xử lý), gộp một lần để tránh N+1."""
    return (
        select(
            Order.user_id.label("user_id"),
            func.count().label("order_count"),
            func.count()
            .filter(Order.status.in_(ACTIVE_ORDER_STATUSES))
            .label("active_order_count"),
        )
        .group_by(Order.user_id)
        .subquery()
    )


def _admin_rows() -> Select:
    """Câu truy vấn gốc cho admin: User + số đơn (LEFT JOIN nên user chưa có đơn vẫn xuất hiện, đếm
    0).
    """
    counts = _order_counts()
    return select(
        User,
        func.coalesce(counts.c.order_count, 0),
        func.coalesce(counts.c.active_order_count, 0),
    ).outerjoin(counts, counts.c.user_id == User.id)


def _to_admin_read(user: User, order_count: int, active_count: int) -> AdminUserRead:
    """Ghép User và số đơn thành AdminUserRead."""
    row = AdminUserRead.model_validate(user)
    row.order_count = order_count
    row.active_order_count = active_count
    return row


def _search_clause(term: str):
    """Điều kiện tìm user: tên (không phân biệt dấu), email, hoặc số điện thoại (từ 3 chữ số)."""
    like = f"%{term}%"
    clauses = [
        func.immutable_unaccent(User.full_name).ilike(func.immutable_unaccent(like)),
        User.email.ilike(like),
    ]
    digits = re.sub(r"\D", "", term)
    if len(digits) >= MIN_PHONE_DIGITS:
        clauses.append(func.regexp_replace(User.phone, r"\D", "", "g").like(f"%{digits}%"))
    return or_(*clauses)


async def list_users(
    session: AsyncSession,
    params: PageParams,
    search: str | None,
    status: UserStatusFilter | None = None,
) -> Page[AdminUserRead]:
    """Danh sách người dùng cho admin: tìm kiếm, lọc theo trạng thái (đang hoạt động / đã khóa),
    phân trang, mới nhất trước.
    """
    conditions = []
    term = (search or "").strip()
    if term:
        conditions.append(_search_clause(term))
    if status is UserStatusFilter.active:
        conditions.append(User.is_locked.is_(False))
    elif status is UserStatusFilter.locked:
        conditions.append(User.is_locked.is_(True))

    total = await session.scalar(select(func.count(User.id)).where(*conditions))
    rows = await session.execute(
        _admin_rows()
        .where(*conditions)
        .order_by(User.id.desc())
        .offset(params.offset)
        .limit(params.size)
    )
    items = [_to_admin_read(u, oc, ac) for u, oc, ac in rows.all()]
    return Page.of(items, total or 0, params)


async def user_counts(session: AsyncSession) -> UserCounts:
    """Đếm số tài khoản: tất cả, đang hoạt động, đã khóa và mới đăng ký trong 7 ngày."""
    since = datetime.now(UTC) - timedelta(days=NEW_USER_DAYS)
    row = (
        await session.execute(
            select(
                func.count(),
                func.count().filter(User.is_locked.is_(False)),
                func.count().filter(User.is_locked.is_(True)),
                func.count().filter(User.created_at >= since),
            ).select_from(User)
        )
    ).one()
    return UserCounts(all=row[0], active=row[1], locked=row[2], new_this_week=row[3])


async def _admin_read(session: AsyncSession, user_id: int) -> AdminUserRead:
    """Đọc lại một user (kèm số đơn) sau khi thay đổi."""
    row = (await session.execute(_admin_rows().where(User.id == user_id))).one()
    return _to_admin_read(*row)


async def set_locked(
    session: AsyncSession, admin: User, user_id: int, locked: bool
) -> AdminUserRead:
    """Khóa / mở khóa tài khoản (admin).

    Không cho khóa chính mình (`CANNOT_LOCK_SELF`) hay tài khoản admin khác (`CANNOT_LOCK_ADMIN`).
    Khi khóa ghi `locked_at`, khi mở khóa xóa `locked_at`.
    """
    user = await session.get(User, user_id)
    if user is None:
        raise NotFound("User not found")
    if locked and user.id == admin.id:
        raise Conflict("You cannot lock yourself", code="CANNOT_LOCK_SELF")
    if locked and user.role == UserRole.admin:
        raise Conflict("Admin accounts cannot be locked", code="CANNOT_LOCK_ADMIN")
    if locked and not user.is_locked:
        user.locked_at = datetime.now(UTC)
    elif not locked:
        user.locked_at = None
    user.is_locked = locked
    await session.flush()
    return await _admin_read(session, user.id)
