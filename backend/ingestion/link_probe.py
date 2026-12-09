"""
Read a link a person pasted: which platform it is on, who posted it and when.

An injected claim used to arrive as bare text, so the Origin Tracer had nothing
to trace. With the post's link we can record the platform, the account or
outlet, the title/description (so a link alone is enough to start from) and the
time it was published.

The backend opens a URL chosen by a user, so this module is built to be safe:

* only http(s), only public addresses. The address is checked on the socket that
  was actually opened (not just on a DNS lookup that could be answered
  differently a moment later), and again on every redirect;
* a short timeout, a few redirects at most, and a hard cap on bytes read;
* nothing is executed or stored, only a few meta tags are read.

Nothing here raises: a link that cannot be read yields `LinkInfo(ok=False,
error=...)` and the claim is still analysed from the text the person typed.
"""

import http.client
import ipaddress
import json
import os
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser

MAX_BYTES = 600_000
TIMEOUT_S = 8.0
USER_AGENT = "Mozilla/5.0 (compatible; TruthLensBot/1.0; +claim-verification)"

# hostname suffix -> platform id (the ids the rest of the pipeline already uses)
_PLATFORM_HOSTS = [
    (("youtube.com", "youtu.be", "youtube-nocookie.com"), "youtube"),
    (("x.com", "twitter.com", "t.co"), "x"),
    (("reddit.com", "redd.it"), "reddit"),
    (("t.me", "telegram.me", "telegram.org"), "telegram"),
    (("tiktok.com",), "tiktok"),
    (("facebook.com", "fb.com", "fb.watch"), "facebook"),
    (("instagram.com",), "instagram"),
    (("wa.me", "whatsapp.com"), "whatsapp"),
]

PLATFORM_NAMES = {
    "youtube": "YouTube", "x": "X (Twitter)", "reddit": "Reddit", "telegram": "Telegram",
    "tiktok": "TikTok", "facebook": "Facebook", "instagram": "Instagram", "whatsapp": "WhatsApp",
    "news": "Website / news", "manual": "Typed by hand",
}


@dataclass
class LinkInfo:
    ok: bool = False
    requested_url: str = ""
    url: str = ""                 # after redirects
    platform: str = ""            # youtube / x / reddit / ... / news (any other website)
    site_name: str = ""           # outlet or channel; "@handle" on X
    title: str = ""
    description: str = ""
    author: str = ""
    published_at: str = ""        # ISO-8601 UTC, "" when the page does not say
    text: str = ""                # title + description, usable as the claim text
    error: str = ""
    notes: list = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            "ok": self.ok, "url": self.url or self.requested_url, "platform": self.platform,
            "platform_label": PLATFORM_NAMES.get(self.platform, self.platform),
            "site_name": self.site_name, "title": self.title, "author": self.author,
            "published_at": self.published_at, "error": self.error, "notes": self.notes,
        }


# ─── small helpers ───────────────────────────────────────────

def clean_url(raw: str) -> str:
    """Trim, add https:// when the scheme was left off, and reject anything but http(s)."""
    u = (raw or "").strip().strip("<>\"'")
    if not u or re.search(r"\s", u):
        return ""
    if not re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://", u):
        u = "https://" + u
    try:
        parts = urllib.parse.urlsplit(u)
        host = parts.hostname
    except ValueError:
        return ""
    if parts.scheme not in ("http", "https") or not host or not ("." in host or ":" in host):
        return ""
    return u


def _host_matches(host: str, domain: str) -> bool:
    return host == domain or host.endswith("." + domain)


def detect_platform(url: str) -> str:
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    for domains, platform in _PLATFORM_HOSTS:
        if any(_host_matches(host, d) for d in domains):
            return platform
    return "news"


