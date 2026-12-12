"""Phân trang dùng chung: tham số `page`/`size` và kiểu trả về `Page[T]`."""

from typing import Annotated, Generic, TypeVar

from fastapi import Depends, Query
from pydantic import BaseModel

T = TypeVar("T")


class PageParams(BaseModel):
    """Tham số phân trang: trang (từ 1) và số dòng mỗi trang."""

    page: int = 1
    size: int = 20

    @property
    def offset(self) -> int:
        """Số dòng cần bỏ qua trong câu truy vấn (OFFSET)."""
        return (self.page - 1) * self.size


def page_params(
    page: Annotated[int, Query(ge=1)] = 1,
    size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> PageParams:
    """Đọc `?page=&size=` từ query string; size tối đa 100."""
    return PageParams(page=page, size=size)


PageDep = Annotated[PageParams, Depends(page_params)]


class Page(BaseModel, Generic[T]):
    """Kết quả một trang: danh sách `items`, tổng số `total`, trang và cỡ trang hiện tại."""

    items: list[T]
    total: int
    page: int
    size: int

    @classmethod
    def of(cls, items: list[T], total: int, params: PageParams) -> "Page[T]":
        """Tạo Page từ danh sách đã cắt trang, tổng số và PageParams."""
        return cls(items=items, total=total, page=params.page, size=params.size)
