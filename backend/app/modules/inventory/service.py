"""Kho sách: module duy nhất được phép đọc / thay đổi `books.quantity`.

Thiết kế: một "phần giữ hàng" (allocation) KHÔNG phải là bảng riêng. Nó được suy ra từ các
dòng mà nơi gọi thêm vào cùng transaction (các order item của đơn đang `pending`).
`allocate` khóa dòng các sách theo thứ tự id tăng dần, tính lại số lượng còn bán được và
ném OutOfStock nếu yêu cầu không đủ. Vì khóa được giữ đến hết transaction của nơi gọi,
hai khách đặt cùng lúc cuốn cuối cùng không thể cùng thành công.

Mọi phương thức chạy trong transaction của nơi gọi và không bao giờ commit.
"""

from collections.abc import Iterable
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import Conflict, NotFound, OutOfStock
from app.modules.catalog.models import Book
from app.modules.orders.models import Order, OrderItem, OrderStatus


@dataclass(frozen=True)
class StockLine:
    """Một dòng yêu cầu giữ hàng: `quantity` cuốn của sách `book_id`."""

    book_id: int
    quantity: int


@dataclass(frozen=True)
class OrderOwner:
    """Chủ của phần giữ hàng: chính là đơn hàng có id này."""

    id: int


Owner = OrderOwner