def to_iso(value) -> str:
    """Any common date format -> 'YYYY-MM-DDTHH:MM:SSZ' (UTC), or '' if unreadable."""
    if value is None:
        return ""
    s = str(value).strip()
    if not s:
        return ""
    dt = None
    try:
        dt = parsedate_to_datetime(s)                       # RFC 822: "Tue, 09 Dec 2026 10:00:00 GMT"
    except (TypeError, ValueError, IndexError):
        dt = None
    if dt is None:
        t = s.replace("Z", "+00:00").replace("z", "+00:00")
        t = re.sub(r"([+-]\d{2})(\d{2})$", r"\1:\2", t)     # +0530 -> +05:30
        for candidate in (t, t.replace(" ", "T", 1)):
            try:
                dt = datetime.fromisoformat(candidate)
                break
            except ValueError:
                continue
    if dt is None:
        m = re.match(r"^(\d{4})(\d{2})(\d{2})T?(\d{2})(\d{2})(\d{2})Z?$", s)   # GDELT: 20261208T143000Z
        if m:
            try:
                dt = datetime(*map(int, m.groups()), tzinfo=timezone.utc)
            except ValueError:
                dt = None
    if dt is None:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def snowflake_time(post_id: str) -> str:
    """X/Twitter ids encode the moment of posting: ms since 2010-11-04 are in the top bits."""
    try:
        n = int(post_id)
    except (TypeError, ValueError):
        return ""
    if n < 1 << 40:                                         # not a snowflake
        return ""
    ms = (n >> 22) + 1288834974657
    try:
        return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except (OverflowError, OSError, ValueError):
        return ""


# ─── safe fetching ───────────────────────────────────────────

class UnsafeAddress(OSError):
    pass


def _is_public(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address.split("%")[0])
    except ValueError:
        return False
    if getattr(ip, "ipv4_mapped", None):
        ip = ip.ipv4_mapped
    return ip.is_global


def _safe_create_connection(address, timeout=None, source_address=None):
    """socket.create_connection, but refuse to talk to anything that is not a public address."""
    sock = socket.create_connection(address, timeout, source_address)
    try:
        peer = sock.getpeername()[0]
    except OSError:
        sock.close()
        raise
    if not _is_public(peer):
        sock.close()
        raise UnsafeAddress("that address is not on the public internet")
    return sock


class _SafeHTTPConnection(http.client.HTTPConnection):
    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self._create_connection = _safe_create_connection


class _SafeHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self._create_connection = _safe_create_connection


class _HTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_SafeHTTPConnection, req)


class _HTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_SafeHTTPSConnection, req, context=self._context)


class _Redirects(urllib.request.HTTPRedirectHandler):
    max_redirections = 4


def _opener() -> urllib.request.OpenerDirector:
    op = urllib.request.OpenerDirector()
    for h in (_HTTPHandler(), _HTTPSHandler(), _Redirects(), urllib.request.HTTPDefaultErrorHandler(),
              urllib.request.HTTPErrorProcessor()):
        op.add_handler(h)
    return op


