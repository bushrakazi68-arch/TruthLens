"""
How old a post is, and whether it is recent enough to count as "live".

Every source reports a publication time in its own format (RSS uses RFC 822
dates, YouTube and NewsAPI use ISO 8601). Without a check, "live" pulls were
mixing in old material: YouTube's default search order is relevance, so it
returned videos years old, and some RSS feeds keep very old entries.

One knob for all sources: MAX_POST_AGE_DAYS (default 7; 0 turns the filter off).
"""

import os
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime


def _max_age_days() -> float:
    try:
        return float(os.getenv("MAX_POST_AGE_DAYS", "7"))
    except ValueError:
        return 7.0


MAX_POST_AGE_DAYS = _max_age_days()

# NewsAPI's free plan only serves roughly the last month; an older `from` is
# rejected, which would make the whole request fail.
NEWSAPI_MAX_LOOKBACK_DAYS = 28


def parse_published(value) -> datetime | None:
    """Parse an RFC 822 or ISO 8601 timestamp into an aware UTC datetime."""
    if not value or not isinstance(value, str):
        return None
    text = value.strip()
    parsed = None
    try:
        parsed = parsedate_to_datetime(text)
    except (TypeError, ValueError, IndexError):
        pass
    if parsed is None:
        try:
            parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def age_days(value, now: datetime | None = None) -> float | None:
    """Age in days, or None when the post carries no usable date."""
    published = parse_published(value)
    if published is None:
        return None
    now = now or datetime.now(timezone.utc)
    return (now - published).total_seconds() / 86400


def is_fresh(value, max_age_days: float | None = None, now: datetime | None = None) -> bool:
    """
    True if the post is recent enough. A post with no usable date is kept, since
    dropping it would throw away a post we simply cannot judge; a date slightly in
    the future (clock skew) counts as fresh. A limit of 0 or less disables the check.
    """
    limit = MAX_POST_AGE_DAYS if max_age_days is None else max_age_days
    if limit <= 0:
        return True
    age = age_days(value, now)
    return age is None or age <= limit


def cutoff_iso(days: float, now: datetime | None = None) -> str | None:
    """ISO 8601 UTC timestamp `days` ago, for an API's published-after filter.
    None when the filter is off."""
    if days <= 0:
        return None
    now = now or datetime.now(timezone.utc)
    return (now - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
