"""Máy trạng thái đơn hàng: nơi duy nhất biết các bước chuyển trạng thái nào hợp lệ."""

from app.modules.orders.models import OrderStatus as S
from app.modules.users.models import UserRole

# Trạng thái hiện tại -> tập các trạng thái được phép chuyển tới.
# pending -> confirmed -> shipping -> completed; có thể hủy từ mọi trạng thái chưa kết thúc.
TRANSITIONS: dict[S, set[S]] = {
    S.pending: {S.confirmed, S.cancelled},
    S.confirmed: {S.shipping, S.cancelled},
    S.shipping: {S.completed, S.cancelled},
    S.completed: set(),
    S.cancelled: set(),
}

# Người mua chỉ được hủy đơn đang `pending`; quản trị viên được thực hiện mọi bước hợp lệ.
BUYER_ALLOWED: set[tuple[S, S]] = {(S.pending, S.cancelled)}


def is_legal(src: S, dst: S) -> bool:
    """True nếu bước chuyển src -> dst nằm trong bảng TRANSITIONS (không xét quyền)."""
    return dst in TRANSITIONS[src]


def may_transition(role: UserRole, src: S, dst: S) -> bool:
    """True nếu vai trò `role` được phép chuyển src -> dst (hợp lệ VÀ đủ quyền)."""
    if not is_legal(src, dst):
        return False
    if role == UserRole.admin:
        return True
    return (src, dst) in BUYER_ALLOWED


def allowed_targets(role: UserRole, src: S) -> list[S]:
    """Danh sách trạng thái đích mà `role` có thể chuyển tới từ `src` (dùng để hiện nút trên UI)."""
    return [dst for dst in TRANSITIONS[src] if may_transition(role, src, dst)]