class Inventory:
    """Dịch vụ tồn kho, gắn với một AsyncSession (transaction của request hiện tại)."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    # ---- đọc ----

    async def available(
        self, book_ids: Iterable[int], owner: Owner | None = None
    ) -> dict[int, int]:
        """Số lượng còn bán được = quantity - số cuốn nằm trong các đơn `pending`.

        Nếu truyền `owner`, đơn đó không bị tính là đang giữ hàng (để kiểm tra lại chính nó).
        Trả về dict {book_id: số còn lại}; không bao giờ âm.
        """
        ids = sorted(set(book_ids))
        if not ids:
            return {}
        return await self._available(ids, owner)

    async def _available(self, ids: list[int], owner: Owner | None) -> dict[int, int]:
        """Cài đặt của `available`: lấy tồn kho rồi trừ tổng số lượng trong đơn pending."""
        qty_rows = await self.session.execute(
            select(Book.id, Book.quantity).where(Book.id.in_(ids))
        )
        result = {book_id: qty for book_id, qty in qty_rows}

        # Tổng số cuốn đang bị các đơn chờ xác nhận giữ lại, theo từng sách.
        pending = (
            select(OrderItem.book_id, func.sum(OrderItem.quantity))
            .join(Order, Order.id == OrderItem.order_id)
            .where(OrderItem.book_id.in_(ids), Order.status == OrderStatus.pending)
            .group_by(OrderItem.book_id)
        )
        if owner is not None:
            pending = pending.where(Order.id != owner.id)
        for book_id, qty in await self.session.execute(pending):
            result[book_id] -= int(qty)

        return {book_id: max(0, qty) for book_id, qty in result.items()}

    async def shortages_for(self, order_ids: Iterable[int]) -> dict[int, set[int]]:
        """Với mỗi đơn, trả về các book_id có `quantity < item.quantity` (chỉ đọc, không khóa).

        Cùng phép kiểm tra với `commit`, nên dự đoán được lỗi OUT_OF_STOCK khi xác nhận đơn.
        Đơn không thiếu hàng sẽ không xuất hiện trong kết quả.
        """
        ids = sorted(set(order_ids))
        if not ids:
            return {}
        rows = await self.session.execute(
            select(OrderItem.order_id, OrderItem.book_id)
            .join(Book, Book.id == OrderItem.book_id)
            .where(OrderItem.order_id.in_(ids), Book.quantity < OrderItem.quantity)
        )
        result: dict[int, set[int]] = {}
        for order_id, book_id in rows:
            result.setdefault(order_id, set()).add(book_id)
        return result

    # ---- ghi ----

    async def _lock_books(self, ids: Iterable[int]) -> dict[int, Book]:
        """Khóa dòng (SELECT ... FOR UPDATE) các sách và trả về {id: Book}."""
        ordered = sorted(set(ids))  # luôn khóa theo id tăng dần để tránh deadlock
        rows = await self.session.scalars(
            select(Book)
            .where(Book.id.in_(ordered))
            .order_by(Book.id)
            .with_for_update(of=Book)
            .execution_options(populate_existing=True)
        )
        return {b.id: b for b in rows}

# Giữ hàng cho một đơn
    async def allocate(self, lines: list[StockLine], owner: Owner) -> None:
        # Gộp số lượng theo sách
        requested: dict[int, int] = {}
        for line in lines:
            requested[line.book_id] = requested.get(line.book_id, 0) + line.quantity
        books = await self._lock_books(requested)
        # Kiểm tra số lượng sách còn bán được
        available = await self._available(sorted(requested), owner)
        for book_id in sorted(requested):
            # Kiểm tra sách còn tồn tại
            if book_id not in books:
                # Ném lỗi nếu sách không tồn tại
                raise NotFound(f"Book {book_id} not found")
            # Ném lỗi nếu số lượng sách còn bán được không đủ
            if requested[book_id] > available.get(book_id, 0):
                # Ném lỗi nếu số lượng sách còn bán được không đủ
                raise OutOfStock(book_id, requested[book_id], available.get(book_id, 0))

    async def commit(self, owner: Owner) -> None:
        """Biến phần giữ hàng của đơn thành trừ kho thật. Gọi khi đơn còn ở trạng thái `pending`.

        Ném OutOfStock nếu tồn kho hiện tại không đủ cho một dòng của đơn.
        """
        items = await self._order_items(owner.id)
        books = await self._lock_books(i.book_id for i in items)
        for item in items:
            book = books[item.book_id]
            if book.quantity < item.quantity:
                raise OutOfStock(book.id, item.quantity, book.quantity)
            book.quantity -= item.quantity

    async def release(self, owner: Owner) -> None:
        """Giải phóng phần giữ hàng, hoặc hoàn lại tồn kho nếu đơn đã bị trừ kho.

        Phải gọi TRƯỚC khi đổi trạng thái đơn: đơn `pending` bị hủy chỉ đơn giản là không còn
        được tính là giữ hàng, còn đơn `confirmed`/`shipping` đã trừ kho ở `commit` nên phải cộng
        lại.
        """
        order = await self.session.get(Order, owner.id)
        if order is None or order.status not in (OrderStatus.confirmed, OrderStatus.shipping):
            return
        items = await self._order_items(owner.id)
        books = await self._lock_books(i.book_id for i in items)
        for item in items:
            books[item.book_id].quantity += item.quantity

    async def set_quantity(self, book_id: int, quantity: int) -> None:
        """Quản trị viên chỉnh số lượng tồn kho của một cuốn sách.

        Ném ValueError nếu quantity < 0, NotFound nếu không có sách, và Conflict
        (`QUANTITY_BELOW_PENDING`, details.pending) nếu số mới nhỏ hơn số cuốn các đơn pending đang
        giữ.
        """
        if quantity < 0:
            raise ValueError("quantity must be >= 0")
        books = await self._lock_books([book_id])
        if book_id not in books:
            raise NotFound("Book not found")
        # Số cuốn đang bị các đơn pending giữ: tồn kho mới không được thấp hơn con số này.
        held = int(
            await self.session.scalar(
                select(func.coalesce(func.sum(OrderItem.quantity), 0))
                .join(Order, Order.id == OrderItem.order_id)
                .where(OrderItem.book_id == book_id, Order.status == OrderStatus.pending)
            )
            or 0
        )
        if quantity < held:
            raise Conflict(
                "Quantity below copies held by pending orders",
                code="QUANTITY_BELOW_PENDING",
                details={"pending": held},
            )
        books[book_id].quantity = quantity

    async def _order_items(self, order_id: int) -> list[OrderItem]:
        """Các dòng của đơn, sắp theo book_id (cùng thứ tự với khóa dòng)."""
        rows = await self.session.scalars(
            select(OrderItem).where(OrderItem.order_id == order_id).order_by(OrderItem.book_id)
        )
        return list(rows)
