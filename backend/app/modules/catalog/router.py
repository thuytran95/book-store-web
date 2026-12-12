from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.core.deps import SessionDep
from app.core.pagination import Page
from app.modules.catalog import service
from app.modules.catalog.schemas import (
    BookCard,
    BookDetail,
    BookQuery,
    BookSort,
    CategoryRead,
    StockStatus,
)

router = APIRouter(tags=["catalog"])


# Gom các tham số query (?text, ?category, ?price_min, ?sort, ?page...) thành BookQuery dùng chung
# cho khách và admin.
def book_query(
    text: str | None = None,
    category: str | None = None,
    author_id: int | None = None,
    price_min: Annotated[int | None, Query(ge=0)] = None,
    price_max: Annotated[int | None, Query(ge=0)] = None,
    condition_min: Annotated[int | None, Query(ge=10, le=100)] = None,
    condition_max: Annotated[int | None, Query(ge=10, le=100)] = None,
    in_stock: bool = False,
    visible: bool | None = None,
    stock: StockStatus | None = None,
    sort: BookSort = BookSort.newest,
    page: Annotated[int, Query(ge=1)] = 1,
    size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> BookQuery:
    return BookQuery(
        text=text, category_slug=category, author_id=author_id,
        price_min=price_min, price_max=price_max,
        condition_min=condition_min, condition_max=condition_max,
        in_stock_only=in_stock, visible=visible, stock=stock,
        sort=sort, page=page, size=size,
    )


BookQueryDep = Annotated[BookQuery, Depends(book_query)]


# GET /categories: danh sách thể loại kèm số sách.
@router.get("/categories", response_model=list[CategoryRead])
async def list_categories(session: SessionDep):
    return await service.list_categories(session)


# GET /books: tìm / lọc / sắp xếp / phân trang sách đang hiển thị.
@router.get("/books", response_model=Page[BookCard])
async def list_books(session: SessionDep, q: BookQueryDep):
    return await service.search_books(session, q)


# GET /books/{slug}: chi tiết một cuốn sách.
@router.get("/books/{slug}", response_model=BookDetail)
async def get_book(slug: str, session: SessionDep):
    return await service.get_book(session, slug)
