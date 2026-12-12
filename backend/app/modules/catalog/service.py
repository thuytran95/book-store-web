"""Nghiệp vụ danh mục: sách (khách + admin), tác giả, thể loại.

Tồn kho / số còn bán được luôn lấy qua `Inventory`; tìm kiếm nằm ở `catalog/search.py`.
Các hàm không commit; lỗi nghiệp vụ ném qua `DomainError` và các lớp con.
"""

import re
import unicodedata

from sqlalchemy import exists, func, literal, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.errors import Conflict, DomainError, NotFound
from app.core.pagination import Page, PageParams
from app.modules.catalog import search
from app.modules.catalog.models import Author, Book, Category
from app.modules.catalog.schemas import (
    AuthorCreate,
    AuthorRead,
    AuthorUpdate,
    BookAdminRead,
    BookBulkAction,
    BookBulkResult,
    BookCard,
    BookCreate,
    BookDeleteResult,
    BookDetail,
    BookQuery,
    BookUpdate,
    CategoryCreate,
    CategoryRead,
    CategoryUpdate,
)
from app.modules.inventory import Inventory
from app.modules.orders.models import OrderItem


def slugify(text: str) -> str:
    """Chuyển tiêu đề thành slug URL: bỏ dấu tiếng Việt (đ -> d), chữ thường, nối bằng "-"."""
    text = text.replace("đ", "d").replace("Đ", "D")
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "item"


async def _unique_slug(session: AsyncSession, model, base: str, exclude_id: int | None = None):
    """Trả về slug chưa dùng của `model`: thêm hậu tố -2, -3... nếu trùng. `exclude_id` bỏ qua chính
    bản ghi đang sửa.
    """
    slug, n = base, 1
    while True:
        stmt = select(model.id).where(model.slug == slug)
        if exclude_id is not None:
            stmt = stmt.where(model.id != exclude_id)
        if await session.scalar(stmt) is None:
            return slug
        n += 1
        slug = f"{base}-{n}"


# ---- chuyển model sang schema ----

def _card_fields(book: Book, available: int) -> dict:
    """Các trường dùng chung cho thẻ sách (danh sách): giá, tình trạng, ảnh bìa, số còn bán được...
    """
    return {
        "id": book.id,
        "slug": book.slug,
        "title": book.title,
        "author_id": book.author_id,
        "author": book.author.name if book.author else None,
        "price": book.price,
        "condition_pct": book.condition_pct,
        "cover_url": book.images[0].url if book.images else None,
        "available": available,
        "category": CategoryRead.model_validate(book.category),
    }


def to_card(book: Book, available: int) -> BookCard:
    """Sách -> BookCard (hiển thị ở danh sách công khai)."""
    return BookCard(**_card_fields(book, available))


def _detail_fields(book: Book, available: int) -> dict:
    """Các trường của trang chi tiết = trường của thẻ + nhà xuất bản, năm, mô tả, ảnh..."""
    return {
        **_card_fields(book, available),
        "publisher": book.publisher,
        "published_year": book.published_year,
        "description": book.description,
        "images": book.images,
        "is_visible": book.is_visible,
        "created_at": book.created_at,
    }


def to_detail(book: Book, available: int) -> BookDetail:
    """Sách -> BookDetail (trang chi tiết công khai)."""
    return BookDetail.model_validate(_detail_fields(book, available))


def to_admin(book: Book, available: int) -> BookAdminRead:
    """Sách -> BookAdminRead: như chi tiết, kèm `quantity` (tồn kho thật) cho quản trị."""
    return BookAdminRead.model_validate(
        {**_detail_fields(book, available), "quantity": book.quantity}
    )


async def _with_images(session: AsyncSession, book_id: int) -> Book:
    """Nạp sách kèm ảnh (bỏ qua cache của session); ném NotFound nếu không có."""
    book = await session.scalar(
        select(Book).where(Book.id == book_id).options(selectinload(Book.images))
        .execution_options(populate_existing=True)
    )
    if book is None:
        raise NotFound("Book not found")
    return book


async def _available_one(session: AsyncSession, book_id: int) -> int:
    """Số còn bán được của một cuốn sách (qua Inventory)."""
    return (await Inventory(session).available([book_id])).get(book_id, 0)


# ---- công khai (khách) ----

