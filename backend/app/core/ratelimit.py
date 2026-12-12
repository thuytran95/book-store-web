"""Giới hạn tần suất request (slowapi), dùng cho các endpoint đăng ký / đăng nhập."""

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

# Khóa theo địa chỉ IP của client.
limiter = Limiter(key_func=get_remote_address)


def register_rate_limit(app: FastAPI) -> None:
    """Gắn limiter vào app và trả lỗi 429 `RATE_LIMITED` đúng định dạng lỗi chung khi vượt giới hạn.
    """
    app.state.limiter = limiter

    @app.exception_handler(RateLimitExceeded)
    async def too_many(_: Request, exc: RateLimitExceeded) -> JSONResponse:
        return JSONResponse(
            {"error": {"code": "RATE_LIMITED", "message": "Too many requests", "details": {}}},
            status_code=429,
        )
