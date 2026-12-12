"""Model người dùng (bảng `users`)."""

import enum
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Enum, String, text
from sqlalchemy.dialects.postgresql import CITEXT
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, TimestampMixin


class UserRole(str, enum.Enum):
    """Vai trò: `buyer` (người mua) hoặc `admin` (quản trị viên)."""

    buyer = "buyer"
    admin = "admin"


class User(Base, TimestampMixin):
    """Tài khoản đăng nhập. Email không phân biệt hoa thường (CITEXT) và là duy nhất."""

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(CITEXT, unique=True, nullable=False)
    # chỉ lưu giá trị băm bcrypt
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(20))
    role: Mapped[UserRole] = mapped_column(
        Enum(UserRole, name="user_role"), default=UserRole.buyer, nullable=False
    )
    # Tài khoản bị khóa không đăng nhập / gọi API được; locked_at ghi thời điểm khóa.
    is_locked: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