async def list_categories(session: AsyncSession) -> list[CategoryRead]:
    """Danh sách thể loại kèm số sách, sắp theo tên."""
    rows = await session.execute(
        select(Category, func.count(Book.id))
        .outerjoin(Book, Book.category_id == Category.id)
        .group_by(Category.id)
        .order_by(Category.name)
    )
    return [
        CategoryRead(id=c.id, name=c.name, slug=c.slug, book_count=n or 0) for c, n in rows
    ]


async def search_books(session: AsyncSession, q: BookQuery) -> Page[BookCard]:
    """Tìm sách công khai (chỉ sách đang hiển thị) có phân trang; mỗi thẻ kèm số còn bán được."""
    books, total = await search.search_books(session, q, public=True)
    avail = await Inventory(session).available(b.id for b in books)
    items = [to_card(b, avail.get(b.id, 0)) for b in books]
    return Page.of(items, total, PageParams(page=q.page, size=q.size))


async def get_book(session: AsyncSession, slug: str) -> BookDetail:
    """Chi tiết sách theo slug. Sách bị ẩn coi như không tồn tại (NotFound)."""
    book = await session.scalar(
        select(Book).where(Book.slug == slug, Book.is_visible.is_(True))
        .options(selectinload(Book.images))
    )
    if book is None:
        raise NotFound("Book not found")
    return to_detail(book, await _available_one(session, book.id))


# ---- admin: sách ----

async def admin_list_books(session: AsyncSession, q: BookQuery) -> Page[BookAdminRead]:
    """Danh sách sách cho admin (gồm cả sách ẩn, lọc theo tình trạng kho), có phân trang."""
    books, total = await search.search_books(session, q, public=False)
    avail = await Inventory(session).available(b.id for b in books)
    return Page.of([to_admin(b, avail.get(b.id, 0)) for b in books], total,
                   PageParams(page=q.page, size=q.size))


async def admin_get_book(session: AsyncSession, book_id: int) -> BookAdminRead:
    """Chi tiết một sách cho admin; ném NotFound nếu không có."""
    book = await _with_images(session, book_id)
    return to_admin(book, await _available_one(session, book_id))


async def _require_category(session: AsyncSession, category_id: int) -> None:
    """Đảm bảo thể loại tồn tại, nếu không ném NotFound."""
    if await session.get(Category, category_id) is None:
        raise NotFound("Category not found")


async def _require_author(session: AsyncSession, author_id: int | None) -> None:
    """Nếu có `author_id` thì tác giả phải tồn tại, nếu không ném lỗi AUTHOR_NOT_FOUND. None = không
    có tác giả.
    """
    if author_id is not None and await session.get(Author, author_id) is None:
        raise DomainError(
            "Unknown author id", code="AUTHOR_NOT_FOUND", details={"ids": [author_id]}
        )


async def create_book(session: AsyncSession, data: BookCreate) -> BookAdminRead:
    """Tạo sách mới: kiểm tra thể loại/tác giả, sinh slug duy nhất từ tiêu đề."""
    await _require_category(session, data.category_id)
    await _require_author(session, data.author_id)
    slug = await _unique_slug(session, Book, slugify(data.title))
    book = Book(**data.model_dump(), slug=slug)
    session.add(book)
    await session.flush()
    return await admin_get_book(session, book.id)


async def update_book(session: AsyncSession, book_id: int, data: BookUpdate) -> BookAdminRead:
    """Cập nhật một phần thông tin sách (chỉ các trường được gửi lên).

    Đổi tiêu đề thì sinh lại slug. Số lượng không sửa trực tiếp mà đi qua `Inventory.set_quantity`
    để không thấp hơn số cuốn các đơn pending đang giữ.
    """
    book = await _with_images(session, book_id)
    changes = data.model_dump(exclude_unset=True)
    quantity = changes.pop("quantity", None)
    if "category_id" in changes and changes["category_id"] is not None:
        await _require_category(session, changes["category_id"])
    if "author_id" in changes:
        await _require_author(session, changes["author_id"])  # None = gỡ tác giả khỏi sách
    for key, value in changes.items():
        if value is None and key in ("title", "category_id", "price", "condition_pct",
                                     "is_visible"):
            continue  # các cột không cho phép NULL: bỏ qua giá trị None
        setattr(book, key, value)
    if changes.get("title"):
        book.slug = await _unique_slug(session, Book, slugify(book.title), exclude_id=book.id)
    await session.flush()
    if quantity is not None:
        await Inventory(session).set_quantity(book_id, quantity)
    return await admin_get_book(session, book_id)


