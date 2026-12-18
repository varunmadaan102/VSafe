import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy import text
from sqlalchemy.orm import Session
import httpx

from api.database import get_db, engine
from api.config import get_settings
from api.schemas import HealthResponse

router = APIRouter(prefix="/health", tags=["health"])
settings = get_settings()
logger = logging.getLogger(__name__)


@router.get("", response_model=HealthResponse)
async def health_check(db: Session = Depends(get_db)):
    db_status = "disconnected"
    try:
        db.execute(text("SELECT 1"))
        db_status = "connected"
    except SQLAlchemyError:
        db.rollback()
        logger.exception("Database health check failed")

    supabase_status = "unknown"
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            resp = await client.get(f"{settings.supabase_url}/rest/v1/", headers={
                "apikey": settings.supabase_anon_key
            })
            supabase_status = "connected" if resp.status_code < 400 else "degraded"
    except httpx.HTTPError:
        logger.exception("Supabase health check failed")
        supabase_status = "disconnected"

    health = HealthResponse(
        status="healthy" if db_status == "connected" and supabase_status == "connected" else "degraded",
        timestamp=datetime.now(timezone.utc),
        version="1.0.0",
        database=db_status,
        supabase=supabase_status,
    )
    return JSONResponse(
        status_code=200 if health.status == "healthy" else 503,
        content=health.model_dump(mode="json"),
    )


@router.get("/ready")
async def readiness_check(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        return {"ready": True}
    except SQLAlchemyError:
        db.rollback()
        logger.exception("Database readiness check failed")
        return JSONResponse(status_code=503, content={"ready": False})