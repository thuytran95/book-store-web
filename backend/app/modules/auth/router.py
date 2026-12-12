"""Endpoint xác thực: đăng ký, đăng nhập, đăng xuất, làm mới token. Router mỏng, logic ở service."""

from typing import Annotated

from fastapi import APIRouter, Cookie, Request, Response, status

from app.core.deps import CurrentUser, SessionDep
from app.core.ratelimit import limiter
from app.modules.auth import service
from app.modules.auth.schemas import LoginIn, RegisterIn
from app.modules.users.schemas import UserRead

router = APIRouter(prefix="/auth", tags=["auth"])


# POST /auth/register: tạo tài khoản (giới hạn 10 lần/phút).
@router.post("/register", response_model=UserRead, status_code=status.HTTP_201_CREATED)
@limiter.limit("10/minute")
async def register(request: Request, body: RegisterIn, session: SessionDep):
    return await service.register(session, body)


# POST /auth/login: đăng nhập, đặt cookie httpOnly (giới hạn 10 lần/phút).
@router.post("/login", response_model=UserRead)
@limiter.limit("10/minute")
async def login(request: Request, body: LoginIn, response: Response, session: SessionDep):
    user = await service.login(session, body.email, body.password)
    service.set_auth_cookies(response, user)
    return user


# POST /auth/logout: xóa cookie đăng nhập.
@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(response: Response, _: CurrentUser):
    service.clear_auth_cookies(response)


# POST /auth/refresh: dùng cookie refresh_token để cấp lại cặp cookie mới.
@router.post("/refresh", response_model=UserRead)
async def refresh(
    response: Response,
    session: SessionDep,
    refresh_token: Annotated[str | None, Cookie()] = None,
):
    user = await service.refresh(session, refresh_token)
    service.set_auth_cookies(response, user)
    return user