async def delete_book(session: AsyncSession, book_id: int) -> BookDeleteResult:
    """Xóa sách. Sách đã từng nằm trong đơn hàng thì không xóa được (giữ lịch sử đơn) nên chỉ bị ẩn.

    Trả về BookDeleteResult(deleted, hidden) cho biết đã xóa hẳn hay chỉ ẩn.
    """
    book = await session.get(Book, book_id)
    if book is None:
        raise NotFound("Book not found")
    has_history = await session.scalar(select(exists().where(OrderItem.book_id == book_id)))
    if has_history:
        book.is_visible = False
        await session.flush()
        return BookDeleteResult(deleted=False, hidden=True)
    await session.delete(book)
    await session.flush()
    return BookDeleteResult(deleted=True, hidden=False)


async def bulk_books(
    session: AsyncSession, ids: list[int], action: BookBulkAction
) -> BookBulkResult:
    """Ẩn / hiện / xóa nhiều sách cùng lúc. Id không tồn tại sẽ bị bỏ qua.

    Trả về số sách đã cập nhật (ẩn/hiện) hoặc số đã xóa và số bị ẩn thay vì xóa.
    """
    ids = sorted(set(ids))
    if action in (BookBulkAction.hide, BookBulkAction.show):
        res = await session.execute(
            update(Book)
            .where(Book.id.in_(ids))
            .values(is_visible=action == BookBulkAction.show)
            .execution_options(synchronize_session="fetch")
        )
        return BookBulkResult(updated=res.rowcount or 0)
    result = BookBulkResult()
    existing = list(await session.scalars(select(Book.id).where(Book.id.in_(ids))))
    for book_id in existing:
        r = await delete_book(session, book_id)
        result.deleted += int(r.deleted)
        result.hidden += int(r.hidden)
    return result


# ---- admin: tác giả ----

def _author_read(author: Author, book_count: int | None) -> AuthorRead:
    """Tác giả + số sách -> AuthorRead."""
    return AuthorRead(
        id=author.id, name=author.name, bio=author.bio, book_count=book_count or 0,
        created_at=author.created_at,
    )


def _book_count_expr():
    """Biểu thức SQL (subquery) đếm số sách của tác giả."""
    return (
        select(func.count()).select_from(Book)
        .where(Book.author_id == Author.id)
        .scalar_subquery()
    )


def _norm(expr):
    """Chuẩn hóa để so sánh tên: bỏ dấu và chữ thường (khớp chỉ mục unique tên tác giả)."""
    return func.lower(func.immutable_unaccent(expr))


async def list_authors(
    session: AsyncSession, q: str | None, params: PageParams
) -> Page[AuthorRead]:
    """Danh sách tác giả, tìm theo tên không phân biệt dấu (`q`), sắp theo tên, có phân trang."""
    stmt = select(Author, _book_count_expr())
    if q and q.strip():
        term = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        stmt = stmt.where(_norm(Author.name).like(func.concat("%", _norm(literal(term)), "%")))
    total = await session.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = await session.execute(
        stmt.order_by(_norm(Author.name), Author.id).offset(params.offset).limit(params.size)
    )
    return Page.of([_author_read(a, n) for a, n in rows], total or 0, params)


async def get_author(session: AsyncSession, author_id: int) -> AuthorRead:
    """Một tác giả kèm số sách; ném NotFound nếu không có."""
    row = (
        await session.execute(
            select(Author, _book_count_expr()).where(Author.id == author_id)
            .execution_options(populate_existing=True)
        )
    ).first()
    if row is None:
        raise NotFound("Author not found")
    return _author_read(*row)


async def _ensure_author_name_free(
    session: AsyncSession, name: str, exclude_id: int | None = None
) -> None:
    """Ném Conflict AUTHOR_EXISTS nếu đã có tác giả trùng tên (không phân biệt dấu/hoa thường)."""
    stmt = select(Author.id).where(_norm(Author.name) == _norm(literal(name)))
    if exclude_id is not None:
        stmt = stmt.where(Author.id != exclude_id)
    existing = await session.scalar(stmt)
    if existing is not None:
        raise Conflict("Author already exists", code="AUTHOR_EXISTS", details={"id": existing})


async def _flush_author(session: AsyncSession) -> None:
    """Flush và đổi lỗi trùng khóa (hai request tạo cùng tên một lúc) thành AUTHOR_EXISTS."""
    try:
        await session.flush()
    except IntegrityError:  # hai request cùng thêm một tên
        raise Conflict("Author already exists", code="AUTHOR_EXISTS") from None


def _clean_bio(bio: str | None) -> str | None:
    """Cắt khoảng trắng; chuỗi rỗng -> None."""
    return (bio or "").strip() or None


