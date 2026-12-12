"""Bảo mật: băm mật khẩu bằng bcrypt và tạo/giải mã JWT (access + refresh)."""

import secrets
from datetime import UTC, datetime, timedelta
from typing import Any

import bcrypt
import jwt

from app.core.config import get_settings

ALGORITHM = "HS256"


def hash_password(password: str) -> str:
    """Băm mật khẩu bằng bcrypt (có salt ngẫu nhiên); chỉ lưu giá trị băm, không lưu mật khẩu gốc.
    """
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, password_hash: str) -> bool:
    """So khớp mật khẩu với giá trị băm; chuỗi băm hỏng thì trả về False thay vì ném lỗi."""
    try:
        return bcrypt.checkpw(password.encode(), password_hash.encode())
    except ValueError:
        return False


def _encode(sub: int, kind: str, ttl: timedelta, extra: dict[str, Any] | None = None) -> str:
    """Tạo JWT ký HS256 với các claim: sub (id user), type (access/refresh), iat, exp và `extra`."""
    now = datetime.now(UTC)
    payload = {"sub": str(sub), "type": kind, "iat": now, "exp": now + ttl, **(extra or {})}
    return jwt.encode(payload, get_settings().jwt_secret, algorithm=ALGORITHM)


def create_access_token(user_id: int, role: str) -> str:
    """Access token ngắn hạn (TTL `ACCESS_TOKEN_TTL_MIN`), mang theo vai trò của user."""
    ttl = timedelta(minutes=get_settings().access_token_ttl_min)
    return _encode(user_id, "access", ttl, {"role": role})


def create_refresh_token(user_id: int) -> str:
    """Refresh token dài hạn (TTL `REFRESH_TOKEN_TTL_DAYS`), có `jti` ngẫu nhiên để mỗi lần cấp là
    một token khác nhau.
    """
    ttl = timedelta(days=get_settings().refresh_token_ttl_days)
    return _encode(user_id, "refresh", ttl, {"jti": secrets.token_hex(8)})


def decode_token(token: str, expected_type: str) -> dict[str, Any] | None:
    """Giải mã token; trả về payload, hoặc None nếu sai chữ ký / hết hạn / sai loại (access vs
    refresh).
    """
    try:
        payload = jwt.decode(token, get_settings().jwt_secret, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None
    return payload if payload.get("type") == expected_type else None