def fetch(url: str, *, timeout: float = TIMEOUT_S, max_bytes: int = MAX_BYTES) -> tuple[str, str, str]:
    """GET a public page. Returns (final_url, content_type, text). Raises on any failure."""
    parts = urllib.parse.urlsplit(url)
    host = (parts.hostname or "").lower()
    if host == "localhost" or host.endswith(".localhost") or host.endswith(".internal") or host.endswith(".local"):
        raise UnsafeAddress("that address is not on the public internet")
    # Refuse before connecting at all when the name points anywhere private, so a
    # request can't be used to knock on internal addresses. The socket is checked
    # again once connected (see _safe_create_connection) in case the answer changes.
    port = parts.port or (443 if parts.scheme == "https" else 80)
    for family, _t, _p, _c, sockaddr in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM):
        if not _is_public(sockaddr[0]):
            raise UnsafeAddress("that address is not on the public internet")
    req = urllib.request.Request(url, headers={
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/json;q=0.8,*/*;q=0.5",
        "Accept-Language": "en,hi;q=0.8,te;q=0.7,mr;q=0.7",
    })
    with _opener().open(req, timeout=timeout) as resp:
        ctype = (resp.headers.get("Content-Type") or "").lower()
        raw = resp.read(max_bytes)
        final = resp.geturl()
        charset = resp.headers.get_content_charset()
    if ctype and not any(t in ctype for t in ("html", "xml", "json", "text/")):
        raise ValueError("that link is not a web page (it looks like a file download)")
    if not charset:
        m = re.search(rb'<meta[^>]+charset=["\']?([A-Za-z0-9_-]+)', raw[:4096], re.I)
        charset = m.group(1).decode("ascii", "ignore") if m else "utf-8"
    try:
        text = raw.decode(charset, "replace")
    except LookupError:
        text = raw.decode("utf-8", "replace")
    return final, ctype, text


# ─── page parsing ────────────────────────────────────────────

class _Meta(HTMLParser):
    """Collects the handful of tags that describe a page. Ignores everything else."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.title = ""
        self.time_tags: list[str] = []
        self.jsonld: list[str] = []
        self._in_title = False
        self._in_ld = False
        self._ld_buf: list[str] = []

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "meta":
            key = (a.get("property") or a.get("name") or a.get("itemprop") or "").lower()
            if key and "content" in a and key not in self.meta:
                self.meta[key] = a["content"].strip()
        elif tag == "title":
            self._in_title = True
        elif tag == "time" and a.get("datetime"):
            self.time_tags.append(a["datetime"])
        elif tag == "script" and "ld+json" in a.get("type", "").lower():
            self._in_ld = True
            self._ld_buf = []

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        elif tag == "script" and self._in_ld:
            self._in_ld = False
            self.jsonld.append("".join(self._ld_buf))

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        elif self._in_ld:
            self._ld_buf.append(data)


def _walk_jsonld(node, out: dict):
    """Pull datePublished / author out of schema.org blocks (nested, or in @graph lists)."""
    if isinstance(node, list):
        for n in node:
            _walk_jsonld(n, out)
    elif isinstance(node, dict):
        if "datePublished" in node and "date" not in out:
            out["date"] = node["datePublished"]
        if "author" in node and "author" not in out:
            a = node["author"]
            if isinstance(a, list) and a:
                a = a[0]
            if isinstance(a, dict):
                a = a.get("name")
            if isinstance(a, str) and a.strip():
                out["author"] = a.strip()
        for v in node.values():
            if isinstance(v, (dict, list)):
                _walk_jsonld(v, out)


def parse_page(markup: str) -> dict:
    """title / description / site / author / published (ISO) from a page's own metadata."""
    p = _Meta()
    try:
        p.feed(markup)
    except Exception:
        pass
    m = p.meta
    ld: dict = {}
    for blob in p.jsonld:
        try:
            _walk_jsonld(json.loads(blob), ld)
        except (ValueError, TypeError):
            continue
    published = ""
    for raw in (m.get("article:published_time"), m.get("og:article:published_time"), m.get("datepublished"),
                m.get("date"), m.get("pubdate"), m.get("publish-date"), m.get("publish_date"),
                ld.get("date"), (p.time_tags[0] if p.time_tags else None)):
        published = to_iso(raw)
        if published:
            break
    author = m.get("author") or ld.get("author") or ""
    if author.startswith("http"):
        author = ""
    return {
        "title": re.sub(r"\s+", " ", m.get("og:title") or m.get("twitter:title") or p.title or "").strip(),
        "description": re.sub(r"\s+", " ", m.get("og:description") or m.get("twitter:description")
                              or m.get("description") or "").strip(),
        "site_name": (m.get("og:site_name") or m.get("application-name") or "").strip(),
        "author": re.sub(r"\s+", " ", author).strip(),
        "published_at": published,
    }


# ─── platform specifics ──────────────────────────────────────

_TWEET = re.compile(r"/status(?:es)?/(\d+)")


def _x_details(url: str, info: LinkInfo) -> None:
    """X pages are empty for crawlers, but the id gives the time and oEmbed gives the text."""
    m = _TWEET.search(urllib.parse.urlsplit(url).path)
    if m:
        info.published_at = snowflake_time(m.group(1))
        if info.published_at:
            info.notes.append("Posting time read from the post's id")
    handle = ""
    parts = [p for p in urllib.parse.urlsplit(url).path.split("/") if p]
    if parts and parts[0].lower() not in ("i", "intent", "home", "search"):
        handle = parts[0]
    try:
        _, _, body = fetch("https://publish.twitter.com/oembed?omit_script=1&dnt=true&url="
                           + urllib.parse.quote(url, safe=""), timeout=6)
        data = json.loads(body)
        html_part = data.get("html", "")
        quote = re.search(r"<p[^>]*>(.*?)</p>", html_part, re.S)
        if quote:
            text = re.sub(r"<[^>]+>", " ", quote.group(1))
            info.description = re.sub(r"\s+", " ", _unescape(text)).strip()
        if data.get("author_name") and not info.author:
            info.author = data["author_name"]
        if not handle and data.get("author_url"):
            handle = data["author_url"].rstrip("/").rsplit("/", 1)[-1]
    except Exception as e:
        info.notes.append(f"The post's text could not be read ({_short(e)}) - paste it below")
    if handle:
        info.site_name = "@" + handle.lstrip("@")


_YT_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


def _youtube_id(url: str) -> str:
    parts = urllib.parse.urlsplit(url)
    host = (parts.hostname or "").lower()
    if host.endswith("youtu.be"):
        cand = parts.path.strip("/").split("/")[0]
    else:
        q = urllib.parse.parse_qs(parts.query)
        cand = (q.get("v") or [""])[0]
        if not cand:
            segs = [x for x in parts.path.split("/") if x]
            if len(segs) >= 2 and segs[0] in ("shorts", "embed", "live", "v"):
                cand = segs[1]
    return cand if _YT_ID.match(cand or "") else ""


def _youtube_details(url: str, info: LinkInfo) -> bool:
    """Exact title, channel and upload time from the YouTube Data API (pages are empty for crawlers)."""
    key = os.getenv("YOUTUBE_API_KEY", "")
    vid = _youtube_id(url)
    if not key or not vid:
        return False
    try:
        _, _, body = fetch("https://www.googleapis.com/youtube/v3/videos?part=snippet&id="
                           + vid + "&key=" + urllib.parse.quote(key, safe=""), timeout=8)
        items = json.loads(body).get("items") or []
    except Exception as e:
        info.notes.append(f"YouTube details could not be read ({_short(e)})")
        return False
    if not items:
        info.notes.append("YouTube has no public video with that id")
        return False
    sn = items[0].get("snippet", {})
    info.title = sn.get("title", "")
    info.description = re.sub(r"\s+", " ", sn.get("description", "")).strip()[:600]
    info.site_name = sn.get("channelTitle", "") or "YouTube"
    info.author = sn.get("channelTitle", "")
    info.published_at = to_iso(sn.get("publishedAt"))
    return True


def _unescape(s: str) -> str:
    import html
    return html.unescape(s)


def _short(e: Exception) -> str:
    if isinstance(e, urllib.error.HTTPError):
        return f"HTTP {e.code}"
    return (str(e) or type(e).__name__)[:80]


# ─── entry point ─────────────────────────────────────────────

def probe_link(raw_url: str) -> LinkInfo:
    """Read what a link says about itself. Never raises."""
    info = LinkInfo(requested_url=(raw_url or "").strip())
    url = clean_url(raw_url)
    if not url:
        info.error = "That does not look like a web link (it should start with http:// or https://)"
        return info
    info.requested_url = url
    info.url = url
    info.platform = detect_platform(url)

    if info.platform == "x":
        _x_details(url, info)
    elif info.platform == "youtube" and _youtube_details(url, info):
        pass
    else:
        try:
            final, _ctype, markup = fetch(url)
            info.url = final
            page = parse_page(markup)
            info.title, info.description = page["title"], page["description"]
            info.author = page["author"]
            info.published_at = page["published_at"]
            host = (urllib.parse.urlsplit(final).hostname or "").replace("www.", "")
            info.site_name = page["site_name"] or host
            if info.platform == "news":
                info.platform = detect_platform(final)        # a short link may land on a known platform
        except UnsafeAddress:
            info.error = "That link points to a private or internal address, so it was not opened"
            return info
        except Exception as e:
            info.error = f"The page could not be opened ({_short(e)})"
            host = (urllib.parse.urlsplit(url).hostname or "").replace("www.", "")
            info.site_name = host

    pieces = [info.title, info.description]
    seen, parts = set(), []
    for p in pieces:
        p = (p or "").strip()
        if p and p.lower() not in seen:
            seen.add(p.lower())
            parts.append(p)
    info.text = ". ".join(parts)[:1500]
    info.ok = bool(info.text or info.published_at or info.site_name) and not info.error
    if not info.published_at and not info.error:
        info.notes.append("The page does not state when it was published - enter the time below if you know it")
    return info
