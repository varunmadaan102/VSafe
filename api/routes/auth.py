from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from api.auth import get_current_user
from api.database import get_db
from api.models import User
from api.schemas import ProfileSetupRequest, UserResponse

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/profile", response_model=UserResponse)
def complete_profile(
    request: ProfileSetupRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user.full_name = request.full_name
    user.profile_completed = True
    db.flush()
    return user
