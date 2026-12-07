from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    mongodb_uri: str = "mongodb://localhost:27028/?replicaSet=ohc-rs&directConnection=true"
    mongodb_database: str = "ohc_platform"
    organisation_origin: str = "http://localhost:5173"
    platform_origin: str = "http://localhost:5174"
    cookie_secure: bool = True
    session_hours: int = 12
    login_limit: int = 15
    worker_expiry_enabled: bool = True
    medicine_expiry_enabled: bool = True
    medicine_expiry_hour: int = Field(default=2, ge=0, le=23)
    medicine_expiry_minute: int = Field(default=0, ge=0, le=59)

    def origin(self, audience: str) -> str:
        return self.platform_origin if audience == "platform" else self.organisation_origin


@lru_cache
def get_settings() -> Settings:
    return Settings()
