"""Tìm kiếm sách: so khớp từng từ không dấu (tiếng Việt) + chịu sai chính tả bằng pg_trgm.

Nơi gọi chỉ cần biết `BookQuery -> (danh sách sách, tổng số)`.
"""

import re

from sqlalchemy import Integer, Select, and_, cast, func, literal, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.modules.catalog.models import Author, Book, Category
from app.modules.catalog.schemas import BookQuery, BookSort, StockStatus

# Ngưỡng độ giống (pg_trgm similarity) để coi là "gần đúng" khi gõ sai chính tả.
TRIGRAM_THRESHOLD = 0.3
# Mã kho do admin nhập: "MS-00012", "ms12" hoặc "12" -> id sách 12.
STOCK_CODE_RE = re.compile(r"^\s*(?:ms-?)?0*(\d{1,9})\s*$", re.IGNORECASE)


def _unaccent(col):
    """Bỏ dấu tiếng Việt bằng hàm SQL `immutable_unaccent` (tạo ở migration 0004)."""
    return func.immutable_unaccent(col)


def _tokens(text: str) -> list[str]:
    """Tách chuỗi tìm kiếm thành các từ."""
    return re.findall(r"[^\W_]+", text.lower())  # chỉ giữ chữ/số, tránh ký tự đại diện của LIKE


# Thêm điều kiện tìm theo chữ vào câu truy vấn
def apply_text(stmt: Select, text: str):
    # Thêm điều kiện tìm theo chữ vào câu truy vấn
    stmt = stmt.outerjoin(Author, Author.id == Book.author_id)
    # Tạo biểu thức xếp hạng
    plain = _unaccent(literal(text.lower().strip()))
    # Tạo biểu thức xếp hạng cho tiêu đề
    title = _unaccent(func.lower(Book.title))
    # Tạo biểu thức xếp hạng cho tên tác giả
    author = _unaccent(func.lower(func.coalesce(Author.name, "")))
    fuzzy = func.greatest(func.similarity(title, plain), func.similarity(author, plain))
    # Tạo điều kiện xếp hạng
    conditions = [fuzzy > TRIGRAM_THRESHOLD]
    # Tạo biểu thức xếp hạng
    rank = fuzzy
    # Tách chuỗi tìm kiếm thành các từ
    tokens = _tokens(text)
    # Nếu có từ khóa thì thêm điều kiện tìm theo từ khóa
    if tokens:
        haystack = func.concat(title, " ", author)
        # Tạo điều kiện tìm theo từ khóa
        all_words = and_(*(
            haystack.like(func.concat("%", _unaccent(literal(t)), "%")) for t in tokens
        ))
        # Thêm điều kiện tìm theo từ khóa vào điều kiện xếp hạng
        conditions.append(all_words)
        # Tạo biểu thức xếp hạng cho từ khóa
        rank = fuzzy + cast(all_words, Integer)
    # Trả về câu truy vấn và biểu thức xếp hạng
    return stmt.where(or_(*conditions)), rank


def build_filters(q: BookQuery, *, public: bool = True) -> list:
    """Dựng danh sách điều kiện WHERE từ BookQuery.

    public=True (khách): chỉ lấy sách đang hiển thị.
    public=False (admin): thêm lọc hiển thị và lọc theo tình trạng kho (stock).
    """
    filters = []
    if public:
        filters.append(Book.is_visible.is_(True))
    else:
        if q.visible is not None:
            filters.append(Book.is_visible.is_(q.visible))
        if q.stock == StockStatus.in_stock:
            filters += [Book.is_visible.is_(True), Book.quantity > 0]
        elif q.stock == StockStatus.out_of_stock:
            filters += [Book.is_visible.is_(True), Book.quantity == 0]
        elif q.stock == StockStatus.hidden:
            filters.append(Book.is_visible.is_(False))
    if q.category_slug:
        filters.append(Book.category_id.in_(
            select(Category.id).where(Category.slug == q.category_slug)
        ))
    if q.author_id is not None:
        filters.append(Book.author_id == q.author_id)
    if q.price_min is not None:
        filters.append(Book.price >= q.price_min)
    if q.price_max is not None:
        filters.append(Book.price <= q.price_max)
    if q.condition_min is not None:
        filters.append(Book.condition_pct >= q.condition_min)
    if q.condition_max is not None:
        filters.append(Book.condition_pct <= q.condition_max)
    if q.in_stock_only:
        filters.append(Book.quantity > 0)
    return filters


async def search_books(
    session: AsyncSession, q: BookQuery, *, public: bool = True
) -> tuple[list[Book], int]:
    """Tìm sách theo bộ lọc + chữ + sắp xếp + phân trang; trả về (sách trong trang, tổng số khớp).
    """
    stmt = select(Book).where(and_(*build_filters(q, public=public)))
    rank = None
    if q.text and q.text.strip():
        code = None if public else STOCK_CODE_RE.match(q.text)
        if code:
            # Admin: "MS-00012" / "12" tìm được sách #12 (mã kho), cộng thêm các kết quả khớp chữ.
            text_stmt, rank = apply_text(select(Book.id), q.text)
            stmt = stmt.where(or_(Book.id == int(code.group(1)), Book.id.in_(text_stmt)))
        else:
            stmt, rank = apply_text(stmt, q.text)

    total = await session.scalar(select(func.count()).select_from(stmt.subquery()))

    if q.sort == BookSort.price_asc:
        order = [Book.price.asc(), Book.id.asc()]
    elif q.sort == BookSort.price_desc:
        order = [Book.price.desc(), Book.id.desc()]
    elif q.sort == BookSort.title_asc:
        order = [_unaccent(Book.title).asc(), Book.id.asc()]
    elif q.sort == BookSort.condition_desc:
        order = [Book.condition_pct.desc(), Book.id.desc()]
    elif q.sort == BookSort.relevance and rank is not None:
        order = [rank.desc(), Book.id.desc()]
    else:
        order = [Book.created_at.desc(), Book.id.desc()]

    rows = await session.scalars(
        stmt.options(selectinload(Book.images))
        .order_by(*order)
        .offset((q.page - 1) * q.size)
        .limit(q.size)
    )
    return list(rows), total or 0
