from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from api.config import get_settings
from api.database import engine, Base
from api.routes import (
    health,
    devices,
    incidents,
    evidence,
    contacts,
    safety_map,
    cctv,
    audit,
    journey_checkins,
    auth,
    users,
)


settings = get_settings()
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    if not settings.is_production and not settings.is_test:
        Base.metadata.create_all(bind=engine)
    yield
    # Shutdown
    engine.dispose()


app = FastAPI(
    title="VSafe API",
    description="Integrated Personal Safety Platform",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/api/docs" if not settings.is_production else None,
    redoc_url="/api/redoc" if not settings.is_production else None,
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Routers
app.include_router(health.router, prefix="/api")
app.include_router(devices.router, prefix="/api")
app.include_router(incidents.router, prefix="/api")
app.include_router(evidence.router, prefix="/api")
app.include_router(contacts.router, prefix="/api")
app.include_router(safety_map.router, prefix="/api")
app.include_router(cctv.router, prefix="/api")
app.include_router(audit.router, prefix="/api")
app.include_router(journey_checkins.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(users.router, prefix="/api")


@app.exception_handler(Exception)
async def global_exception_handler(request, exc):
    logger.error(
        "Unhandled API exception",
        exc_info=(type(exc), exc, exc.__traceback__),
    )
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error", "error": str(exc) if not settings.is_production else None},
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("index:app", host=settings.app_host, port=settings.app_port, reload=not settings.is_production)