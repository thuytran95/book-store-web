"""Nghiệp vụ đơn hàng: đặt hàng từ giỏ, đổi trạng thái, xem/tìm đơn, đếm theo trạng thái.

Mọi hàm nhận `session` đầu tiên và không commit (`get_session` commit một lần mỗi request).
Tồn kho chỉ được đụng tới thông qua lớp `Inventory`; trạng thái chỉ đổi qua `transition`.
"""

import re
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.errors import (
    BookUnavailable,
    CartEmpty,
    Forbidden,
    InvalidTransition,
    NotFound,
)
from app.core.pagination import Page, PageParams
from app.modules.cart import service as cart_service
from app.modules.cart.models import CartItem
from app.modules.catalog.models import Book
from app.modules.inventory import Inventory, OrderOwner, StockLine
from app.modules.orders import state_machine
from app.modules.orders.models import (
    Order,
    OrderItem,
    OrderStatus,
    OrderStatusHistory,
)
from app.modules.orders.schemas import (
    AdminOrderSummary,
    OrderDetail,
    OrderFilter,
    OrderSort,
    OrderStatusCounts,
    PlaceOrderIn,
)
from app.modules.users.models import User, UserRole

# Bảng chữ cái tạo mã đơn: bỏ I, O, 0, 1 để tránh nhầm khi đọc.
_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
# Đơn `pending` cũ hơn ngưỡng này (giờ) bị coi là "quá hạn" (huy hiệu "Chờ hơn 1 ngày").
STALE_PENDING_HOURS = 24


def generate_code() -> str:
    """Sinh mã đơn dễ đọc, gần như không trùng, dạng BS<yymmdd>-<6 ký tự> (vd BS261104-7K3QX2).

    Cột `orders.code` có ràng buộc unique làm lưới an toàn cuối cùng.
    """
    suffix = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(6))
    return f"BS{datetime.now(UTC):%y%m%d}-{suffix}"

# Tạo đơn hàng từ giỏ của người dùng
async def place_order(session: AsyncSession, user: User, data: PlaceOrderIn) -> OrderDetail:
    # Lấy giỏ của người dùng
    cart = await cart_service.get_or_create_cart(session, user)
    cart_items = list(await session.scalars(select(CartItem).where(CartItem.cart_id == cart.id)))

    # Lấy sách cần đặt
    wanted: dict[int, int] = {i.book_id: i.quantity for i in cart_items}
    if not wanted:
        raise CartEmpty("Cart is empty")

    # Lấy sách cần đặt
    books = {
        b.id: b for b in await session.scalars(select(Book).where(Book.id.in_(list(wanted))))
    }
    # Kiểm tra sách còn hiển thị
    for book_id in wanted:
        book = books.get(book_id)
        if book is None or not book.is_visible:
            raise BookUnavailable(f"Book {book_id} is not available", details={"book_id": book_id})

    # Tạo đơn hàng
    order = Order(
        code=generate_code(),
        user_id=user.id,
        status=OrderStatus.pending,
        payment_method=data.payment_method,
        ship_recipient=data.ship_recipient,
        ship_phone=data.ship_phone,
        ship_address=data.ship_address,
        subtotal=0,
        shipping_fee=0,
        total=0,
        note=data.note,
    )
    # Thêm đơn hàng vào session
    session.add(order)  
    await session.flush()

    # Giữ hàng cho đơn hàng
    inventory = Inventory(session)
    await inventory.allocate(
        [StockLine(book_id, qty) for book_id, qty in wanted.items()],
        OrderOwner(order.id),
    )

    # Tính tổng tiền
    subtotal = 0
    for book_id in sorted(wanted):
        book, qty = books[book_id], wanted[book_id]
        session.add(OrderItem(
            order_id=order.id, book_id=book_id, price=book.price, quantity=qty,
        ))
        subtotal += book.price * qty
    order.subtotal = subtotal
    order.total = subtotal + order.shipping_fee
    # Thêm lịch sử trạng thái
    session.add(OrderStatusHistory(
        order_id=order.id, from_status=None, to_status=OrderStatus.pending, actor_id=user.id
    ))
    # Xóa giỏ
    await cart_service.clear(session, user)
    await session.flush()
    # Lấy đơn hàng
    return await get_order(session, order.id, user)

# Đổi trạng thái đơn hàng
async def transition(
    session: AsyncSession, order_id: int, to: OrderStatus, actor: User,
    reason: str | None = None,
) -> OrderDetail:
    # Lấy đơn hàng
    order = await session.scalar(
        select(Order).where(Order.id == order_id).with_for_update()
        .execution_options(populate_existing=True)
    )
    # Kiểm tra đơn hàng còn tồn tại và người dùng có quyền đổi trạng thái
    if order is None or (actor.role != UserRole.admin and order.user_id != actor.id):
        # Ném lỗi nếu đơn hàng không tồn tại
        raise NotFound("Order not found")
    # Lấy trạng thái hiện tại
    src = order.status
    # Kiểm tra trạng thái chuyển đổi có hợp lệ không
    if not state_machine.is_legal(src, to):
        # Ném lỗi nếu trạng thái chuyển đổi không hợp lệ
        raise InvalidTransition(
            f"Cannot move order from {src.value} to {to.value}",
            details={"from": src.value, "to": to.value},
        )
    # Kiểm tra người dùng có quyền đổi trạng thái không
    if not state_machine.may_transition(actor.role, src, to):
        # Ném lỗi nếu người dùng không có quyền đổi trạng thái
        raise Forbidden("You may not perform this transition")
    # Khởi tạo tồn kho
    inventory = Inventory(session)
    # Khởi tạo chủ đơn
    owner = OrderOwner(order.id)
    # Nếu đổi trạng thái thành confirmed thì commit tồn kho
    if to == OrderStatus.confirmed:
        # Commit tồn kho
        await inventory.commit(owner)
    # Nếu đổi trạng thái thành cancelled thì release tồn kho
    elif to == OrderStatus.cancelled:
        # Release tồn kho
        await inventory.release(owner)
        order.cancelled_reason = reason
    # Thêm lịch sử trạng thái
    session.add(OrderStatusHistory(
        order_id=order.id, from_status=src, to_status=to, actor_id=actor.id
    ))
    await session.flush()
    # Lấy đơn hàng
    return await get_order(session, order.id, actor)