async def create_author(session: AsyncSession, data: AuthorCreate) -> AuthorRead:
    """Tạo tác giả mới; tên không được trùng."""
    await _ensure_author_name_free(session, data.name)
    author = Author(name=data.name, bio=_clean_bio(data.bio))
    session.add(author)
    await _flush_author(session)
    return await get_author(session, author.id)


async def update_author(session: AsyncSession, author_id: int, data: AuthorUpdate) -> AuthorRead:
    """Sửa tên / tiểu sử tác giả (chỉ trường được gửi); đổi tên thì kiểm tra trùng."""
    author = await session.get(Author, author_id)
    if author is None:
        raise NotFound("Author not found")
    changes = data.model_dump(exclude_unset=True)
    new_name = changes.get("name")
    renamed = bool(new_name) and new_name != author.name
    if renamed:
        await _ensure_author_name_free(session, new_name, exclude_id=author_id)
        author.name = new_name
    if "bio" in changes:
        author.bio = _clean_bio(changes["bio"])
    await _flush_author(session)
    return await get_author(session, author_id)


async def delete_author(
    session: AsyncSession, author_id: int, merge_into: int | None
) -> None:
    """Xóa tác giả.

    Nếu tác giả còn sách thì bắt buộc truyền `merge_into`: toàn bộ sách được chuyển sang tác giả đó
    rồi mới xóa. Thiếu -> AUTHOR_IN_USE; trùng chính nó -> INVALID_MERGE_TARGET; đích không có ->
    NotFound.
    """
    author = await session.get(Author, author_id)
    if author is None:
        raise NotFound("Author not found")
    book_count = await session.scalar(
        select(func.count()).select_from(Book).where(Book.author_id == author_id)
    )
    if book_count:
        if merge_into is None:
            raise Conflict(
                "Author still has books", code="AUTHOR_IN_USE",
                details={"book_count": book_count},
            )
        if merge_into == author_id:
            raise Conflict("Cannot merge into the same author", code="INVALID_MERGE_TARGET")
        if await session.get(Author, merge_into) is None:
            raise NotFound("Merge target not found")
        await session.execute(
            update(Book).where(Book.author_id == author_id).values(author_id=merge_into)
            .execution_options(synchronize_session=False)
        )
    await session.delete(author)
    await session.flush()


# ---- admin: thể loại ----

async def create_category(session: AsyncSession, data: CategoryCreate) -> Category:
    """Tạo thể loại, sinh slug duy nhất; trùng tên -> CATEGORY_EXISTS."""
    category = Category(
        name=data.name.strip(), slug=await _unique_slug(session, Category, slugify(data.name))
    )
    session.add(category)
    try:
        await session.flush()
    except IntegrityError:
        raise Conflict("Category name already exists", code="CATEGORY_EXISTS") from None
    return category


async def update_category(
    session: AsyncSession, category_id: int, data: CategoryUpdate
) -> Category:
    """Đổi tên thể loại và cập nhật lại slug; trùng tên -> CATEGORY_EXISTS."""
    category = await session.get(Category, category_id)
    if category is None:
        raise NotFound("Category not found")
    category.name = data.name.strip()
    category.slug = await _unique_slug(
        session, Category, slugify(data.name), exclude_id=category_id
    )
    try:
        await session.flush()
    except IntegrityError:
        raise Conflict("Category name already exists", code="CATEGORY_EXISTS") from None
    return category


async def delete_category(
    session: AsyncSession, category_id: int, move_to: int | None
) -> None:
    """Xóa thể loại.

    Thể loại còn sách thì phải truyền `move_to` để chuyển sách sang thể loại khác trước khi xóa.
    Thiếu -> CATEGORY_NOT_EMPTY; trùng chính nó -> INVALID_MOVE_TARGET.
    """
    category = await session.get(Category, category_id)
    if category is None:
        raise NotFound("Category not found")
    book_count = await session.scalar(
        select(func.count()).select_from(Book).where(Book.category_id == category_id)
    )
    if book_count:
        if move_to is None:
            raise Conflict(
                "Category still has books", code="CATEGORY_NOT_EMPTY",
                details={"book_count": book_count},
            )
        if move_to == category_id:
            raise Conflict("Cannot move books to the same category", code="INVALID_MOVE_TARGET")
        await _require_category(session, move_to)
        await session.execute(
            update(Book).where(Book.category_id == category_id).values(category_id=move_to)
        )
    await session.delete(category)
    await session.flush()
