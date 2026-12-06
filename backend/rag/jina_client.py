from __future__ import annotations

from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import logging
import math
import random
import time
from typing import Any

import httpx

logger = logging.getLogger(__name__)

_RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}
_MAX_BACKOFF_SECONDS = 60.0


class JinaAPIError(RuntimeError):
    """Error raised when a Jina AI API request fails."""

    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


def parse_retry_after(header_value: str | None) -> float | None:
    """Parse numeric seconds or an HTTP-date Retry-After header."""
    if not header_value or not header_value.strip():
        return None

    raw = header_value.strip()
    try:
        seconds = float(raw)
        if math.isfinite(seconds) and seconds >= 0:
            return min(120.0, max(0.5, seconds))
        return None
    except ValueError:
        pass

    try:
        retry_dt = parsedate_to_datetime(raw)
        if retry_dt.tzinfo is None:
            retry_dt = retry_dt.replace(tzinfo=timezone.utc)
        delta = (retry_dt - datetime.now(timezone.utc)).total_seconds()
        if math.isfinite(delta):
            return min(120.0, max(0.5, delta))
    except (TypeError, ValueError):
        return None

    return None


def compute_backoff_delay(attempt: int, retry_after: float | None = None) -> float:
    """Return Retry-After duration if available, else exponential backoff with jitter."""
    if retry_after is not None:
        return retry_after

    base = min(_MAX_BACKOFF_SECONDS, 2.0**attempt)
    jitter = random.uniform(0.0, 0.5 * base)
    return base + jitter


def extract_error_detail(response: httpx.Response) -> str:
    """Extract a concise error message from an HTTP error response."""
    try:
        body = response.json()
        detail = body.get("detail") or body.get("message") or body.get("error")
        if detail:
            return str(detail)[:500]
    except Exception:
        pass
    return (response.text or "Unknown error")[:500]


def build_jina_http_client(api_key: str, timeout: float = 60.0) -> httpx.Client:
    """Create a pooled httpx.Client configured with Jina Bearer authentication."""
    return httpx.Client(
        timeout=timeout,
        headers={
            "Authorization": f"Bearer {api_key.strip()}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
    )


def post_jina_with_retry(
    client: httpx.Client,
    api_url: str,
    payload: dict[str, Any],
    max_retries: int = 5,
    service_name: str = "Jina API",
) -> dict[str, Any]:
    """
    POST JSON to a Jina API endpoint with Retry-After support and exponential
    backoff with jitter for HTTP 429, 5xx, and transient transport errors.
    Non-retryable 4xx errors fail immediately.
    """
    last_error: Exception | None = None

    for attempt in range(max_retries + 1):
        try:
            response = client.post(api_url, json=payload)

            if response.status_code == 200:
                return response.json()

            detail = extract_error_detail(response)

            if response.status_code not in _RETRYABLE_STATUS_CODES:
                raise JinaAPIError(
                    f"{service_name} error (HTTP {response.status_code}): {detail}",
                    status_code=response.status_code,
                )

            if attempt >= max_retries:
                raise JinaAPIError(
                    f"{service_name} error (HTTP {response.status_code}) "
                    f"after {max_retries + 1} attempts: {detail}",
                    status_code=response.status_code,
                )

            retry_after = parse_retry_after(
                response.headers.get("Retry-After")
                or response.headers.get("retry-after")
            )
            delay = compute_backoff_delay(attempt, retry_after=retry_after)
            logger.warning(
                "%s returned HTTP %d (attempt %d/%d); retrying in %.2fs.",
                service_name,
                response.status_code,
                attempt + 1,
                max_retries + 1,
                delay,
            )
            time.sleep(delay)

        except httpx.TransportError as exc:
            last_error = exc
            if attempt >= max_retries:
                raise JinaAPIError(
                    f"{service_name} transport failure after "
                    f"{max_retries + 1} attempts: {type(exc).__name__}"
                ) from exc

            delay = compute_backoff_delay(attempt)
            logger.warning(
                "%s transport error (%s, attempt %d/%d); retrying in %.2fs.",
                service_name,
                type(exc).__name__,
                attempt + 1,
                max_retries + 1,
                delay,
            )
            time.sleep(delay)

    raise JinaAPIError(f"{service_name} request failed: {last_error}")