def _detail(order: Order, viewer: User) -> OrderDetail:
    """Chuyển Order thành OrderDetail và gắn các bước chuyển mà `viewer` được phép làm."""
    detail = OrderDetail.model_validate(order)
    detail.allowed_transitions = state_machine.allowed_targets(viewer.role, order.status)
    return detail


async def get_order(session: AsyncSession, order_id: int, viewer: User) -> OrderDetail:
    """Chi tiết một đơn. Người mua chỉ xem được đơn của mình (đơn người khác -> NotFound).

    Với admin: kèm email người mua và, nếu đơn còn `pending`, đánh dấu `short` cho các dòng thiếu
    hàng.
    """
    order = await session.scalar(
        select(Order).where(Order.id == order_id)
        .options(selectinload(Order.items), selectinload(Order.history))
        .execution_options(populate_existing=True)
    )
    if order is None or (viewer.role != UserRole.admin and order.user_id != viewer.id):
        raise NotFound("Order not found")
    detail = _detail(order, viewer)
    if viewer.role == UserRole.admin:
        detail.user_email = await session.scalar(select(User.email).where(User.id == order.user_id))
        if order.status == OrderStatus.pending:
            short = (await Inventory(session).shortages_for([order.id])).get(order.id, set())
            for item in detail.items:
                item.short = item.book_id in short
    return detail


# Cách sắp xếp danh sách đơn của admin.
_SORTS = {
    OrderSort.newest: (Order.created_at.desc(), Order.id.desc()),
    OrderSort.oldest: (Order.created_at.asc(), Order.id.asc()),
    OrderSort.total_desc: (Order.total.desc(), Order.id.desc()),
}


def _search_clause(term: str):
    """Điều kiện tìm đơn: theo mã, tên người nhận (không phân biệt dấu) hoặc số điện thoại (từ 3 chữ
    số).
    """
    unaccent = func.immutable_unaccent
    clauses = [
        Order.code.icontains(term, autoescape=True),
        unaccent(Order.ship_recipient).ilike(unaccent(f"%{_escape_like(term)}%"), escape="/"),
    ]
    digits = re.sub(r"\D", "", term)
    if len(digits) >= 3:
        clauses.append(
            func.regexp_replace(Order.ship_phone, r"\D", "", "g").contains(digits)
        )
    return or_(*clauses)


def _escape_like(term: str) -> str:
    """Thoát các ký tự đặc biệt của LIKE (`/`, `%`, `_`) với ký tự thoát là `/`."""
    return term.replace("/", "//").replace("%", "/%").replace("_", "/_")


async def list_orders(
    session: AsyncSession, flt: OrderFilter, params: PageParams
) -> Page[AdminOrderSummary]:
    """Danh sách đơn cho admin: lọc theo trạng thái / người mua / từ khóa, sắp xếp, phân trang.

    Mỗi dòng có `copies` (tổng số cuốn) và `has_shortage` (đơn pending đang thiếu hàng).
    """
    stmt = select(Order)
    if flt.status:
        stmt = stmt.where(Order.status == flt.status)
    if flt.user_id:
        stmt = stmt.where(Order.user_id == flt.user_id)
    if term := flt.search:
        stmt = stmt.where(_search_clause(term))
    total = await session.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = list(await session.scalars(
        stmt.options(selectinload(Order.items))
        .order_by(*_SORTS[flt.sort]).offset(params.offset).limit(params.size)
    ))
    pending_ids = [o.id for o in rows if o.status == OrderStatus.pending]
    shortages = await Inventory(session).shortages_for(pending_ids)
    items = [
        AdminOrderSummary(
            id=o.id, code=o.code, status=o.status, payment_method=o.payment_method,
            total=o.total, created_at=o.created_at,
            ship_recipient=o.ship_recipient, ship_phone=o.ship_phone,
            copies=sum(i.quantity for i in o.items),
            has_shortage=o.id in shortages,
        )
        for o in rows
    ]
    return Page.of(items, total or 0, params)


async def status_counts(session: AsyncSession) -> OrderStatusCounts:
    """Đếm đơn theo từng trạng thái (toàn hệ thống, không phụ thuộc bộ lọc) + số đơn pending quá
    hạn.
    """
    counts = OrderStatusCounts()
    for status, n in await session.execute(
        select(Order.status, func.count()).group_by(Order.status)
    ):
        setattr(counts, status.value, int(n))
        counts.all += int(n)
    cutoff = func.now() - timedelta(hours=STALE_PENDING_HOURS)
    counts.stale_pending = int(
        await session.scalar(
            select(func.count()).select_from(Order)
            .where(Order.status == OrderStatus.pending, Order.created_at < cutoff)
        )
        or 0
    )
    return counts
