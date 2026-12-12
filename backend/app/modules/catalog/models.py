"""Model danh mục: `categories`, `authors`, `books`, `book_images`."""

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    Text,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base, TimestampMixin


class Category(Base, TimestampMixin):
    """Thể loại sách; `slug` dùng cho URL và bộ lọc."""

    __tablename__ = "categories"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    slug: Mapped[str] = mapped_column(String(140), unique=True, nullable=False)


class Author(Base, TimestampMixin):
    """Tác giả. Tên là duy nhất theo `lower(immutable_unaccent(name))`; chỉ mục trigram phục vụ tìm
    kiếm.
    """

    __tablename__ = "authors"
    __table_args__ = (
        Index(
            "uq_authors_name_norm",
            text("lower(immutable_unaccent(name))"),
            unique=True,
        ),
        Index(
            "ix_authors_name_trgm",
            text("immutable_unaccent(name) gin_trgm_ops"),
            postgresql_using="gin",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    bio: Mapped[str | None] = mapped_column(Text)


class Book(Base, TimestampMixin):
    """Một đầu sách cũ. Mỗi sách có tối đa một tác giả và thuộc đúng một thể loại.

    `quantity` chỉ được đọc/sửa qua `modules/inventory`. Ràng buộc CSDL: giá >= 0, số lượng >= 0,
    độ mới `condition_pct` từ 10 đến 100.
    """

    __tablename__ = "books"
    __table_args__ = (
        CheckConstraint("price >= 0", name="ck_books_price"),
        CheckConstraint("quantity >= 0", name="ck_books_quantity"),
        CheckConstraint("condition_pct BETWEEN 10 AND 100", name="ck_books_condition"),
        Index(
            "ix_books_title_trgm",
            text("immutable_unaccent(title) gin_trgm_ops"),
            postgresql_using="gin",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    category_id: Mapped[int] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    slug: Mapped[str] = mapped_column(String(280), unique=True, nullable=False)
    author_id: Mapped[int | None] = mapped_column(
        ForeignKey("authors.id", ondelete="RESTRICT"), index=True
    )
    publisher: Mapped[str | None] = mapped_column(String(255))
    published_year: Mapped[int | None] = mapped_column(SmallInteger)
    # Giá bán, số nguyên VND.
    price: Mapped[int] = mapped_column(BigInteger, nullable=False)
    # Độ mới của sách cũ, tính theo phần trăm (10-100).
    condition_pct: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    # Số cuốn đang có trong kho (chưa trừ phần các đơn pending đang giữ).
    quantity: Mapped[int] = mapped_column(default=1, nullable=False)
    # False = sách bị ẩn khỏi cửa hàng.
    is_visible: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )

    category: Mapped[Category] = relationship(lazy="joined")
    images: Mapped[list["BookImage"]] = relationship(
        back_populates="book", order_by="BookImage.position", cascade="all, delete-orphan"
    )
    author: Mapped[Author | None] = relationship(lazy="joined")


class BookImage(Base):
    """Ảnh của sách; `position` quyết định thứ tự, ảnh đầu tiên là ảnh bìa."""

    __tablename__ = "book_images"

    id: Mapped[int] = mapped_column(primary_key=True)
    book_id: Mapped[int] = mapped_column(
        ForeignKey("books.id", ondelete="CASCADE"), index=True, nullable=False
    )
    url: Mapped[str] = mapped_column(String(500), nullable=False)
    position: Mapped[int] = mapped_column(SmallInteger, default=0, nullable=False)

    book: Mapped[Book] = relationship(back_populates="images")
