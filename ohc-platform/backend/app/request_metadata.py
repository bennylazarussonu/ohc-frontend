"""Bounded, advisory browser context; never used to establish identity or permissions."""

import json
import re
from functools import lru_cache
from urllib.parse import unquote, urlsplit

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from ua_parser import parse


class AgentInfo(BaseModel):
    name: str | None = None
    version: str | None = None


class ClientEnvironment(BaseModel):
    model_config = ConfigDict(extra="ignore", str_max_length=120)
    app_version: str | None = None
    client_timestamp: str | None = Field(default=None, max_length=40)
    timezone: str | None = Field(default=None, max_length=64)
    timezone_offset_minutes: int | None = Field(default=None, ge=-840, le=840)
    language: str | None = Field(default=None, max_length=64)
    languages: list[str] | None = Field(default=None, max_length=10)
    platform: str | None = None
    platform_version: str | None = None
    architecture: str | None = None
    bitness: str | None = None
    model: str | None = None
    browser_brand: str | None = None
    browser_full_version: str | None = None
    mobile: bool | None = None
    screen_width: int | None = Field(default=None, ge=0, le=100000)
    screen_height: int | None = Field(default=None, ge=0, le=100000)
    viewport_width: int | None = Field(default=None, ge=0, le=100000)
    viewport_height: int | None = Field(default=None, ge=0, le=100000)
    pixel_ratio: float | None = Field(default=None, gt=0, le=16)
    color_depth: int | None = Field(default=None, ge=1, le=64)
    touch_points: int | None = Field(default=None, ge=0, le=100)
    hardware_concurrency: int | None = Field(default=None, ge=1, le=512)
    device_memory_gb: float | None = Field(default=None, ge=0.25, le=1024)
    online: bool | None = None
    cookies_enabled: bool | None = None
    connection_type: str | None = None
    connection_downlink_mbps: float | None = Field(default=None, ge=0, le=100000)
    connection_rtt_ms: int | None = Field(default=None, ge=0, le=600000)
    connection_save_data: bool | None = None


def client_environment(header):
    if not header or len(header) > 4096:
        return None
    try:
        return ClientEnvironment.model_validate(json.loads(unquote(header))).model_dump(exclude_none=True)
    except (ValidationError, ValueError, TypeError, RecursionError):
        return None


@lru_cache(maxsize=512)
def agent_details(user_agent):
    result = parse(user_agent)

    def info(value):
        if not value:
            return None
        version = ".".join(
            str(part)
            for part in (value.major, value.minor, value.patch, value.patch_minor)
            if part is not None
        )
        return {"name": value.family, "version": version or None}

    return {
        "browser": info(result.user_agent),
        "operating_system": info(result.os),
        "device_type": "bot"
        if result.device and "spider" in result.device.family.lower()
        else "tablet"
        if re.search(r"iPad|Tablet|Kindle|Silk", user_agent, re.I)
        or ("Android" in user_agent and "Mobile" not in user_agent)
        else "mobile"
        if re.search(r"Mobile|iPhone|iPod", user_agent, re.I)
        else "desktop"
        if result.os and result.os.family in ("Windows", "Mac OS X", "Linux", "Ubuntu", "Chrome OS")
        else "unknown",
        "device": None
        if not result.device
        else {
            "family": result.device.family,
            "brand": result.device.brand,
            "model": result.device.model,
        },
    }


def origin_only(value):
    try:
        parsed = urlsplit(value[:2048])
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username
            or parsed.password
        ):
            return None
        return f"{parsed.scheme}://{parsed.netloc}"[:256]
    except ValueError:
        return None


def capture_request(request):
    user_agent = request.headers.get("user-agent", "")[:512]
    return {
        "method": request.method,
        "path": request.url.path[:512],
        # ASGI supplies the peer after the server's configured proxy trust rules.
        # Never accept an IP claimed by browser context or arbitrary forwarded headers here.
        "client_ip": request.client.host[:64] if request.client else None,
        "user_agent": user_agent,
        "http_version": str(request.scope.get("http_version", ""))[:16],
        "scheme": request.url.scheme[:16],
        "origin": origin_only(request.headers.get("origin", "")),
        "referrer_origin": origin_only(request.headers.get("referer", "")),
        "accept_language": request.headers.get("accept-language", "")[:256],
        "client": client_environment(request.headers.get("x-ohc-client-context", "")),
        **agent_details(user_agent),
    }
