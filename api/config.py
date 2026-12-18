from functools import lru_cache
import json
import os
from pathlib import Path
from typing import List, Optional
from urllib.parse import urlsplit
from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url


def _vercel_origin() -> Optional[str]:
    if os.getenv("VERCEL") != "1":
        return None

    if os.getenv("VERCEL_ENV") == "production":
        hostname = os.getenv("VERCEL_PROJECT_PRODUCTION_URL") or os.getenv("VERCEL_URL")
    else:
        hostname = os.getenv("VERCEL_URL") or os.getenv("VERCEL_PROJECT_PRODUCTION_URL")
    if not hostname:
        return None

    hostname = hostname.removeprefix("https://").removeprefix("http://").rstrip("/")
    return f"https://{hostname}"


def _default_app_env() -> str:
    return "production" if os.getenv("VERCEL") == "1" else "development"


def _default_frontend_url() -> str:
    return _vercel_origin() or "http://localhost:3000"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[1] / ".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Application
    app_env: str = Field(default_factory=_default_app_env, alias="APP_ENV")
    app_host: str = Field(default="0.0.0.0", alias="APP_HOST")
    app_port: int = Field(default=8000, alias="APP_PORT")
    frontend_url: str = Field(default_factory=_default_frontend_url, alias="FRONTEND_URL")

    # Database (Supabase PostgreSQL)
    database_url: str = Field(alias="DATABASE_URL")

    @field_validator("database_url")
    @classmethod
    def use_psycopg_three_driver(cls, value: str) -> str:
        url = make_url(value)
        if url.drivername in {"postgres", "postgresql", "postgresql+psycopg2"}:
            return url.set(drivername="postgresql+psycopg").render_as_string(hide_password=False)
        return value

    # Supabase
    supabase_url: str = Field(alias="SUPABASE_URL")
    supabase_anon_key: str = Field(alias="SUPABASE_ANON_KEY")
    supabase_service_role_key: str = Field(alias="SUPABASE_SERVICE_ROLE_KEY")
    supabase_jwt_secret: Optional[str] = Field(default=None, alias="SUPABASE_JWT_SECRET")

    # Security
    secret_key: str = Field(alias="SECRET_KEY")
    algorithm: str = Field(default="HS256", alias="ALGORITHM")
    access_token_expire_minutes: int = Field(default=60, alias="ACCESS_TOKEN_EXPIRE_MINUTES")

    # CORS
    allowed_origins: str = Field(default_factory=_default_frontend_url, alias="ALLOWED_ORIGINS")

    # File Upload
    max_audio_size_mb: int = Field(default=50, alias="MAX_AUDIO_SIZE_MB", ge=1, le=500)
    max_cctv_size_mb: int = Field(default=100, alias="MAX_CCTV_SIZE_MB", ge=1, le=2000)
    evidence_bucket: str = Field(default="sos-evidence", alias="EVIDENCE_BUCKET")
    cctv_bucket: str = Field(default="cctv-footage", alias="CCTV_BUCKET")

    @property
    def max_audio_size_bytes(self) -> int:
        return self.max_audio_size_mb * 1024 * 1024

    @property
    def max_cctv_size_bytes(self) -> int:
        return self.max_cctv_size_mb * 1024 * 1024

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() == "production" or os.getenv("VERCEL") == "1"

    @property
    def is_test(self) -> bool:
        return self.app_env.lower() == "test" and os.getenv("VERCEL") != "1"

    @property
    def cors_origins(self) -> List[str]:
        configured_origins = self.allowed_origins.strip()
        if configured_origins.startswith("["):
            try:
                parsed_origins = json.loads(configured_origins)
            except json.JSONDecodeError as exc:
                raise ValueError("ALLOWED_ORIGINS must be comma-separated or a JSON string array") from exc
            if not isinstance(parsed_origins, list) or not all(
                isinstance(origin, str) for origin in parsed_origins
            ):
                raise ValueError("ALLOWED_ORIGINS JSON value must be an array of strings")
            configured_values = parsed_origins
        else:
            configured_values = configured_origins.split(",")

        return [
            origin.strip().rstrip("/")
            for origin in configured_values
            if origin.strip()
        ]

    @model_validator(mode="after")
    def validate_production_urls(self):
        if not self.is_production:
            return self

        frontend = urlsplit(self.frontend_url)
        if frontend.scheme != "https" or not frontend.netloc or frontend.path not in ("", "/"):
            raise ValueError("FRONTEND_URL must be an HTTPS origin in production")

        origins = self.cors_origins
        if not origins:
            raise ValueError("ALLOWED_ORIGINS must contain at least one production origin")
        for origin in origins:
            parsed = urlsplit(origin)
            if (
                origin == "*"
                or parsed.scheme != "https"
                or not parsed.netloc
                or parsed.path
                or parsed.query
                or parsed.fragment
                or parsed.hostname in {"localhost", "127.0.0.1", "::1"}
            ):
                raise ValueError("ALLOWED_ORIGINS must contain only HTTPS production origins")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()