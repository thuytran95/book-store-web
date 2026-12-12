"""Model đơn hàng: `orders`, `order_items`, `order_status_history`."""

import enum
from datetime import datetime

from sqlalchemy import BigInteger, DateTime, Enum, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base, TimestampMixin
from app.modules.catalog.models import Book


class OrderStatus(str, enum.Enum):
    """Trạng thái đơn: chờ xác nhận -> đã xác nhận -> đang giao -> hoàn tất; hoặc đã hủy."""

    pending = "pending"
    confirmed = "confirmed"
    shipping = "shipping"
    completed = "completed"
    cancelled = "cancelled"


class PaymentMethod(str, enum.Enum):
    """Phương thức thanh toán: tiền mặt khi nhận (`cod`) hoặc chuyển khoản (`bank_transfer`)."""

    cod = "cod"
    bank_transfer = "bank_transfer"


class Order(Base, TimestampMixin):
    """Một đơn hàng của người mua. Tiền là số nguyên VND; thông tin giao hàng được sao chép lúc đặt.
    """

    __tablename__ = "orders"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Mã đơn dễ đọc, duy nhất (vd BS261104-7K3QX2), sinh bởi orders.service.generate_code.
    code: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    status: Mapped[OrderStatus] = mapped_column(
        Enum(OrderStatus, name="order_status"), default=OrderStatus.pending, index=True,
        nullable=False,
    )
    payment_method: Mapped[PaymentMethod] = mapped_column(
        Enum(PaymentMethod, name="payment_method"), nullable=False
    )
    # Thông tin giao hàng, sao chép tại thời điểm đặt (không đổi khi hồ sơ thay đổi)
    ship_recipient: Mapped[str] = mapped_column(String(120), nullable=False)
    ship_phone: Mapped[str] = mapped_column(String(20), nullable=False)
    ship_address: Mapped[str] = mapped_column(Text, nullable=False)
    # subtotal = tổng tiền hàng; total = subtotal + shipping_fee.
    subtotal: Mapped[int] = mapped_column(BigInteger, nullable=False)
    shipping_fee: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    total: Mapped[int] = mapped_column(BigInteger, nullable=False)
    note: Mapped[str | None] = mapped_column(Text)
    cancelled_reason: Mapped[str | None] = mapped_column(Text)

    items: Mapped[list["OrderItem"]] = relationship(
        back_populates="order", cascade="all, delete-orphan"
    )
    history: Mapped[list["OrderStatusHistory"]] = relationship(
        back_populates="order", order_by="OrderStatusHistory.at", cascade="all, delete-orphan"
    )


class OrderItem(Base):
    """Một dòng của đơn: sách, số lượng và đơn giá tại thời điểm đặt."""

    __tablename__ = "order_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(
        ForeignKey("orders.id", ondelete="CASCADE"), index=True, nullable=False
    )
    book_id: Mapped[int] = mapped_column(ForeignKey("books.id"), index=True, nullable=False)
    # đơn giá lúc đặt hàng (giá sách sau này đổi không ảnh hưởng)
    price: Mapped[int] = mapped_column(BigInteger, nullable=False)
    quantity: Mapped[int] = mapped_column(nullable=False)

    order: Mapped[Order] = relationship(back_populates="items")
    book: Mapped["Book"] = relationship(lazy="joined", innerjoin=True)

    @property
    def title(self) -> str:
        """Tên sách (đọc từ bảng books)."""
        return self.book.title

    @property
    def author(self) -> str:
        """Tên tác giả, chuỗi rỗng nếu sách chưa có tác giả."""
        return self.book.author.name if self.book.author else ""

    @property
    def condition_pct(self) -> int:
        """Độ mới (%) của sách."""
        return self.book.condition_pct


class OrderStatusHistory(Base):
    """Lịch sử đổi trạng thái: từ đâu, sang đâu, ai làm, lúc nào (from_status NULL = lúc tạo đơn).
    """

    __tablename__ = "order_status_history"

    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(
        ForeignKey("orders.id", ondelete="CASCADE"), index=True, nullable=False
    )
    from_status: Mapped[OrderStatus | None] = mapped_column(Enum(OrderStatus, name="order_status"))
    to_status: Mapped[OrderStatus] = mapped_column(
        Enum(OrderStatus, name="order_status"), nullable=False
    )
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    order: Mapped[Order] = relationship(back_populates="history")
