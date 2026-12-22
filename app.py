import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import math
import mimetypes
import os
import re
import secrets
import struct
import threading
import time
import urllib.error
from urllib.parse import parse_qs, unquote, urlparse
import urllib.request
import uuid
import xml.dom.minidom as minidom
import xml.etree.ElementTree as ET
import zipfile
import bcrypt
import jwt
import openpyxl
import psycopg
from psycopg.rows import dict_row
from pypdf import PdfReader
from pypdf.errors import PdfReadError
import xlrd

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DIST = os.path.join(BASE_DIR, "frontend", "dist")
STATIC_DIR = os.path.join(BASE_DIR, "static")
UPLOAD_FOLDER = os.path.join(BASE_DIR, "uploads")
ALLOWED_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".webp"}
MAX_IMAGE_SIZE_BYTES = 2 * 1024 * 1024  # 2 MB limit for uploaded images
MAX_PDF_SIZE_BYTES = 5 * 1024 * 1024  # 5 MB limit for uploaded PDFs

# Secret key, cookie security, and timeout (in minutes) used to sign and expire JWT tokens
JWT_SECRET = os.environ.get("JWT_SECRET", "simple-inventory-jwt-secret-key-2026")
JWT_EXPIRATION_MINUTES = int(os.environ.get("JWT_EXPIRATION_MINUTES", "60"))
COOKIE_SECURE = (
    os.environ.get("COOKIE_SECURE", "").lower() in ("1", "true", "yes")
    or os.environ.get("APP_ENV", "").lower() == "production"
)
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
INVENTORY_ROLES = ("Admin", "Guest", "Viewer")
APP_STARTED_AT = time.monotonic()
NOTIFICATION_SERVICE_URL = os.environ.get(
    "NOTIFICATION_SERVICE_URL", "http://127.0.0.1:8001"
).rstrip("/")
CRON_SERVICE_URL = os.environ.get("CRON_SERVICE_URL", "http://127.0.0.1:8002").rstrip("/")
INTERNAL_SERVICE_KEY = os.environ.get(
    "INTERNAL_SERVICE_KEY", "inventory-internal-service-key-2026"
)

# PostgreSQL connection string (can be overridden with the DATABASE_URL environment variable)
DATABASE_URL = os.environ.get(
    "DATABASE_URL",
    "postgresql://postgres:postgres@127.0.0.1:5432/inventory",
)

# Predefined user accounts (username -> password and role)
USERS = {
    "admin": {"password": "admin123", "role": "Admin"},
    "sa": {"password": "admin123", "role": "Admin"},
    "user1": {"password": "guest123", "role": "Guest"},
    "user2": {"password": "guest123", "role": "Viewer"},
}

CONFIG = {
    "TESTING": False,
    "PROPAGATE_EXCEPTIONS": False,
}
db_ready = False

SORT_COLUMNS = {
    "id": "id",
    "name": "LOWER(name)",
    "price": "price",
    "quantity": "quantity",
}
SORT_DIRECTIONS = {"asc": "ASC", "desc": "DESC"}


def get_db_connection():
    """Open a new PostgreSQL connection returning rows as dictionaries."""
    return psycopg.connect(DATABASE_URL, row_factory=dict_row)


def init_db():
    """Create the items and jwt_tokens tables if needed and seed starter items."""
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS items (
                    id SERIAL PRIMARY KEY,
                    name TEXT NOT NULL,
                    price DOUBLE PRECISION NOT NULL,
                    quantity INTEGER NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id SERIAL PRIMARY KEY,
                    username TEXT NOT NULL,
                    email TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'User',
                    created_at TEXT NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS jwt_tokens (
                    id SERIAL PRIMARY KEY,
                    username TEXT NOT NULL,
                    role TEXT NOT NULL,
                    token TEXT NOT NULL,
                    issued_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    status TEXT NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS uploaded_pdfs (
                    id SERIAL PRIMARY KEY,
                    filename TEXT NOT NULL,
                    stored_filename TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    content_hash TEXT NOT NULL DEFAULT '',
                    uploaded_by TEXT NOT NULL,
                    uploaded_at TEXT NOT NULL,
                    extracted_json TEXT NOT NULL
                )
                """
            )
            cur.execute(
                "ALTER TABLE uploaded_pdfs ADD COLUMN IF NOT EXISTS content_hash TEXT NOT NULL DEFAULT ''"
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS chat_rooms (
                    room_code TEXT PRIMARY KEY,
                    room_name TEXT NOT NULL,
                    is_private BOOLEAN NOT NULL DEFAULT FALSE,
                    password_hash TEXT NOT NULL DEFAULT '',
                    created_by TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    last_empty_at TIMESTAMP NULL,
                    status VARCHAR(20) NOT NULL DEFAULT 'open'
                )
                """
            )
            cur.execute(
                "ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE"
            )
            cur.execute(
                "ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT ''"
            )
            cur.execute(
                "ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS last_empty_at TIMESTAMP NULL"
            )
            cur.execute(
                "ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'open'"
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS chat_messages (
                    id SERIAL PRIMARY KEY,
                    room_code TEXT NOT NULL,
                    sender_id TEXT NOT NULL DEFAULT '',
                    sender_name TEXT NOT NULL,
                    message_text TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            cur.execute(
                "ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS room_code TEXT NOT NULL DEFAULT 'GENERAL'"
            )
            cur.execute(
                "ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS sender_id TEXT NOT NULL DEFAULT ''"
            )
            cur.execute(
                "ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS sender_name TEXT NOT NULL DEFAULT ''"
            )
            cur.execute("ALTER TABLE chat_messages DROP COLUMN IF EXISTS user_id")
            cur.execute("ALTER TABLE chat_messages DROP COLUMN IF EXISTS username")
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS app_settings (
                    setting_key TEXT PRIMARY KEY,
                    setting_value TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            cur.execute("SELECT COUNT(*) AS total FROM items")
            if cur.fetchone()["total"] == 0:
                cur.executemany(
                    "INSERT INTO items (name, price, quantity) VALUES (%s, %s, %s)",
                    [
                        ("Wireless Mouse", 25.99, 15),
                        ("Mechanical Keyboard", 79.50, 8),
                        ("USB-C Hub", 39.00, 20),
                    ],
                )
        conn.commit()


def ensure_db_ready(path):
    """Initialize PostgreSQL tables once before handling API or WebSocket requests."""
    global db_ready
    if not db_ready and not CONFIG.get("TESTING") and (path.startswith("/api/") or path == "/ws/chat"):
        init_db()
        db_ready = True


def hash_user_password(password):
    """Hash a user password securely with bcrypt."""
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_user_password(password, password_hash):
    """Verify a plaintext password against a stored bcrypt hash."""
    if not password or not password_hash:
        return False
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


def build_auth_cookie(token, headers=None, clear=False):
    """Build HttpOnly, SameSite=Lax (and Secure in production/HTTPS) Set-Cookie header."""
    parts = [f"token={token}"]
    if clear:
        parts.extend(["Expires=Thu, 01 Jan 1970 00:00:00 GMT", "Max-Age=0"])
    parts.extend(["HttpOnly", "Path=/", "SameSite=Lax"])
    proto = (headers.get("X-Forwarded-Proto", "") if headers else "").lower()
    if COOKIE_SECURE or proto == "https":
        parts.append("Secure")
    return "; ".join(parts)


def is_token_revoked(token):
    """Check whether a JWT has been logged out in jwt_tokens."""
    if not token:
        return True
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT status FROM jwt_tokens WHERE token = %s ORDER BY id DESC LIMIT 1",
                    (token,),
                )
                row = cur.fetchone()
        return bool(row and row.get("status") == "Logged Out")
    except Exception:
        return False


def create_token(username, role, expires_in_minutes=None, user_id=None, email=None):
    """Create a signed JWT containing user identity and expiration time."""
    if expires_in_minutes is None:
        expires_in_minutes = JWT_EXPIRATION_MINUTES

    now = datetime.now(timezone.utc)
    payload = {
        "user_id": user_id if user_id is not None else username,
        "username": username,
        "role": role,
        "iat": now,
        "exp": now + timedelta(minutes=expires_in_minutes),
    }
    if email:
        payload["email"] = email
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def save_issued_token(username, role, token):
    """Store each generated JWT and its timestamps in PostgreSQL."""
    payload = jwt.decode(
        token,
        JWT_SECRET,
        algorithms=["HS256"],
        options={"verify_exp": False},
    )
    issued_at = datetime.fromtimestamp(payload["iat"], tz=timezone.utc).strftime(
        "%Y-%m-%d %H:%M:%S UTC"
    )
    expires_at = datetime.fromtimestamp(payload["exp"], tz=timezone.utc).strftime(
        "%Y-%m-%d %H:%M:%S UTC"
    )

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO jwt_tokens (username, role, token, issued_at, expires_at, status)
                VALUES (%s, %s, %s, %s, %s, %s)
                """,
                (username, role, token, issued_at, expires_at, "Active"),
            )
        conn.commit()


def parse_cookies(headers):
    """Read Cookie header values sent by the browser or API client."""
    cookie_header = headers.get("Cookie", "")
    jar = SimpleCookie()
    if cookie_header:
        jar.load(cookie_header)
    return {key: morsel.value for key, morsel in jar.items()}


def get_raw_token(headers):
    """Extract JWT from Authorization: Bearer <token> or Cookie: token=<token>."""
    auth_header = headers.get("Authorization", "").strip()
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    return parse_cookies(headers).get("token", "")


def get_current_user(headers):
    """Authenticate requests via HTTP-only Cookie or Authorization Bearer header.

    API Headers demonstrated here:
    - Cookie: Automatically sent by the browser containing our HTTP-only JWT (`token=...`).
    - Authorization: Sent explicitly by API clients (`Authorization: Bearer <jwt_token>`).
    Returns (user_payload, expired_flag).
    """
    token = get_raw_token(headers)
    if not token:
        return None, False

    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        return None, True
    except jwt.InvalidTokenError:
        return None, False

    if is_token_revoked(token):
        return None, False
    return payload, False


def safe_filename(filename):
    """Sanitize a filename so directory traversal characters are stripped."""
    base = os.path.basename(str(filename or "").replace("\\", "/"))
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", base).strip("._")
    return cleaned or "file"


def _sanitize_xml_tag(tag):
    """Ensure XML element names are valid (letters, digits, underscores, hyphens)."""
    cleaned = re.sub(r"[^A-Za-z0-9_-]", "_", str(tag or "item"))
    if not cleaned or not (cleaned[0].isalpha() or cleaned[0] == "_"):
        cleaned = f"field_{cleaned}"
    return cleaned


def _append_xml_value(parent, tag, value):
    """Recursively convert Python dicts/lists/primitives into XML child nodes."""
    elem = ET.SubElement(parent, _sanitize_xml_tag(tag))
    if isinstance(value, dict):
        for key, val in value.items():
            _append_xml_value(elem, key, val)
    elif isinstance(value, list):
        singular_map = {"items": "item", "ids": "id", "tokens": "token", "data": "item"}
        child_tag = singular_map.get(tag, "item")
        for entry in value:
            _append_xml_value(elem, child_tag, entry)
    elif isinstance(value, bool):
        elem.text = "true" if value else "false"
    elif value is None:
        elem.text = ""
    else:
        elem.text = str(value)


def dict_to_xml(root_tag, data):
    """Serialize a Python dictionary into pretty-printed XML text."""
    root = ET.Element(_sanitize_xml_tag(root_tag))
    if isinstance(data, dict):
        for key, val in data.items():
            _append_xml_value(root, key, val)
    else:
        _append_xml_value(root, "value", data)

    raw_xml = ET.tostring(root, encoding="utf-8")
    return minidom.parseString(raw_xml).toprettyxml(indent="  ")


def _accept_quality(accept_header, mime_type):
    """Return the quality weight (0..1) for a MIME type in an Accept header."""
    for part in accept_header.split(","):
        segments = [seg.strip().lower() for seg in part.split(";") if seg.strip()]
        if not segments:
            continue
        if segments[0] == mime_type:
            q_val = 1.0
            for param in segments[1:]:
                if param.startswith("q="):
                    try:
                        q_val = float(param[2:])
                    except ValueError:
                        q_val = 0.0
            return q_val
    return 0.0


def wants_xml_response(headers):
    """Inspect the Accept header to decide whether to return XML instead of JSON.

    - Default format is JSON (application/json).
    - Clients requesting Accept: application/xml or text/xml receive XML.
    """
    accept = headers.get("Accept", "").lower()
    if "text/html" in accept:
        return False
    has_xml = "application/xml" in accept or "text/xml" in accept
    if not has_xml:
        return False
    xml_q = max(
        _accept_quality(accept, "application/xml"),
        _accept_quality(accept, "text/xml"),
    )
    json_q = _accept_quality(accept, "application/json")
    return xml_q > json_q


def build_api_response(payload, status_code=200, accept_headers=None, extra_headers=None):
    """Build a (status_code, headers_dict, body_bytes) tuple in JSON or XML."""
    headers = dict(extra_headers or {})
    if accept_headers and wants_xml_response(accept_headers):
        body_bytes = dict_to_xml("response", payload).encode("utf-8")
        headers["Content-Type"] = "application/xml; charset=utf-8"
    else:
        body_bytes = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
    return status_code, headers, body_bytes


def success_response(message, data=None, status_code=200, accept_headers=None, extra_headers=None, **extra):
    """Build a standard structured success response (JSON or XML)."""
    payload = {"success": True, "message": message, "data": data}
    payload.update(extra)
    return build_api_response(
        payload,
        status_code=status_code,
        accept_headers=accept_headers,
        extra_headers=extra_headers,
    )


def error_response(message, status_code=400, accept_headers=None, extra_headers=None, **extra):
    """Build a standard structured error response (JSON or XML)."""
    payload = {"success": False, "message": message, "error": message, "data": None}
    payload.update(extra)
    return build_api_response(
        payload,
        status_code=status_code,
        accept_headers=accept_headers,
        extra_headers=extra_headers,
    )


def unauthorized_response(expired=False, accept_headers=None):
    """Clear invalid/expired cookie via Set-Cookie and return a 401 response."""
    message = "login time out" if expired else "Authentication required."
    clear_cookie = (
        "token=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Path=/; SameSite=Lax"
    )
    return error_response(
        message,
        status_code=401,
        accept_headers=accept_headers,
        extra_headers={"Set-Cookie": clear_cookie},
        expired=expired,
    )


def get_json_payload(raw_body):
    """Parse and validate an incoming JSON request body (Content-Type: application/json)."""
    if not raw_body or not raw_body.strip():
        return {}, None
    try:
        data = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return (
            None,
            "Invalid JSON payload. Please send valid JSON with Content-Type: application/json.",
        )
    if data is None or not isinstance(data, dict):
        return None, "JSON request payload must be a JSON object."
    return data, None


def parse_multipart_form_data(content_type, body_bytes):
    """Pure-Python parser for multipart/form-data file uploads (preserves binary bytes)."""
    match = re.search(r'boundary=(?:"([^"]+)"|([^;\s]+))', content_type, re.IGNORECASE)
    if not match:
        return {}

    boundary = (match.group(1) or match.group(2)).encode("latin-1")
    delimiter = b"--" + boundary
    files = {}

    for part in body_bytes.split(delimiter):
        if not part or part.startswith(b"--"):
            continue
        if part.startswith(b"\r\n"):
            part = part[2:]
        if part.endswith(b"\r\n"):
            part = part[:-2]

        header_blob, sep, payload_bytes = part.partition(b"\r\n\r\n")
        if not sep:
            continue

        header_text = header_blob.decode("latin-1")
        disp_match = re.search(r'name="([^"]+)"', header_text)
        if not disp_match:
            continue
        field_name = disp_match.group(1)

        file_match = re.search(r'filename="([^"]*)"', header_text)
        ct_match = re.search(r"Content-Type:\s*([^\r\n]+)", header_text, re.IGNORECASE)
        if file_match is not None:
            files[field_name] = {
                "filename": file_match.group(1),
                "content_type": ct_match.group(1).strip() if ct_match else "application/octet-stream",
                "data": payload_bytes,
            }

    return files


def build_search_filter(search):
    """Build SQL WHERE clause and parameters for single or comma-separated search."""
    if not search:
        return "", ()
    terms = [part.strip() for part in search.split(",") if part.strip()]
    patterns = [f"%{term}%" for term in terms]
    return "WHERE name ILIKE ANY(%s) OR CAST(id AS TEXT) = ANY(%s)", (patterns, terms)


def build_items_filter(query_args):
    """Build SQL WHERE clause for query parameters: search, id, name, price, quantity."""
    search = query_args.get("search", "").strip()
    id_param = query_args.get("id", "").strip()
    name_param = query_args.get("name", "").strip()
    price_param = query_args.get("price", "").strip()
    quantity_param = query_args.get("quantity", "").strip()

    if not any([id_param, name_param, price_param, quantity_param]):
        where_sql, where_params = build_search_filter(search)
        return where_sql, where_params, None

    conditions = []
    params = []

    if search:
        terms = [part.strip() for part in search.split(",") if part.strip()]
        patterns = [f"%{term}%" for term in terms]
        conditions.append("(name ILIKE ANY(%s) OR CAST(id AS TEXT) = ANY(%s))")
        params.extend([patterns, terms])

    if id_param:
        try:
            item_id = int(id_param)
        except ValueError:
            return None, None, "Query parameter 'id' must be a valid whole number."
        conditions.append("id = %s")
        params.append(item_id)

    if name_param:
        conditions.append("name ILIKE %s")
        params.append(f"%{name_param}%")

    if price_param:
        try:
            price_val = float(price_param)
        except ValueError:
            return None, None, "Query parameter 'price' must be a valid number."
        if not math.isfinite(price_val) or price_val < 0:
            return None, None, "Query parameter 'price' must be a non-negative number."
        conditions.append("price = %s")
        params.append(price_val)

    if quantity_param:
        try:
            qty_val = int(quantity_param)
        except ValueError:
            return None, None, "Query parameter 'quantity' must be a valid whole number."
        if qty_val < 0:
            return None, None, "Query parameter 'quantity' must be a non-negative whole number."
        conditions.append("quantity = %s")
        params.append(qty_val)

    return "WHERE " + " AND ".join(conditions), tuple(params), None


def validate_item_fields(name_val, price_val, quantity_val, label=None):
    """Validate and normalize (name, price, quantity) for single or bulk imports."""
    prefix = f"{label}: " if label else ""
    name = "" if name_val is None else str(name_val).strip()
    if not name:
        raise ValueError(f"{prefix}Item name is required.")

    if isinstance(price_val, bool) or isinstance(quantity_val, bool):
        raise ValueError(f"{prefix}Price and quantity must be valid numbers.")

    try:
        price = float(price_val)
    except (TypeError, ValueError):
        raise ValueError(f"{prefix}Price and quantity must be valid numbers.")

    if not math.isfinite(price):
        raise ValueError(f"{prefix}Price must be a finite number.")

    if isinstance(quantity_val, float):
        if not math.isfinite(quantity_val) or not quantity_val.is_integer():
            raise ValueError(f"{prefix}Quantity must be a whole number.")
        quantity = int(quantity_val)
    else:
        try:
            quantity = int(quantity_val)
        except (TypeError, ValueError):
            raise ValueError(f"{prefix}Price and quantity must be valid numbers.")

    if price < 0 or quantity < 0:
        raise ValueError(f"{prefix}Price and quantity cannot be negative.")

    return (name, price, quantity)


def parse_json_upload(file_bytes):
    """Parse an uploaded .json file into validated (name, price, quantity) tuples."""
    data = json.loads(file_bytes.decode("utf-8"))
    if isinstance(data, dict) and "items" in data:
        data = data["items"]

    if not isinstance(data, list) or len(data) == 0:
        raise ValueError("JSON file must contain a non-empty list of items.")

    rows_to_insert = []
    for index, entry in enumerate(data, start=1):
        if not isinstance(entry, dict):
            raise ValueError(f"Item {index}: Each entry must be a JSON object.")

        lowered = {str(k).strip().lower(): v for k, v in entry.items()}
        name_val = lowered.get("name") or lowered.get("item name") or lowered.get("item_name")
        price_val = lowered.get("price")
        qty_val = lowered.get("quantity") if "quantity" in lowered else lowered.get("qty")
        rows_to_insert.append(
            validate_item_fields(name_val, price_val, qty_val, label=f"Item {index}")
        )

    return rows_to_insert


def parse_spreadsheet_rows(raw_rows):
    """Parse rows from .xlsx or .xls into validated (name, price, quantity) tuples."""
    non_empty = [
        (row_idx, list(row))
        for row_idx, row in enumerate(raw_rows, start=1)
        if any(cell is not None and str(cell).strip() != "" for cell in row)
    ]
    if not non_empty:
        raise ValueError("Spreadsheet has no item rows.")

    _, first_row = non_empty[0]
    header_names = [
        "" if cell is None else str(cell).strip().lower() for cell in first_row
    ]

    name_col = next((i for i, h in enumerate(header_names) if h in ("name", "item name", "item_name")), None)
    price_col = next((i for i, h in enumerate(header_names) if h == "price"), None)
    qty_col = next((i for i, h in enumerate(header_names) if h in ("quantity", "qty")), None)

    if name_col is not None and price_col is not None and qty_col is not None:
        data_rows = non_empty[1:]
    else:
        name_col, price_col, qty_col = 0, 1, 2
        data_rows = non_empty

    if not data_rows:
        raise ValueError("Spreadsheet has a header row but no item rows.")

    rows_to_insert = []
    for row_idx, row in data_rows:
        if len(row) <= max(name_col, price_col, qty_col):
            raise ValueError(f"Row {row_idx}: Missing required columns (name, price, quantity).")
        rows_to_insert.append(
            validate_item_fields(
                row[name_col],
                row[price_col],
                row[qty_col],
                label=f"Row {row_idx}",
            )
        )

    return rows_to_insert


def parse_uploaded_items(filename, file_bytes):
    """Dispatch uploaded file parsing by extension (.json, .xlsx, .xls)."""
    ext = os.path.splitext(filename.lower())[1]
    if ext == ".json":
        return parse_json_upload(file_bytes)
    if ext == ".xlsx":
        wb = openpyxl.load_workbook(BytesIO(file_bytes), data_only=True)
        ws = wb.active
        return parse_spreadsheet_rows(ws.iter_rows(values_only=True))
    if ext == ".xls":
        wb = xlrd.open_workbook(file_contents=file_bytes)
        sheet = wb.sheet_by_index(0)
        rows = [sheet.row_values(r) for r in range(sheet.nrows)]
        return parse_spreadsheet_rows(rows)
    raise ValueError("Unsupported file type. Please upload a .json, .xlsx, or .xls file.")


def serve_safe_file(directory, relative_path):
    """Read a file safely within directory (prevents path traversal)."""
    clean_rel = unquote(relative_path).lstrip("/\\")
    base_real = os.path.realpath(directory)
    target_real = os.path.realpath(os.path.join(base_real, clean_rel))

    if target_real != base_real and not target_real.startswith(base_real + os.sep):
        return None
    if not os.path.isfile(target_real):
        return None

    with open(target_real, "rb") as f:
        data = f.read()

    ctype, _ = mimetypes.guess_type(target_real)
    if target_real.endswith(".js"):
        ctype = "application/javascript; charset=utf-8"
    elif target_real.endswith(".css"):
        ctype = "text/css; charset=utf-8"
    elif target_real.endswith(".html"):
        ctype = "text/html; charset=utf-8"
    elif target_real.endswith((".yaml", ".yml")):
        ctype = "application/yaml; charset=utf-8"
    elif target_real.endswith(".pdf"):
        ctype = "application/pdf"
    elif not ctype:
        ctype = "application/octet-stream"

    return 200, {"Content-Type": ctype}, data


# ---- Route Handlers ----

def handle_me(headers):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    profile = {
        "user_id": current_user.get("user_id", current_user["username"]),
        "id": current_user.get("user_id", current_user["username"]),
        "username": current_user["username"],
        "role": current_user["role"],
    }
    if current_user.get("email"):
        profile["email"] = current_user["email"]

    return build_api_response(
        profile,
        status_code=200,
        accept_headers=headers,
    )


def handle_register(headers, raw_body):
    """Register a new user account with bcrypt password hashing and unique email enforcement."""
    data, payload_error = get_json_payload(raw_body)
    if payload_error:
        return error_response(payload_error, 400, accept_headers=headers)

    username = str(data.get("username", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if len(username) < 2 or len(username) > 40:
        return error_response(
            "Username must be between 2 and 40 characters.",
            400,
            accept_headers=headers,
        )
    if not EMAIL_PATTERN.match(email):
        return error_response(
            "Please enter a valid email address.",
            400,
            accept_headers=headers,
        )
    if len(password) < 6:
        return error_response(
            "Password must be at least 6 characters long.",
            400,
            accept_headers=headers,
        )

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM users WHERE LOWER(email) = LOWER(%s)",
                (email,),
            )
            if cur.fetchone():
                return error_response(
                    "An account with this email already exists.",
                    409,
                    accept_headers=headers,
                )

            password_hash = hash_user_password(password)
            created_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
            cur.execute(
                """
                INSERT INTO users (username, email, password_hash, role, created_at)
                VALUES (%s, %s, %s, %s, %s)
                RETURNING id, username, email, role, created_at
                """,
                (username, email, password_hash, "User", created_at),
            )
            created_user = cur.fetchone()
        conn.commit()

    return success_response(
        "Account registered successfully.",
        data=created_user,
        status_code=201,
        accept_headers=headers,
    )


def handle_login(headers, raw_body):
    data, payload_error = get_json_payload(raw_body)
    if payload_error:
        return error_response(payload_error, 400, accept_headers=headers)

    email = str(data.get("email", "")).strip().lower()
    username = str(data.get("username", "")).strip()
    password = str(data.get("password", ""))
    include_token = bool(data.get("include_token"))

    lookup_email = email or (username.lower() if "@" in username else "")
    if lookup_email:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT id, username, email, password_hash, role, created_at
                    FROM users
                    WHERE LOWER(email) = LOWER(%s)
                    """,
                    (lookup_email,),
                )
                user_row = cur.fetchone()

        if not user_row or not verify_user_password(password, user_row["password_hash"]):
            return error_response("Invalid email or password.", 401, accept_headers=headers)

        token = create_token(
            user_row["username"],
            user_row["role"],
            user_id=user_row["id"],
            email=user_row["email"],
        )
        save_issued_token(user_row["username"], user_row["role"], token)
        cookie_header = build_auth_cookie(token, headers=headers)
        return build_api_response(
            {
                "id": user_row["id"],
                "user_id": user_row["id"],
                "username": user_row["username"],
                "email": user_row["email"],
                "role": user_row["role"],
                "token": token,
            },
            status_code=200,
            accept_headers=headers,
            extra_headers={"Set-Cookie": cookie_header},
        )

    user = USERS.get(username)
    if not user or user["password"] != password:
        return error_response("Invalid username or password.", 401, accept_headers=headers)

    token = create_token(username, user["role"])
    save_issued_token(username, user["role"], token)

    # Set-Cookie header instructs the browser to store the HTTP-only JWT cookie
    cookie_header = build_auth_cookie(token, headers=headers)
    body = {"username": username, "role": user["role"]}
    if include_token:
        body["token"] = token
    return build_api_response(
        body,
        status_code=200,
        accept_headers=headers,
        extra_headers={"Set-Cookie": cookie_header},
    )


def handle_logout(headers):
    token = get_raw_token(headers)
    if token:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE jwt_tokens SET status = %s WHERE token = %s",
                    ("Logged Out", token),
                )
            conn.commit()

    clear_cookie = build_auth_cookie("", headers=headers, clear=True)
    return build_api_response(
        {"message": "You have been logged out."},
        status_code=200,
        accept_headers=headers,
        extra_headers={"Set-Cookie": clear_cookie},
    )


def handle_jwt_tokens(headers):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] != "Admin":
        return error_response(
            "Access Denied: Only Admin can view JWT tokens.",
            403,
            accept_headers=headers,
        )

    raw_token = get_raw_token(headers)
    token_header = jwt.get_unverified_header(raw_token) if raw_token else {}

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, username, role, token, issued_at, expires_at, status
                FROM jwt_tokens
                ORDER BY id DESC
                """
            )
            tokens = cur.fetchall()

    now_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    for row in tokens:
        if row["status"] == "Active" and now_utc > row["expires_at"]:
            row["status"] = "Expired"

    return build_api_response(
        {
            "raw_token": raw_token,
            "header": token_header,
            "payload": current_user,
            "tokens": tokens,
        },
        status_code=200,
        accept_headers=headers,
    )


def handle_get_items(headers, query_args):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response(
            "Access Denied: Inventory role required.",
            403,
            accept_headers=headers,
        )

    where_sql, where_params, filter_error = build_items_filter(query_args)
    if filter_error:
        return error_response(filter_error, 400, accept_headers=headers)

    try:
        page = int(query_args.get("page", "1"))
    except ValueError:
        page = 1
    try:
        per_page = int(query_args.get("per_page", "10"))
    except ValueError:
        per_page = 10

    sort_by = query_args.get("sort_by", "id").strip().lower()
    sort_dir = query_args.get("sort_dir", "asc").strip().lower()

    if sort_by not in SORT_COLUMNS:
        sort_by = "id"
    if sort_dir not in SORT_DIRECTIONS:
        sort_dir = "asc"

    if page < 1:
        page = 1
    if per_page < 1:
        per_page = 10
    per_page = min(per_page, 100)

    order_sql = f"{SORT_COLUMNS[sort_by]} {SORT_DIRECTIONS[sort_dir]}, id ASC"

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(f"SELECT COUNT(*) AS total FROM items {where_sql}", where_params)
            total = cur.fetchone()["total"]
            total_pages = max(1, math.ceil(total / per_page))
            if page > total_pages:
                page = total_pages
            offset = (page - 1) * per_page

            cur.execute(
                f"""
                SELECT id, name, price, quantity
                FROM items
                {where_sql}
                ORDER BY {order_sql}
                LIMIT %s OFFSET %s
                """,
                where_params + (per_page, offset),
            )
            items = cur.fetchall()

    return success_response(
        f"Retrieved {len(items)} item(s).",
        data=items,
        status_code=200,
        accept_headers=headers,
        items=items,
        page=page,
        per_page=per_page,
        total=total,
        total_pages=total_pages,
        sort_by=sort_by,
        sort_dir=sort_dir,
    )


def handle_get_single_item(headers, item_id):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response(
            "Access Denied: Inventory role required.",
            403,
            accept_headers=headers,
        )

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, name, price, quantity FROM items WHERE id = %s",
                (item_id,),
            )
            item = cur.fetchone()

    if not item:
        return error_response("Item not found.", 404, accept_headers=headers)

    return success_response("Item retrieved.", data=item, status_code=200, accept_headers=headers)


def handle_get_item_ids(headers, query_args):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] != "Admin":
        return error_response(
            "Access Denied: Only Admin can select all items.",
            403,
            accept_headers=headers,
        )

    search = query_args.get("search", "").strip()
    where_sql, where_params = build_search_filter(search)

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(f"SELECT id FROM items {where_sql} ORDER BY id", where_params)
            ids = [row["id"] for row in cur.fetchall()]

    return build_api_response({"ids": ids}, status_code=200, accept_headers=headers)


def handle_add_item(headers, raw_body):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] not in ("Admin", "Guest"):
        return error_response(
            "Access Denied: You only have permission to view items.",
            403,
            accept_headers=headers,
        )

    data, payload_error = get_json_payload(raw_body)
    if payload_error:
        return error_response(payload_error, 400, accept_headers=headers)

    name = str(data.get("name", "")).strip()
    if not name:
        return error_response("Item name is required.", 400, accept_headers=headers)

    if isinstance(data.get("price"), bool) or isinstance(data.get("quantity"), bool):
        return error_response(
            "Please enter a valid number for price and quantity.",
            400,
            accept_headers=headers,
        )

    try:
        price = float(data.get("price"))
        quantity = int(data.get("quantity"))
    except (TypeError, ValueError):
        return error_response(
            "Please enter a valid number for price and quantity.",
            400,
            accept_headers=headers,
        )

    if not math.isfinite(price) or price < 0 or quantity < 0:
        return error_response("Price and quantity cannot be negative.", 400, accept_headers=headers)

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO items (name, price, quantity) VALUES (%s, %s, %s) RETURNING id, name, price, quantity",
                (name, price, quantity),
            )
            created_item = cur.fetchone()
        conn.commit()

    return success_response("Item added.", data=created_item, status_code=201, accept_headers=headers)


def handle_bulk_add_items(headers, raw_body):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] not in ("Admin", "Guest"):
        return error_response(
            "Access Denied: You only have permission to view items.",
            403,
            accept_headers=headers,
        )

    data, payload_error = get_json_payload(raw_body)
    if payload_error:
        return error_response(payload_error, 400, accept_headers=headers)

    raw_lines = str(data.get("items_text", ""))
    rows_to_insert = []

    for line_number, line in enumerate(raw_lines.splitlines(), start=1):
        stripped = line.strip()
        if not stripped:
            continue

        parts = [part.strip() for part in stripped.split(",")]
        if len(parts) != 3:
            return error_response(
                f"Line {line_number}: Use the format 'Item Name, Price, Quantity'.",
                400,
                accept_headers=headers,
            )

        try:
            rows_to_insert.append(
                validate_item_fields(parts[0], parts[1], parts[2], label=f"Line {line_number}")
            )
        except ValueError as exc:
            return error_response(str(exc), 400, accept_headers=headers)

    if not rows_to_insert:
        return error_response("Please enter at least one item.", 400, accept_headers=headers)

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO items (name, price, quantity) VALUES (%s, %s, %s)",
                rows_to_insert,
            )
        conn.commit()

    return success_response(
        f"Added {len(rows_to_insert)} item(s).",
        data={"count": len(rows_to_insert)},
        status_code=201,
        accept_headers=headers,
    )


def handle_bulk_upload_items(headers, raw_body):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] not in ("Admin", "Guest"):
        return error_response(
            "Access Denied: You only have permission to view items.",
            403,
            accept_headers=headers,
        )

    files = parse_multipart_form_data(headers.get("Content-Type", ""), raw_body)
    uploaded_file = files.get("file")
    if not uploaded_file or not uploaded_file.get("filename"):
        return error_response(
            "Please choose a .json, .xlsx, or .xls file to upload.",
            400,
            accept_headers=headers,
        )

    try:
        file_bytes = uploaded_file["data"]
        rows_to_insert = parse_uploaded_items(uploaded_file["filename"], file_bytes)
    except (
        ValueError,
        UnicodeDecodeError,
        json.JSONDecodeError,
        zipfile.BadZipFile,
        xlrd.biffh.XLRDError,
        OSError,
    ) as exc:
        return error_response(f"Could not import file: {exc}", 400, accept_headers=headers)

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO items (name, price, quantity) VALUES (%s, %s, %s)",
                rows_to_insert,
            )
        conn.commit()

    return success_response(
        f"Uploaded {len(rows_to_insert)} item(s) from {uploaded_file['filename']}.",
        data={"count": len(rows_to_insert), "filename": uploaded_file["filename"]},
        status_code=201,
        accept_headers=headers,
    )


def handle_bulk_template(headers):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] not in ("Admin", "Guest"):
        return error_response(
            "Access Denied: You only have permission to view items.",
            403,
            accept_headers=headers,
        )

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Items"
    ws.append(["Item Name", "Price", "Quantity"])
    ws.append(["HDMI Cable", 12.50, 25])
    ws.append(["Laptop Stand", 34.99, 10])

    stream = BytesIO()
    wb.save(stream)
    return (
        200,
        {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": 'attachment; filename="inventory_template.xlsx"',
        },
        stream.getvalue(),
    )


def handle_edit_item(headers, raw_body, item_id):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] != "Admin":
        return error_response("Access Denied: Only Admin can edit items.", 403, accept_headers=headers)

    data, payload_error = get_json_payload(raw_body)
    if payload_error:
        return error_response(payload_error, 400, accept_headers=headers)

    name = str(data.get("name", "")).strip()
    if not name:
        return error_response("Item name is required.", 400, accept_headers=headers)

    if isinstance(data.get("price"), bool) or isinstance(data.get("quantity"), bool):
        return error_response(
            "Please enter a valid number for price and quantity.",
            400,
            accept_headers=headers,
        )

    try:
        price = float(data.get("price"))
        quantity = int(data.get("quantity"))
    except (TypeError, ValueError):
        return error_response(
            "Please enter a valid number for price and quantity.",
            400,
            accept_headers=headers,
        )

    if not math.isfinite(price) or price < 0 or quantity < 0:
        return error_response("Price and quantity cannot be negative.", 400, accept_headers=headers)

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE items SET name = %s, price = %s, quantity = %s WHERE id = %s RETURNING id, name, price, quantity",
                (name, price, quantity, item_id),
            )
            updated_item = cur.fetchone()
            updated_count = cur.rowcount
        conn.commit()

    if updated_count == 0 or not updated_item:
        return error_response("Item not found.", 404, accept_headers=headers)

    return success_response("Item updated.", data=updated_item, status_code=200, accept_headers=headers)


def handle_patch_item(headers, raw_body, item_id):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] != "Admin":
        return error_response("Access Denied: Only Admin can edit items.", 403, accept_headers=headers)

    data, payload_error = get_json_payload(raw_body)
    if payload_error:
        return error_response(payload_error, 400, accept_headers=headers)

    updates = []
    params = []

    if "name" in data:
        name = str(data.get("name", "")).strip()
        if not name:
            return error_response("Item name cannot be empty.", 400, accept_headers=headers)
        updates.append("name = %s")
        params.append(name)

    if "price" in data:
        if isinstance(data.get("price"), bool):
            return error_response("Price must be a valid number.", 400, accept_headers=headers)
        try:
            price = float(data.get("price"))
        except (TypeError, ValueError):
            return error_response("Price must be a valid number.", 400, accept_headers=headers)
        if not math.isfinite(price) or price < 0:
            return error_response("Price cannot be negative.", 400, accept_headers=headers)
        updates.append("price = %s")
        params.append(price)

    if "quantity" in data:
        if isinstance(data.get("quantity"), bool):
            return error_response("Quantity must be a valid whole number.", 400, accept_headers=headers)
        try:
            quantity = int(data.get("quantity"))
        except (TypeError, ValueError):
            return error_response("Quantity must be a valid whole number.", 400, accept_headers=headers)
        if quantity < 0:
            return error_response("Quantity cannot be negative.", 400, accept_headers=headers)
        updates.append("quantity = %s")
        params.append(quantity)

    if not updates:
        return error_response(
            "Provide at least one field to update (name, price, or quantity).",
            400,
            accept_headers=headers,
        )

    params.append(item_id)
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"UPDATE items SET {', '.join(updates)} WHERE id = %s RETURNING id, name, price, quantity",
                tuple(params),
            )
            updated_item = cur.fetchone()
            updated_count = cur.rowcount
        conn.commit()

    if updated_count == 0 or not updated_item:
        return error_response("Item not found.", 404, accept_headers=headers)

    return success_response(
        "Item partially updated.",
        data=updated_item,
        status_code=200,
        accept_headers=headers,
    )


def handle_delete_item(headers, item_id):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] != "Admin":
        return error_response("Access Denied: Only Admin can delete items.", 403, accept_headers=headers)

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM items WHERE id = %s", (item_id,))
            deleted_count = cur.rowcount
        conn.commit()

    if deleted_count == 0:
        return error_response("Item not found.", 404, accept_headers=headers)

    return success_response(
        "Item deleted.",
        data={"id": item_id},
        status_code=200,
        accept_headers=headers,
    )


def handle_bulk_action(headers, raw_body):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] != "Admin":
        return error_response(
            "Access Denied: Only Admin can perform bulk updates or deletes.",
            403,
            accept_headers=headers,
        )

    data, payload_error = get_json_payload(raw_body)
    if payload_error:
        return error_response(payload_error, 400, accept_headers=headers)

    raw_ids = data.get("item_ids", [])
    item_ids = [int(x) for x in raw_ids if str(x).isdigit()]
    action = str(data.get("action", ""))

    if not item_ids:
        return error_response("Please select at least one item.", 400, accept_headers=headers)

    if action == "delete":
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM items WHERE id = ANY(%s)", (item_ids,))
                deleted_count = cur.rowcount
            conn.commit()
        return success_response(f"Deleted {deleted_count} item(s).", accept_headers=headers)

    if action == "update_quantity":
        try:
            new_quantity = int(data.get("new_quantity"))
        except (TypeError, ValueError):
            return error_response(
                "Please enter a valid whole number for quantity.",
                400,
                accept_headers=headers,
            )

        if new_quantity < 0:
            return error_response("Quantity cannot be negative.", 400, accept_headers=headers)

        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE items SET quantity = %s WHERE id = ANY(%s)",
                    (new_quantity, item_ids),
                )
                updated_count = cur.rowcount
            conn.commit()
        return success_response(
            f"Updated quantity for {updated_count} item(s).",
            accept_headers=headers,
        )

    return error_response("Invalid bulk action.", 400, accept_headers=headers)


def handle_upload_image(headers, raw_body):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    if current_user["role"] not in ("Admin", "Guest"):
        return error_response(
            "Access Denied: You only have permission to view items.",
            403,
            accept_headers=headers,
        )

    files = parse_multipart_form_data(headers.get("Content-Type", ""), raw_body)
    uploaded_file = files.get("file") or files.get("image")
    if not uploaded_file or not uploaded_file.get("filename"):
        return error_response("Please select an image file to upload.", 400, accept_headers=headers)

    safe_original = safe_filename(uploaded_file["filename"])
    ext = os.path.splitext(safe_original.lower())[1]
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        allowed_list = ", ".join(sorted(ALLOWED_IMAGE_EXTENSIONS))
        return error_response(
            f"Unsupported image type '{ext or 'unknown'}'. Allowed: {allowed_list}.",
            400,
            accept_headers=headers,
        )

    # Read raw binary bytes buffer and validate its size before saving
    file_buffer = uploaded_file["data"]
    file_size = len(file_buffer)

    if file_size == 0:
        return error_response("Uploaded file buffer is empty.", 400, accept_headers=headers)

    if file_size > MAX_IMAGE_SIZE_BYTES:
        max_mb = MAX_IMAGE_SIZE_BYTES // (1024 * 1024)
        return error_response(f"Image size exceeds the {max_mb} MB limit.", 400, accept_headers=headers)

    os.makedirs(UPLOAD_FOLDER, exist_ok=True)
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S_%f")
    stored_filename = f"{timestamp}_{safe_original}"
    save_path = os.path.join(UPLOAD_FOLDER, stored_filename)

    # Write the binary buffer to disk in binary write mode ('wb')
    with open(save_path, "wb") as disk_file:
        disk_file.write(file_buffer)

    return success_response(
        "Image uploaded successfully using binary file buffer.",
        data={
            "filename": stored_filename,
            "original_filename": safe_original,
            "size_bytes": file_size,
            "content_type": uploaded_file.get("content_type") or "application/octet-stream",
            "url": f"/uploads/{stored_filename}",
        },
        status_code=201,
        accept_headers=headers,
    )


def handle_list_uploads(headers):
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response(
            "Access Denied: Inventory role required.",
            403,
            accept_headers=headers,
        )

    if not os.path.isdir(UPLOAD_FOLDER):
        return success_response("No uploaded images yet.", data=[], accept_headers=headers)

    files = []
    for entry in sorted(os.listdir(UPLOAD_FOLDER), reverse=True):
        full_path = os.path.join(UPLOAD_FOLDER, entry)
        if os.path.isfile(full_path):
            files.append(
                {
                    "filename": entry,
                    "size_bytes": os.path.getsize(full_path),
                    "url": f"/uploads/{entry}",
                }
            )
    return success_response(
        f"Found {len(files)} uploaded image(s).",
        data=files,
        accept_headers=headers,
    )


def handle_pdf_extract(headers, raw_body):
    """Validate an uploaded PDF (type, 5 MB limit, %PDF- header) and extract text & data."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response(
            "Access Denied: Inventory role required.",
            403,
            accept_headers=headers,
        )

    files = parse_multipart_form_data(headers.get("Content-Type", ""), raw_body)
    uploaded_file = files.get("file") or files.get("pdf")
    if not uploaded_file or not uploaded_file.get("filename"):
        return error_response("Please select a PDF file (.pdf) to extract.", 400, accept_headers=headers)

    safe_original = safe_filename(uploaded_file["filename"])
    ext = os.path.splitext(safe_original.lower())[1]
    if ext != ".pdf":
        return error_response(
            f"Unsupported file type '{ext or 'unknown'}'. Only .pdf files are allowed.",
            400,
            accept_headers=headers,
        )

    part_ct = (uploaded_file.get("content_type") or "").split(";")[0].strip().lower()
    if part_ct and part_ct not in ("application/pdf", "application/x-pdf", "application/octet-stream"):
        return error_response(
            f"Invalid MIME type '{part_ct}'. Expected application/pdf.",
            400,
            accept_headers=headers,
        )

    file_buffer = uploaded_file["data"]
    file_size = len(file_buffer)

    if file_size == 0:
        return error_response("Uploaded PDF file is empty.", 400, accept_headers=headers)

    if file_size > MAX_PDF_SIZE_BYTES:
        return error_response("PDF file exceeds the 5 MB size limit.", 400, accept_headers=headers)

    # Standard PDF signature check (first 1024 bytes must contain %PDF-)
    if b"%PDF-" not in file_buffer[:1024]:
        return error_response(
            "Invalid PDF signature. File content does not start with %PDF-.",
            400,
            accept_headers=headers,
        )

    # Check for duplicate PDF by (filename + size) or SHA-256 content hash before saving
    content_hash = hashlib.sha256(file_buffer).hexdigest()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, filename, stored_filename, size_bytes, content_hash, uploaded_by, uploaded_at, extracted_json
                FROM uploaded_pdfs
                WHERE (LOWER(filename) = LOWER(%s) AND size_bytes = %s)
                   OR (content_hash <> '' AND content_hash = %s)
                ORDER BY id DESC
                LIMIT 1
                """,
                (safe_original, file_size, content_hash),
            )
            existing_row = cur.fetchone()

    if existing_row:
        try:
            existing_extracted = json.loads(existing_row.get("extracted_json") or "{}")
        except json.JSONDecodeError:
            existing_extracted = {}
        existing_data = {
            **existing_extracted,
            "id": existing_row["id"],
            "filename": existing_row["filename"],
            "stored_filename": existing_row["stored_filename"],
            "size_bytes": existing_row["size_bytes"],
            "content_hash": existing_row.get("content_hash", ""),
            "uploaded_by": existing_row["uploaded_by"],
            "uploaded_at": existing_row["uploaded_at"],
            "preview_url": f"/uploads/pdfs/{existing_row['stored_filename']}",
        }
        return error_response(
            f'Duplicate PDF skipped: "{existing_row["filename"]}" is already in Uploaded PDFs.',
            status_code=409,
            accept_headers=headers,
            duplicate=True,
            existing=existing_data,
        )

    try:
        reader = PdfReader(BytesIO(file_buffer))
        if reader.is_encrypted:
            return error_response(
                "Encrypted or password-protected PDF files are not supported.",
                400,
                accept_headers=headers,
            )

        raw_meta = reader.metadata or {}
        metadata = {
            "title": str(raw_meta.get("/Title") or "").strip(),
            "author": str(raw_meta.get("/Author") or "").strip(),
            "subject": str(raw_meta.get("/Subject") or "").strip(),
            "creator": str(raw_meta.get("/Creator") or "").strip(),
            "producer": str(raw_meta.get("/Producer") or "").strip(),
        }
        metadata = {k: v for k, v in metadata.items() if v}

        pages = []
        all_lines = []
        key_values = []

        for page_index, page in enumerate(reader.pages, start=1):
            page_text = (page.extract_text() or "").strip()
            page_lines = [line.strip() for line in page_text.splitlines() if line.strip()]
            all_lines.extend(page_lines)

            for line in page_lines:
                kv_match = re.match(r"^([A-Za-z0-9 _/.-]{2,40}):\s+(.+)$", line)
                if kv_match:
                    key_values.append(
                        {
                            "page": page_index,
                            "key": kv_match.group(1).strip(),
                            "value": kv_match.group(2).strip(),
                        }
                    )

            pages.append(
                {
                    "page": page_index,
                    "char_count": len(page_text),
                    "line_count": len(page_lines),
                    "text": page_text,
                }
            )
    except (PdfReadError, Exception) as exc:
        return error_response(f"Could not read PDF file: {exc}", 400, accept_headers=headers)

    full_text = "\n\n".join(p["text"] for p in pages if p["text"]).strip()
    word_count = len(full_text.split()) if full_text else 0

    pdf_folder = os.path.join(UPLOAD_FOLDER, "pdfs")
    os.makedirs(pdf_folder, exist_ok=True)
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S_%f")
    stored_filename = f"{timestamp}_{safe_original}"
    save_path = os.path.join(pdf_folder, stored_filename)
    with open(save_path, "wb") as disk_file:
        disk_file.write(file_buffer)

    uploaded_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    extracted_payload = {
        "filename": safe_original,
        "size_bytes": file_size,
        "page_count": len(pages),
        "word_count": word_count,
        "char_count": len(full_text),
        "metadata": metadata,
        "key_values": key_values,
        "lines": all_lines,
        "pages": pages,
        "full_text": full_text,
    }

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO uploaded_pdfs (filename, stored_filename, size_bytes, content_hash, uploaded_by, uploaded_at, extracted_json)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                RETURNING id, filename, stored_filename, size_bytes, uploaded_by, uploaded_at
                """,
                (
                    safe_original,
                    stored_filename,
                    file_size,
                    content_hash,
                    current_user["username"],
                    uploaded_at,
                    json.dumps(extracted_payload),
                ),
            )
            saved_row = cur.fetchone()
        conn.commit()

    response_data = {
        **extracted_payload,
        "id": saved_row["id"],
        "stored_filename": stored_filename,
        "uploaded_by": saved_row["uploaded_by"],
        "uploaded_at": saved_row["uploaded_at"],
        "preview_url": f"/uploads/pdfs/{stored_filename}",
    }

    return success_response(
        f"Extracted text and data from {len(pages)} PDF page(s).",
        data=response_data,
        status_code=200,
        accept_headers=headers,
    )


def handle_list_pdfs(headers):
    """List all uploaded PDFs with filename, file size, upload timestamp, and preview URL."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response(
            "Access Denied: Inventory role required.",
            403,
            accept_headers=headers,
        )

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, filename, stored_filename, size_bytes, uploaded_by, uploaded_at, extracted_json
                FROM uploaded_pdfs
                ORDER BY id DESC
                """
            )
            rows = cur.fetchall()

    history = []
    for row in rows:
        try:
            parsed_ext = json.loads(row.get("extracted_json") or "{}")
        except json.JSONDecodeError:
            parsed_ext = {}
        history.append(
            {
                "id": row["id"],
                "filename": row["filename"],
                "stored_filename": row["stored_filename"],
                "size_bytes": row["size_bytes"],
                "uploaded_by": row["uploaded_by"],
                "uploaded_at": row["uploaded_at"],
                "page_count": parsed_ext.get("page_count", 0),
                "word_count": parsed_ext.get("word_count", 0),
                "preview_url": f"/uploads/pdfs/{row['stored_filename']}",
            }
        )

    return success_response(
        f"Found {len(history)} uploaded PDF(s).",
        data=history,
        accept_headers=headers,
    )


def handle_get_pdf(headers, pdf_id):
    """Fetch a single uploaded PDF record along with its extracted text/data and preview URL."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response(
            "Access Denied: Inventory role required.",
            403,
            accept_headers=headers,
        )

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, filename, stored_filename, size_bytes, uploaded_by, uploaded_at, extracted_json
                FROM uploaded_pdfs
                WHERE id = %s
                """,
                (pdf_id,),
            )
            row = cur.fetchone()

    if not row:
        return error_response("Uploaded PDF not found.", 404, accept_headers=headers)

    try:
        extracted = json.loads(row.get("extracted_json") or "{}")
    except json.JSONDecodeError:
        extracted = {}

    data = {
        **extracted,
        "id": row["id"],
        "filename": row["filename"],
        "stored_filename": row["stored_filename"],
        "size_bytes": row["size_bytes"],
        "uploaded_by": row["uploaded_by"],
        "uploaded_at": row["uploaded_at"],
        "preview_url": f"/uploads/pdfs/{row['stored_filename']}",
    }
    return success_response("PDF retrieved.", data=data, status_code=200, accept_headers=headers)


# ---- Live Group Chat (PostgreSQL + RFC 6455 WebSocket) ----

WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_CHAT_MESSAGE_LENGTH = 1000


def ws_encode_frame(payload_bytes, opcode=0x1):
    """Encode an unmasked server-to-client RFC 6455 WebSocket frame."""
    header = bytearray([0x80 | (opcode & 0x0F)])
    length = len(payload_bytes)
    if length < 126:
        header.append(length)
    elif length <= 0xFFFF:
        header.append(126)
        header.extend(struct.pack("!H", length))
    else:
        header.append(127)
        header.extend(struct.pack("!Q", length))
    return bytes(header) + payload_bytes


def _recv_exact(rfile, count):
    """Read exactly `count` bytes from rfile, returning None on EOF."""
    chunks = []
    remaining = count
    while remaining > 0:
        chunk = rfile.read(remaining)
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def ws_read_frame(rfile):
    """Read and unmask a complete RFC 6455 WebSocket message (handling fragmentation)."""
    accumulated = bytearray()
    message_opcode = None

    while True:
        first_two = _recv_exact(rfile, 2)
        if not first_two:
            return None, b""
        b1, b2 = first_two[0], first_two[1]
        fin = bool(b1 & 0x80)
        opcode = b1 & 0x0F
        masked = bool(b2 & 0x80)
        length = b2 & 0x7F

        if length == 126:
            ext = _recv_exact(rfile, 2)
            if not ext:
                return None, b""
            length = struct.unpack("!H", ext)[0]
        elif length == 127:
            ext = _recv_exact(rfile, 8)
            if not ext:
                return None, b""
            length = struct.unpack("!Q", ext)[0]

        if length > 1024 * 1024:
            return 0x8, b""

        mask_key = _recv_exact(rfile, 4) if masked else None
        if masked and not mask_key:
            return None, b""

        raw_payload = _recv_exact(rfile, length) if length > 0 else b""
        if raw_payload is None:
            return None, b""

        if masked and mask_key:
            payload = bytes(b ^ mask_key[i % 4] for i, b in enumerate(raw_payload))
        else:
            payload = raw_payload

        # Control frames (Close=0x8, Ping=0x9, Pong=0xA) are never fragmented
        if opcode >= 0x8:
            return opcode, payload

        if opcode != 0x0:
            message_opcode = opcode
        accumulated.extend(payload)
        if fin:
            return message_opcode if message_opcode is not None else 0x1, bytes(accumulated)


def ws_send_json(entry, payload_dict):
    """Send a JSON text frame safely to one WebSocket client."""
    frame = ws_encode_frame(json.dumps(payload_dict).encode("utf-8"), opcode=0x1)
    with entry["send_lock"]:
        entry["sock"].sendall(frame)


class ChatConnectionManager:
    """Thread-safe room-scoped WebSocket connection manager (dict[room_code, list[entry]])."""

    def __init__(self):
        self.lock = threading.Lock()
        self.rooms = {}  # room_code -> list of active connection dicts
        self.room_participants = {}  # room_code -> dict[client_id, {client_id, sender_name, status}]
        self._next_id = 1

    def _participants_locked(self, room_code):
        records = list(self.room_participants.get(room_code, {}).values())
        # Online participants first, then offline/left participants, sorted alphabetically
        return sorted(
            [dict(r) for r in records],
            key=lambda u: (0 if u.get("status") == "online" else 1, u["sender_name"].lower(), u["client_id"]),
        )

    def clear_room_participants(self, room_code):
        with self.lock:
            self.room_participants.pop(room_code, None)

    def get_room_counts(self):
        with self.lock:
            return {
                room_code: len({e["client_id"] for e in entries})
                for room_code, entries in self.rooms.items()
                if entries
            }

    def add_connection(self, room_code, sock, sender_name, client_id):
        with self.lock:
            room_entries = self.rooms.setdefault(room_code, [])
            was_online = any(e["client_id"] == client_id for e in room_entries)
            conn_id = self._next_id
            self._next_id += 1
            entry = {
                "id": conn_id,
                "sock": sock,
                "send_lock": threading.Lock(),
                "room_code": room_code,
                "sender_name": sender_name,
                "client_id": client_id,
            }
            room_entries.append(entry)
            room_roster = self.room_participants.setdefault(room_code, {})
            room_roster[client_id] = {
                "client_id": client_id,
                "sender_name": sender_name,
                "status": "online",
            }
            participants = self._participants_locked(room_code)
            others = [e for e in room_entries if e["id"] != conn_id]

        clear_room_empty(room_code)

        # Send current room participants snapshot to the newly connected client
        try:
            ws_send_json(
                entry,
                {
                    "type": "presence",
                    "room_code": room_code,
                    "participants": participants,
                },
            )
        except OSError:
            pass

        if not was_online:
            self._send_to_entries(
                room_code,
                others,
                {
                    "type": "user_joined",
                    "room_code": room_code,
                    "client_id": client_id,
                    "sender_name": sender_name,
                    "participants": participants,
                },
            )
        return conn_id, entry

    def remove_connection(self, room_code, conn_id):
        with self.lock:
            room_entries = self.rooms.get(room_code, [])
            removed = None
            kept = []
            for entry in room_entries:
                if entry["id"] == conn_id:
                    removed = entry
                else:
                    kept.append(entry)
            if not removed:
                return
            if kept:
                self.rooms[room_code] = kept
            else:
                self.rooms.pop(room_code, None)

            client_id = removed["client_id"]
            sender_name = removed["sender_name"]
            still_online = any(e["client_id"] == client_id for e in kept)
            if not still_online:
                room_roster = self.room_participants.get(room_code)
                if room_roster and client_id in room_roster:
                    room_roster[client_id]["status"] = "offline"
            participants = self._participants_locked(room_code)
            remaining = list(kept)
            is_now_empty = len(kept) == 0

        if is_now_empty:
            mark_room_empty(room_code)
        elif not still_online and remaining:
            self._send_to_entries(
                room_code,
                remaining,
                {
                    "type": "user_left",
                    "room_code": room_code,
                    "client_id": client_id,
                    "sender_name": sender_name,
                    "participants": participants,
                },
            )

    def broadcast_room(self, room_code, payload_dict, exclude_conn_id=None):
        with self.lock:
            recipients = [
                e for e in self.rooms.get(room_code, []) if e["id"] != exclude_conn_id
            ]
        self._send_to_entries(room_code, recipients, payload_dict)

    def _send_to_entries(self, room_code, entries, payload_dict):
        dead_ids = set()
        for entry in entries:
            try:
                ws_send_json(entry, payload_dict)
            except OSError:
                dead_ids.add(entry["id"])
        if dead_ids:
            with self.lock:
                kept = [
                    e for e in self.rooms.get(room_code, []) if e["id"] not in dead_ids
                ]
                if kept:
                    self.rooms[room_code] = kept
                else:
                    self.rooms.pop(room_code, None)

    def close_all(self):
        with self.lock:
            all_entries = [
                entry
                for entries in self.rooms.values()
                for entry in entries
            ]
            self.rooms.clear()
        for entry in all_entries:
            try:
                with entry["send_lock"]:
                    entry["sock"].sendall(ws_encode_frame(b"", opcode=0x8))
            except OSError:
                pass
            try:
                entry["sock"].close()
            except OSError:
                pass


chat_manager = ChatConnectionManager()


ROOM_IDLE_TIMEOUT_SECONDS = 600  # 10 minutes empty -> auto-close
ROOM_CLOSED_ERROR = "Room closed due to 10 minutes of inactivity"


def utc_naive_now():
    """Return current UTC timestamp without tzinfo for PostgreSQL TIMESTAMP comparisons."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def hash_room_password(password):
    """Hash a private room PIN/password using salted PBKDF2-HMAC-SHA256."""
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000
    ).hex()
    return f"{salt}${digest}"


def verify_room_password(password, stored_hash):
    """Constant-time verification of a private room PIN/password against its stored hash."""
    if not password or not stored_hash or "$" not in stored_hash:
        return False
    salt, expected_hex = stored_hash.split("$", 1)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000
    ).hex()
    return hmac.compare_digest(digest, expected_hex)


def create_room_token(room_code):
    """Issue a signed room access token after validating a private room PIN/password."""
    payload = {
        "scope": "chat_room",
        "room_code": room_code,
        "exp": datetime.now(timezone.utc) + timedelta(hours=12),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def verify_room_token(token, room_code):
    """Verify a signed private-room access token matches the requested room_code."""
    if not token:
        return False
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        return (
            payload.get("scope") == "chat_room"
            and payload.get("room_code") == room_code
        )
    except jwt.PyJWTError:
        return False


def authorize_room_access(room, headers=None, query_args=None, explicit_password=""):
    """Check whether a client is authorized to access a public or private room."""
    if not room.get("is_private"):
        return True, None

    stored_hash = room.get("password_hash") or ""
    if explicit_password and verify_room_password(explicit_password, stored_hash):
        return True, None

    query_args = query_args or {}
    q_password = str(query_args.get("password", "")).strip()
    if q_password and verify_room_password(q_password, stored_hash):
        return True, None

    token_candidates = [str(query_args.get("room_token", "")).strip()]
    if headers:
        token_candidates.append(str(headers.get("X-Room-Token", "")).strip())
        auth_hdr = str(headers.get("Authorization", "")).strip()
        if auth_hdr.lower().startswith("bearer "):
            token_candidates.append(auth_hdr[7:].strip())

    for tok in token_candidates:
        if tok and verify_room_token(tok, room["room_code"]):
            return True, None

    return False, "Room PIN/password is required to access this private room."


def serialize_room_summary(room, counts):
    """Serialize a chat_rooms row without ever exposing password_hash."""
    last_empty = room.get("last_empty_at")
    if hasattr(last_empty, "strftime"):
        last_empty_str = last_empty.strftime("%Y-%m-%d %H:%M:%S UTC")
    else:
        last_empty_str = last_empty or None
    return {
        "room_code": room["room_code"],
        "room_name": room["room_name"],
        "is_private": bool(room.get("is_private")),
        "created_by": room["created_by"],
        "created_at": room["created_at"],
        "last_empty_at": last_empty_str,
        "status": room.get("status") or "open",
        "active_users": counts.get(room["room_code"], 0),
    }


def mark_room_empty(room_code, when=None):
    """Record the UTC timestamp when a room became empty."""
    ts = when or utc_naive_now()
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE chat_rooms
                    SET last_empty_at = %s
                    WHERE room_code = %s AND status = 'open'
                    """,
                    (ts, room_code),
                )
            conn.commit()
    except Exception:
        pass


def clear_room_empty(room_code):
    """Reset last_empty_at back to NULL when a participant joins or reconnects."""
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE chat_rooms
                    SET last_empty_at = NULL
                    WHERE room_code = %s AND status = 'open'
                    """,
                    (room_code,),
                )
            conn.commit()
    except Exception:
        pass


def close_expired_empty_rooms(now_dt=None):
    """Close any open room that has remained empty for longer than 10 minutes."""
    now_val = now_dt or utc_naive_now()
    cutoff = now_val - timedelta(seconds=ROOM_IDLE_TIMEOUT_SECONDS)
    active_rooms = {
        code for code, count in chat_manager.get_room_counts().items() if count > 0
    }
    closed_codes = []
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT room_code, last_empty_at
                FROM chat_rooms
                WHERE status = 'open' AND last_empty_at IS NOT NULL AND last_empty_at <= %s
                """,
                (cutoff,),
            )
            candidates = cur.fetchall()
            for row in candidates:
                code = row["room_code"]
                if code in active_rooms:
                    continue
                cur.execute(
                    """
                    UPDATE chat_rooms
                    SET status = 'closed'
                    WHERE room_code = %s AND status = 'open'
                    """,
                    (code,),
                )
                chat_manager.clear_room_participants(code)
                closed_codes.append(code)
        conn.commit()
    return closed_codes


def normalize_room_code(raw_code):
    """Normalize custom room codes to uppercase letters, digits, hyphens, or underscores."""
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "-", str(raw_code or "").strip().upper()).strip("-")
    return cleaned[:24]


def generate_room_code():
    """Generate a readable public room code such as ROOM-4829."""
    return f"ROOM-{1000 + secrets.randbelow(9000)}"


def get_room_record(room_code):
    """Fetch a chat room row by normalized room_code, or None if missing."""
    normalized = normalize_room_code(room_code)
    if not normalized:
        return None
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT room_code, room_name, is_private, password_hash, created_by, created_at, last_empty_at, status
                FROM chat_rooms
                WHERE room_code = %s
                """,
                (normalized,),
            )
            return cur.fetchone()


def room_closed_response(headers):
    """Build a structured 410 Gone response (JSON or XML) for expired/closed rooms."""
    payload = {
        "success": False,
        "error": ROOM_CLOSED_ERROR,
        "closed": True,
        "code": "ROOM_CLOSED",
    }
    return build_api_response(payload, status_code=410, accept_headers=headers)


def handle_create_chat_room(headers, raw_body):
    """Authenticated endpoint: create a public or password-protected private chat room."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    close_expired_empty_rooms()
    data, payload_error = get_json_payload(raw_body)
    if payload_error:
        return error_response(payload_error, 400, accept_headers=headers)

    room_name = str(data.get("room_name", "")).strip()[:60]
    if not room_name:
        return error_response("Room name is required.", 400, accept_headers=headers)

    is_private = bool(data.get("is_private"))
    password = str(data.get("password", "")).strip()
    if is_private and not password:
        return error_response(
            "A room PIN/password is required when creating a private room.",
            400,
            accept_headers=headers,
        )

    created_by = current_user["username"]
    custom_code_raw = str(data.get("room_code", "")).strip()
    created_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    empty_since = utc_naive_now()
    password_hash = hash_room_password(password) if is_private else ""

    if custom_code_raw:
        room_code = normalize_room_code(custom_code_raw)
        if not room_code or len(room_code) < 2:
            return error_response(
                "Room code must contain at least 2 letters or numbers.",
                400,
                accept_headers=headers,
            )
        if get_room_record(room_code):
            return error_response(
                f'Room code "{room_code}" already exists. Pick another code or join it directly.',
                409,
                accept_headers=headers,
            )
    else:
        room_code = generate_room_code()
        while get_room_record(room_code):
            room_code = generate_room_code()

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO chat_rooms (room_code, room_name, is_private, password_hash, created_by, created_at, last_empty_at, status)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING room_code, room_name, is_private, password_hash, created_by, created_at, last_empty_at, status
                """,
                (
                    room_code,
                    room_name,
                    is_private,
                    password_hash,
                    created_by,
                    created_at,
                    empty_since,
                    "open",
                ),
            )
            created_room = cur.fetchone()
        conn.commit()

    room_payload = serialize_room_summary(created_room, chat_manager.get_room_counts())
    if is_private:
        room_payload["room_token"] = create_room_token(room_code)

    return success_response(
        "Chat room created.",
        data=room_payload,
        status_code=201,
        accept_headers=headers,
    )


def handle_list_chat_rooms(headers):
    """Authenticated endpoint: list open public chat rooms with live participant counts."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    close_expired_empty_rooms()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT room_code, room_name, is_private, password_hash, created_by, created_at, last_empty_at, status
                FROM chat_rooms
                WHERE is_private = FALSE AND status = 'open'
                ORDER BY created_at DESC
                """
            )
            rows = cur.fetchall()

    counts = chat_manager.get_room_counts()
    rooms = [serialize_room_summary(row, counts) for row in rows]

    return success_response(
        f"Retrieved {len(rooms)} open public chat room(s).",
        data=rooms,
        accept_headers=headers,
    )


def handle_get_chat_room(headers, room_code):
    """Authenticated endpoint: fetch metadata and status for a single room (never exposing password_hash)."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    close_expired_empty_rooms()
    room = get_room_record(room_code)
    if not room:
        return error_response("Chat room not found.", 404, accept_headers=headers)
    if room.get("status") == "closed":
        return room_closed_response(headers)

    data = serialize_room_summary(room, chat_manager.get_room_counts())
    return success_response("Chat room retrieved.", data=data, accept_headers=headers)


def handle_join_chat_room(headers, room_code, raw_body):
    """Validate JWT auth, room availability, and private PIN/password; reset empty timer on join."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    close_expired_empty_rooms()
    room = get_room_record(room_code)
    if not room:
        return error_response("Chat room not found.", 404, accept_headers=headers)
    if room.get("status") == "closed":
        return room_closed_response(headers)

    payload = {}
    if raw_body and raw_body.strip():
        payload, payload_error = get_json_payload(raw_body)
        if payload_error:
            return error_response(payload_error, 400, accept_headers=headers)

    password = str(payload.get("password", "")).strip()
    authorized, auth_err = authorize_room_access(
        room, headers=headers, explicit_password=password
    )
    if not authorized:
        return build_api_response(
            {
                "success": False,
                "error": "Incorrect room PIN/password.",
                "requires_password": True,
            },
            status_code=403,
            accept_headers=headers,
        )

    clear_room_empty(room["room_code"])
    updated_room = get_room_record(room["room_code"]) or room
    data = serialize_room_summary(updated_room, chat_manager.get_room_counts())
    if updated_room.get("is_private"):
        data["room_token"] = create_room_token(updated_room["room_code"])

    return success_response("Joined chat room.", data=data, accept_headers=headers)


def handle_get_room_messages(headers, room_code, query_args=None):
    """Authenticated room-scoped endpoint: return latest 100 messages for an open authorized room."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    close_expired_empty_rooms()
    room = get_room_record(room_code)
    if not room:
        return error_response("Chat room not found.", 404, accept_headers=headers)
    if room.get("status") == "closed":
        return room_closed_response(headers)

    authorized, auth_err = authorize_room_access(
        room, headers=headers, query_args=query_args
    )
    if not authorized:
        return error_response(auth_err, 403, accept_headers=headers)

    normalized = room["room_code"]
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, room_code, sender_id, sender_name, message_text, created_at
                FROM chat_messages
                WHERE room_code = %s
                ORDER BY id DESC
                LIMIT 100
                """,
                (normalized,),
            )
            rows = cur.fetchall()

    messages = list(reversed(rows))
    return success_response(
        f"Retrieved {len(messages)} chat message(s).",
        data=messages,
        accept_headers=headers,
    )


def save_chat_message(room_code, sender_name, message_text, sender_id=""):
    """Save a room chat message to PostgreSQL and return the stored record."""
    created_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO chat_messages (room_code, sender_id, sender_name, message_text, created_at)
                VALUES (%s, %s, %s, %s, %s)
                RETURNING id, room_code, sender_id, sender_name, message_text, created_at
                """,
                (room_code, sender_id, sender_name, message_text, created_at),
            )
            saved = cur.fetchone()
        conn.commit()
    return saved


def handle_get_messages(headers, query_args):
    """Authenticated endpoint (GET /api/messages): retrieve authorized chat messages."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    room_code = str(query_args.get("room", "")).strip()
    if room_code:
        return handle_get_room_messages(headers, room_code, query_args=query_args)

    close_expired_empty_rooms()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT m.id, m.room_code, m.sender_id, m.sender_name, m.message_text, m.created_at
                FROM chat_messages m
                JOIN chat_rooms r ON m.room_code = r.room_code
                WHERE r.is_private = FALSE AND r.status = 'open'
                ORDER BY m.id DESC
                LIMIT 100
                """
            )
            rows = cur.fetchall()

    messages = list(reversed(rows))
    return success_response(
        f"Retrieved {len(messages)} authorized chat message(s).",
        data=messages,
        accept_headers=headers,
    )


# ---- Architecture Integration (Monolith, Notification Microservice, APScheduler Cron Worker, Settings) ----

DEFAULT_SETTINGS = {
    "low_stock_threshold": "10",
    "site_name": "Inventory & Architecture Hub",
    "auto_alerts_enabled": "true",
}


def get_app_settings():
    """Read application settings from PostgreSQL app_settings merged with defaults."""
    settings = dict(DEFAULT_SETTINGS)
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT setting_key, setting_value FROM app_settings")
                for row in cur.fetchall():
                    settings[row["setting_key"]] = row["setting_value"]
    except Exception:
        pass
    return {
        "low_stock_threshold": int(settings.get("low_stock_threshold", "10")),
        "site_name": settings.get("site_name", DEFAULT_SETTINGS["site_name"]),
        "auto_alerts_enabled": str(settings.get("auto_alerts_enabled", "true")).lower() == "true",
    }


def call_internal_service(base_url, path, method="GET", payload=None, timeout=4.0):
    """Call an internal FastAPI microservice via REST/JSON using X-Internal-Service-Key."""
    url = f"{base_url.rstrip('/')}{path}"
    req_headers = {
        "Accept": "application/json",
        "X-Internal-Service-Key": INTERNAL_SERVICE_KEY,
    }
    data_bytes = None
    if payload is not None:
        data_bytes = json.dumps(payload).encode("utf-8")
        req_headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data_bytes, headers=req_headers, method=method)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    started = time.monotonic()
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", "replace")
            latency_ms = int((time.monotonic() - started) * 1000)
            parsed = json.loads(raw) if raw else {}
            return True, resp.status, parsed, "", latency_ms
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        latency_ms = int((time.monotonic() - started) * 1000)
        try:
            parsed = json.loads(raw) if raw else {}
            err_msg = parsed.get("detail") or parsed.get("error") or str(exc)
        except Exception:
            parsed = {}
            err_msg = raw or str(exc)
        return False, exc.code, parsed, err_msg, latency_ms
    except Exception as exc:
        latency_ms = int((time.monotonic() - started) * 1000)
        return False, 503, {}, str(exc), latency_ms


def handle_health_check(headers):
    """Public health check for the main monolith HTTP + WebSocket backend."""
    db_ok = True
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) AS total FROM items")
                item_count = cur.fetchone()["total"]
    except Exception:
        db_ok = False
        item_count = 0

    return build_api_response(
        {
            "status": "healthy" if db_ok else "degraded",
            "service": "main-monolith",
            "architecture": "Monolith (Python http.server + WebSockets + PostgreSQL)",
            "database_connected": db_ok,
            "items_count": item_count,
            "uptime_seconds": round(time.monotonic() - APP_STARTED_AT, 1),
        },
        status_code=200,
        accept_headers=headers,
    )


def handle_internal_inventory_snapshot(headers):
    """Internal REST endpoint consumed by the independent Cron Worker over X-Internal-Service-Key."""
    provided_key = str(headers.get("X-Internal-Service-Key", "")).strip()
    if not provided_key or not hmac.compare_digest(provided_key, INTERNAL_SERVICE_KEY):
        return error_response(
            "Forbidden: invalid or missing internal service key.",
            status_code=403,
            accept_headers=headers,
        )

    settings = get_app_settings()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id, name, price, quantity FROM items ORDER BY id ASC")
            items = cur.fetchall()

    return build_api_response(
        {
            "success": True,
            "low_stock_threshold": settings["low_stock_threshold"],
            "count": len(items),
            "items": items,
        },
        status_code=200,
        accept_headers=headers,
    )


def handle_dashboard_summary(headers):
    """Aggregate overview metrics across Inventory, Live Chat, Notification Service, and Cron Worker."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    settings = get_app_settings()
    threshold = settings["low_stock_threshold"]

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id, name, price, quantity FROM items ORDER BY id ASC")
            all_items = cur.fetchall()
            cur.execute(
                "SELECT COUNT(*) AS total FROM chat_rooms WHERE is_private = FALSE AND status = 'open'"
            )
            open_rooms = cur.fetchone()["total"]

    total_items = len(all_items)
    total_units = sum(int(i["quantity"]) for i in all_items)
    total_value = round(sum(float(i["price"]) * int(i["quantity"]) for i in all_items), 2)
    low_stock_items = [i for i in all_items if int(i["quantity"]) < threshold]

    notif_ok, _, notif_health, notif_err, _ = call_internal_service(
        NOTIFICATION_SERVICE_URL, "/health", timeout=2.0
    )
    cron_ok, _, cron_jobs, cron_err, _ = call_internal_service(
        CRON_SERVICE_URL, "/jobs", timeout=2.0
    )

    jobs_list = cron_jobs.get("jobs", []) if cron_ok else []
    enabled_jobs = sum(1 for j in jobs_list if j.get("enabled"))

    return success_response(
        "Dashboard summary loaded.",
        data={
            "settings": settings,
            "inventory": {
                "total_items": total_items,
                "total_units": total_units,
                "total_value": total_value,
                "low_stock_count": len(low_stock_items),
                "low_stock_items": low_stock_items[:5],
            },
            "chat": {
                "open_public_rooms": open_rooms,
                "active_ws_rooms": len(chat_manager.get_room_counts()),
            },
            "notification_service": {
                "online": notif_ok,
                "status": notif_health.get("status", "offline") if notif_ok else "offline",
                "unread_alerts": notif_health.get("unread_alerts", 0) if notif_ok else 0,
                "total_alerts": notif_health.get("total_alerts", 0) if notif_ok else 0,
                "error": notif_err,
            },
            "cron_worker": {
                "online": cron_ok,
                "status": "healthy" if cron_ok and cron_jobs.get("scheduler_running") else ("degraded" if cron_ok else "offline"),
                "total_jobs": len(jobs_list),
                "enabled_jobs": enabled_jobs,
                "latest_report": cron_jobs.get("latest_report") if cron_ok else None,
                "error": cron_err,
            },
        },
        accept_headers=headers,
    )


def handle_architecture_monolith(headers):
    """Return live monolith modules, endpoints, PostgreSQL table counts, and health metrics."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response("Access Denied: Inventory role required.", 403, accept_headers=headers)

    settings = get_app_settings()
    table_counts = {}
    db_connected = True
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                for tbl in ("items", "users", "jwt_tokens", "uploaded_pdfs", "chat_rooms", "chat_messages"):
                    cur.execute(f"SELECT COUNT(*) AS total FROM {tbl}")
                    table_counts[tbl] = cur.fetchone()["total"]
    except Exception:
        db_connected = False

    return success_response(
        "Monolith overview retrieved.",
        data={
            "health": {
                "status": "healthy" if db_connected else "degraded",
                "uptime_seconds": round(time.monotonic() - APP_STARTED_AT, 1),
                "database": "PostgreSQL (inventory)",
                "database_connected": db_connected,
                "runtime": "Single-process Python ThreadingHTTPServer + RFC 6455 WebSockets",
                "low_stock_threshold": settings["low_stock_threshold"],
            },
            "modules": [
                {
                    "name": "Authentication & RBAC Module",
                    "description": "JWT HS256 HTTP-only cookie & Bearer authentication, bcrypt user accounts, and Admin/Guest/Viewer/User role enforcement.",
                    "location": "app.py (create_token, get_current_user, handle_login, handle_register)",
                },
                {
                    "name": "Inventory CRUD & Bulk Import Module",
                    "description": "Single/bulk item CRUD, pagination, sorting, JSON/XML negotiation, Excel (.xlsx/.xls) & JSON bulk upload, and image buffer uploads.",
                    "location": "app.py (handle_get_items, handle_add_item, handle_bulk_upload_items)",
                },
                {
                    "name": "PDF Data Extractor Module",
                    "description": "5 MB PDF validation, SHA-256 deduplication, pypdf text/key-value extraction, and upload history.",
                    "location": "app.py (handle_pdf_extract, handle_list_pdfs)",
                },
                {
                    "name": "Live Group Chat Module",
                    "description": "Authenticated room-based WebSockets (/ws/chat), public/private PIN rooms, and 10-minute idle auto-closure.",
                    "location": "app.py (ChatConnectionManager, _handle_websocket_chat)",
                },
                {
                    "name": "Architecture & Integration Gateway",
                    "description": "Monolith introspection plus authenticated REST proxies to Notification Microservice (:8001) and Cron Worker (:8002).",
                    "location": "app.py (call_internal_service, handle_architecture_*)",
                },
            ],
            "endpoints": [
                {"method": "GET/POST", "path": "/api/items", "module": "Inventory", "auth": "JWT + Inventory Role"},
                {"method": "PUT/PATCH/DELETE", "path": "/api/items/<id>", "module": "Inventory", "auth": "Admin Only"},
                {"method": "POST", "path": "/api/items/bulk-upload", "module": "Inventory Bulk", "auth": "Admin / Guest"},
                {"method": "POST/GET", "path": "/api/register, /api/login, /api/me", "module": "Auth", "auth": "Public / JWT"},
                {"method": "GET/WS", "path": "/api/chat/rooms, /ws/chat", "module": "Live Chat", "auth": "JWT Required"},
                {"method": "POST/GET", "path": "/api/pdf-extract, /api/pdfs", "module": "PDF Extractor", "auth": "JWT + Inventory Role"},
                {"method": "GET", "path": "/api/architecture/monolith", "module": "Monolith", "auth": "JWT + Inventory Role"},
            ],
            "database": {
                "engine": "PostgreSQL",
                "tables": [
                    {"name": name, "rows": count}
                    for name, count in table_counts.items()
                ],
            },
        },
        accept_headers=headers,
    )


def handle_architecture_microservices(headers):
    """Query the independent FastAPI Notification Microservice and return live telemetry."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response("Access Denied: Inventory role required.", 403, accept_headers=headers)

    health_ok, health_code, health_data, health_err, health_ms = call_internal_service(
        NOTIFICATION_SERVICE_URL, "/health", timeout=3.0
    )
    alerts_ok, alerts_code, alerts_data, alerts_err, alerts_ms = call_internal_service(
        NOTIFICATION_SERVICE_URL, "/alerts?limit=25", timeout=3.0
    )

    services = [
        {
            "id": "notification-service",
            "name": "Notification Microservice",
            "framework": "Python + FastAPI + Uvicorn",
            "port": 8001,
            "database": health_data.get("database", "sqlite (notifications.db)"),
            "status": "online" if health_ok else "offline",
            "health": health_data if health_ok else None,
            "communication": {
                "connected": health_ok and alerts_ok,
                "health_status_code": health_code,
                "alerts_status_code": alerts_code,
                "latency_ms": max(health_ms, alerts_ms),
                "error": health_err or alerts_err,
            },
            "endpoints": [
                {"method": "POST", "path": "/notify", "description": "Receive and store low-stock alert payloads (X-Internal-Service-Key protected)"},
                {"method": "GET", "path": "/alerts", "description": "Return stored alerts, unread counts, and recent service request logs"},
                {"method": "PATCH", "path": "/alerts/{id}/read", "description": "Mark a specific alert as read"},
                {"method": "GET", "path": "/health", "description": "Service health, SQLite DB metrics, and uptime"},
            ],
        }
    ]

    return success_response(
        "Microservices status retrieved.",
        data={
            "services": services,
            "alerts": alerts_data.get("alerts", []) if alerts_ok else [],
            "unread_count": alerts_data.get("unread_count", 0) if alerts_ok else 0,
            "recent_requests": alerts_data.get("recent_requests", []) if alerts_ok else [],
            "error": health_err or alerts_err,
        },
        accept_headers=headers,
    )


def handle_test_microservice_notify(headers, raw_body):
    """Admin-only test trigger sending a REST/JSON alert to the FastAPI Notification Microservice."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] != "Admin":
        return error_response("Access Denied: Admin permission required.", 403, accept_headers=headers)

    payload = {}
    if raw_body and raw_body.strip():
        payload, err = get_json_payload(raw_body)
        if err:
            return error_response(err, 400, accept_headers=headers)

    settings = get_app_settings()
    test_body = {
        "item_id": payload.get("item_id"),
        "item_name": str(payload.get("item_name") or "Manual Service Ping"),
        "quantity": int(payload.get("quantity", 3)),
        "threshold": settings["low_stock_threshold"],
        "severity": "info",
        "source": f"main-backend:{current_user['username']}",
        "message": str(
            payload.get("message")
            or f"REST communication test triggered by {current_user['username']}."
        ),
    }
    ok, code, data, err_msg, latency_ms = call_internal_service(
        NOTIFICATION_SERVICE_URL, "/notify", method="POST", payload=test_body, timeout=4.0
    )
    if not ok:
        return error_response(
            f"Notification Microservice unreachable or rejected request: {err_msg}",
            status_code=503 if code == 503 else code,
            accept_headers=headers,
        )
    return success_response(
        "Notification Microservice responded successfully.",
        data={**data, "latency_ms": latency_ms},
        status_code=201,
        accept_headers=headers,
    )


def handle_architecture_cron_jobs(headers):
    """Fetch scheduled jobs, latest daily report, and execution logs from APScheduler Cron Worker."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response("Access Denied: Inventory role required.", 403, accept_headers=headers)

    health_ok, health_code, health_data, health_err, health_ms = call_internal_service(
        CRON_SERVICE_URL, "/health", timeout=3.0
    )
    jobs_ok, jobs_code, jobs_data, jobs_err, jobs_ms = call_internal_service(
        CRON_SERVICE_URL, "/jobs", timeout=3.0
    )

    return success_response(
        "Cron jobs dashboard retrieved.",
        data={
            "worker_online": health_ok and jobs_ok,
            "health": health_data if health_ok else None,
            "communication": {
                "health_status_code": health_code,
                "jobs_status_code": jobs_code,
                "latency_ms": max(health_ms, jobs_ms),
                "error": health_err or jobs_err,
            },
            "scheduler_running": jobs_data.get("scheduler_running", False) if jobs_ok else False,
            "jobs": jobs_data.get("jobs", []) if jobs_ok else [],
            "latest_report": jobs_data.get("latest_report") if jobs_ok else None,
            "execution_logs": jobs_data.get("execution_logs", []) if jobs_ok else [],
            "stats": jobs_data.get("stats", {"total_success": 0, "total_failed": 0}) if jobs_ok else {"total_success": 0, "total_failed": 0},
        },
        accept_headers=headers,
    )


def handle_toggle_cron_job(headers, job_id):
    """Admin-only: enable or disable a scheduled job on the APScheduler Cron Worker."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] != "Admin":
        return error_response(
            "Access Denied: Only Administrators can enable or disable scheduled jobs.",
            403,
            accept_headers=headers,
        )

    ok, code, data, err_msg, _ = call_internal_service(
        CRON_SERVICE_URL, f"/jobs/{job_id}/toggle", method="POST", payload={}
    )
    if not ok:
        return error_response(
            f"Cron Worker request failed: {err_msg}",
            status_code=503 if code == 503 else code,
            accept_headers=headers,
        )
    return success_response(data.get("message", "Job updated."), data=data, accept_headers=headers)


def handle_run_cron_job(headers, job_id):
    """Admin-only: trigger an immediate execution of a scheduled job on the Cron Worker."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] != "Admin":
        return error_response(
            "Access Denied: Only Administrators can trigger scheduled jobs.",
            403,
            accept_headers=headers,
        )

    ok, code, data, err_msg, _ = call_internal_service(
        CRON_SERVICE_URL, f"/jobs/{job_id}/run", method="POST", payload={}, timeout=10.0
    )
    if not ok:
        return error_response(
            f"Cron Worker request failed: {err_msg}",
            status_code=503 if code == 503 else code,
            accept_headers=headers,
        )
    return success_response("Scheduled job executed.", data=data, accept_headers=headers)


def handle_list_notifications(headers, query_args):
    """Fetch stored notifications from the independent FastAPI Notification Microservice."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response("Access Denied: Inventory role required.", 403, accept_headers=headers)

    unread_only = "true" if query_args.get("unread_only") in ("1", "true", "yes") else "false"
    ok, code, data, err_msg, _ = call_internal_service(
        NOTIFICATION_SERVICE_URL, f"/alerts?limit=100&unread_only={unread_only}", timeout=3.0
    )
    if not ok:
        return success_response(
            "Notification Microservice is offline.",
            data={
                "service_online": False,
                "error": err_msg,
                "alerts": [],
                "unread_count": 0,
                "total": 0,
            },
            accept_headers=headers,
        )
    return success_response(
        "Notifications retrieved.",
        data={
            "service_online": True,
            "error": "",
            "alerts": data.get("alerts", []),
            "unread_count": data.get("unread_count", 0),
            "total": data.get("total", 0),
        },
        accept_headers=headers,
    )


def handle_mark_notification_read(headers, alert_id):
    """Mark one alert as read in the Notification Microservice."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response("Access Denied: Inventory role required.", 403, accept_headers=headers)

    ok, code, data, err_msg, _ = call_internal_service(
        NOTIFICATION_SERVICE_URL, f"/alerts/{alert_id}/read", method="PATCH", payload={}
    )
    if not ok:
        return error_response(
            f"Could not update notification: {err_msg}",
            status_code=503 if code == 503 else code,
            accept_headers=headers,
        )
    return success_response("Notification marked as read.", data=data.get("alert"), accept_headers=headers)


def handle_mark_all_notifications_read(headers):
    """Mark all unread notifications as read in the Notification Microservice."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] not in INVENTORY_ROLES:
        return error_response("Access Denied: Inventory role required.", 403, accept_headers=headers)

    ok, code, data, err_msg, _ = call_internal_service(
        NOTIFICATION_SERVICE_URL, "/alerts/read-all", method="POST", payload={}
    )
    if not ok:
        return error_response(
            f"Could not mark notifications read: {err_msg}",
            status_code=503 if code == 503 else code,
            accept_headers=headers,
        )
    return success_response("All notifications marked as read.", data=data, accept_headers=headers)


def handle_get_settings(headers):
    """Return user profile, non-secret service endpoints, and configurable app settings."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)

    settings = get_app_settings()
    return success_response(
        "Settings loaded.",
        data={
            "settings": settings,
            "environment": {
                "jwt_expiration_minutes": JWT_EXPIRATION_MINUTES,
                "cookie_secure": COOKIE_SECURE,
                "notification_service_url": NOTIFICATION_SERVICE_URL,
                "cron_service_url": CRON_SERVICE_URL,
                "internal_auth": "Configured via INTERNAL_SERVICE_KEY (hidden)",
            },
            "account": {
                "username": current_user["username"],
                "role": current_user["role"],
                "email": current_user.get("email"),
            },
        },
        accept_headers=headers,
    )


def handle_update_settings(headers, raw_body):
    """Admin-only: update low_stock_threshold, site_name, or auto_alerts_enabled."""
    current_user, expired = get_current_user(headers)
    if not current_user:
        return unauthorized_response(expired=expired, accept_headers=headers)
    if current_user["role"] != "Admin":
        return error_response(
            "Access Denied: Only Administrators can update application settings.",
            403,
            accept_headers=headers,
        )

    data, payload_error = get_json_payload(raw_body)
    if payload_error:
        return error_response(payload_error, 400, accept_headers=headers)

    try:
        threshold = int(data.get("low_stock_threshold", 10))
    except (TypeError, ValueError):
        return error_response("Low-stock threshold must be a whole number.", 400, accept_headers=headers)
    if threshold < 1 or threshold > 1000:
        return error_response("Low-stock threshold must be between 1 and 1000.", 400, accept_headers=headers)

    site_name = str(data.get("site_name", DEFAULT_SETTINGS["site_name"])).strip()[:80]
    if not site_name:
        site_name = DEFAULT_SETTINGS["site_name"]
    auto_alerts = "true" if bool(data.get("auto_alerts_enabled", True)) else "false"
    updated_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    updates = [
        ("low_stock_threshold", str(threshold), updated_at),
        ("site_name", site_name, updated_at),
        ("auto_alerts_enabled", auto_alerts, updated_at),
    ]
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            for key, val, ts in updates:
                cur.execute(
                    """
                    INSERT INTO app_settings (setting_key, setting_value, updated_at)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (setting_key)
                    DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = EXCLUDED.updated_at
                    """,
                    (key, val, ts),
                )
        conn.commit()

    return success_response(
        "Settings updated.",
        data=get_app_settings(),
        accept_headers=headers,
    )


def dispatch_request(method, raw_path, headers, raw_body=b""):
    """Route an HTTP request (method, path, headers, body) to its handler."""
    parsed = urlparse(raw_path)
    path = parsed.path or "/"
    raw_qs = parse_qs(parsed.query, keep_blank_values=True)
    query_args = {key: vals[-1] for key, vals in raw_qs.items()}

    ensure_db_ready(path)

    # Health & Internal Service routes
    if path == "/api/health" and method == "GET":
        return handle_health_check(headers)
    if path == "/api/internal/inventory-snapshot" and method == "GET":
        return handle_internal_inventory_snapshot(headers)

    # Dashboard, Architecture (Monolith / Microservices / Cron), Notifications & Settings routes
    if path == "/api/dashboard/summary" and method == "GET":
        return handle_dashboard_summary(headers)
    if path == "/api/architecture/monolith" and method == "GET":
        return handle_architecture_monolith(headers)
    if path == "/api/architecture/microservices" and method == "GET":
        return handle_architecture_microservices(headers)
    if path == "/api/architecture/microservices/test-notify" and method == "POST":
        return handle_test_microservice_notify(headers, raw_body)
    if path == "/api/architecture/cron-jobs" and method == "GET":
        return handle_architecture_cron_jobs(headers)
    cron_toggle_match = re.fullmatch(r"/api/architecture/cron-jobs/([A-Za-z0-9_-]+)/toggle", path)
    if cron_toggle_match and method == "POST":
        return handle_toggle_cron_job(headers, cron_toggle_match.group(1))
    cron_run_match = re.fullmatch(r"/api/architecture/cron-jobs/([A-Za-z0-9_-]+)/run", path)
    if cron_run_match and method == "POST":
        return handle_run_cron_job(headers, cron_run_match.group(1))
    if path == "/api/notifications" and method == "GET":
        return handle_list_notifications(headers, query_args)
    if path == "/api/notifications/read-all" and method == "POST":
        return handle_mark_all_notifications_read(headers)
    notif_read_match = re.fullmatch(r"/api/notifications/(\d+)/read", path)
    if notif_read_match and method == "PATCH":
        return handle_mark_notification_read(headers, int(notif_read_match.group(1)))
    if path == "/api/settings":
        if method == "GET":
            return handle_get_settings(headers)
        if method == "PUT":
            return handle_update_settings(headers, raw_body)

    # Auth routes
    if path == "/api/register" and method == "POST":
        return handle_register(headers, raw_body)
    if path == "/api/me" and method == "GET":
        return handle_me(headers)
    if path == "/api/login" and method == "POST":
        return handle_login(headers, raw_body)
    if path == "/api/logout" and method == "POST":
        return handle_logout(headers)
    if path == "/api/jwt-tokens" and method == "GET":
        return handle_jwt_tokens(headers)
    if path == "/api/messages" and method == "GET":
        return handle_get_messages(headers, query_args)

    # Item collection & bulk routes
    if path == "/api/items":
        if method == "GET":
            return handle_get_items(headers, query_args)
        if method == "POST":
            return handle_add_item(headers, raw_body)
    if path == "/api/items/ids" and method == "GET":
        return handle_get_item_ids(headers, query_args)
    if path == "/api/items/bulk" and method == "POST":
        return handle_bulk_add_items(headers, raw_body)
    if path == "/api/items/bulk-upload" and method == "POST":
        return handle_bulk_upload_items(headers, raw_body)
    if path == "/api/items/bulk-template" and method == "GET":
        return handle_bulk_template(headers)
    if path == "/api/items/bulk-action" and method == "POST":
        return handle_bulk_action(headers, raw_body)

    # Single-item routes (/api/items/<id>)
    item_match = re.fullmatch(r"/api/items/(\d+)", path)
    if item_match:
        item_id = int(item_match.group(1))
        if method == "GET":
            return handle_get_single_item(headers, item_id)
        if method == "PUT":
            return handle_edit_item(headers, raw_body, item_id)
        if method == "PATCH":
            return handle_patch_item(headers, raw_body, item_id)
        if method == "DELETE":
            return handle_delete_item(headers, item_id)

    # File buffer image upload & PDF extraction routes
    if path == "/api/upload" and method == "POST":
        return handle_upload_image(headers, raw_body)
    if path == "/api/uploads" and method == "GET":
        return handle_list_uploads(headers)
    if path == "/api/pdf-extract" and method == "POST":
        return handle_pdf_extract(headers, raw_body)
    if path == "/api/pdfs" and method == "GET":
        return handle_list_pdfs(headers)
    # Public Room-Based Chat routes (no login required)
    if path == "/api/chat/rooms":
        if method == "GET":
            return handle_list_chat_rooms(headers)
        if method == "POST":
            return handle_create_chat_room(headers, raw_body)
    room_join_match = re.fullmatch(r"/api/chat/rooms/([^/]+)/join", path)
    if room_join_match and method == "POST":
        return handle_join_chat_room(headers, unquote(room_join_match.group(1)), raw_body)
    room_msgs_match = re.fullmatch(r"/api/chat/rooms/([^/]+)/messages", path)
    if room_msgs_match and method == "GET":
        return handle_get_room_messages(
            headers, unquote(room_msgs_match.group(1)), query_args=query_args
        )
    room_detail_match = re.fullmatch(r"/api/chat/rooms/([^/]+)", path)
    if room_detail_match and method == "GET":
        return handle_get_chat_room(headers, unquote(room_detail_match.group(1)))
    pdf_match = re.fullmatch(r"/api/pdfs/(\d+)", path)
    if pdf_match and method == "GET":
        return handle_get_pdf(headers, int(pdf_match.group(1)))
    if path.startswith("/uploads/") and method == "GET":
        current_user, expired = get_current_user(headers)
        if not current_user:
            return unauthorized_response(expired=expired, accept_headers=headers)
        served = serve_safe_file(UPLOAD_FOLDER, path[len("/uploads/"):])
        if served:
            return served
        return error_response("Uploaded image not found.", 404, accept_headers=headers)

    # Unknown /api/* paths return structured 404
    if path.startswith("/api/"):
        return error_response("API endpoint not found.", 404, accept_headers=headers)

    # OpenAPI specification & Swagger UI documentation
    if path == "/openapi.yaml" and method == "GET":
        served = serve_safe_file(BASE_DIR, "openapi.yaml")
        if served:
            return served
        return error_response("openapi.yaml not found.", 404, accept_headers=headers)
    if path == "/docs" and method == "GET":
        served = serve_safe_file(STATIC_DIR, "swagger.html")
        if served:
            return served

    # Static assets & HTML/CSS/JS API Testing Lab
    if path == "/api-tester" and method == "GET":
        served = serve_safe_file(STATIC_DIR, "api-tester.html")
        if served:
            return served
    if path.startswith("/static/") and method == "GET":
        served = serve_safe_file(STATIC_DIR, path[len("/static/"):])
        if served:
            return served

    # Built React SPA fallback
    if method == "GET" and os.path.isfile(os.path.join(FRONTEND_DIST, "index.html")):
        rel = path.lstrip("/")
        if rel:
            served = serve_safe_file(FRONTEND_DIST, rel)
            if served:
                return served
        served = serve_safe_file(FRONTEND_DIST, "index.html")
        if served:
            return served

    msg = (
        "React frontend is not built yet. Run the Vite dev server in 'frontend/' "
        "(npm run dev) or build it (npm run build)."
    )
    return 200, {"Content-Type": "text/plain; charset=utf-8"}, msg.encode("utf-8")


class InventoryHTTPHandler(BaseHTTPRequestHandler):
    """Standard-library HTTP + WebSocket request handler (no Flask or web frameworks)."""

    protocol_version = "HTTP/1.1"

    def _handle(self, method):
        content_length = int(self.headers.get("Content-Length", "0") or "0")
        raw_body = self.rfile.read(content_length) if content_length > 0 else b""

        try:
            status_code, resp_headers, resp_body = dispatch_request(
                method,
                self.path,
                self.headers,
                raw_body,
            )
        except Exception:
            if CONFIG.get("PROPAGATE_EXCEPTIONS"):
                raise
            status_code, resp_headers, resp_body = error_response(
                "Internal server error.",
                status_code=500,
                accept_headers=self.headers,
            )

        self.send_response(status_code)
        for key, value in resp_headers.items():
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(resp_body)))
        self.end_headers()
        self.wfile.write(resp_body)

    def _send_http_tuple(self, status_code, resp_headers, resp_body):
        self.send_response(status_code)
        for key, value in resp_headers.items():
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(resp_body)))
        self.end_headers()
        self.wfile.write(resp_body)

    def _handle_websocket_chat(self):
        ensure_db_ready("/ws/chat")
        current_user, expired = get_current_user(self.headers)
        if not current_user:
            status_code, resp_headers, resp_body = unauthorized_response(
                expired=expired,
                accept_headers=self.headers,
            )
            self._send_http_tuple(status_code, resp_headers, resp_body)
            return

        close_expired_empty_rooms()
        parsed = urlparse(self.path)
        raw_qs = parse_qs(parsed.query, keep_blank_values=True)
        query_args = {key: vals[-1] for key, vals in raw_qs.items()}
        raw_room = query_args.get("room", "")

        room_code = normalize_room_code(raw_room)
        sender_name = current_user["username"]
        client_id = str(current_user.get("user_id") or current_user["username"])

        if not room_code:
            status_code, resp_headers, resp_body = error_response(
                "Query parameter 'room' is required for /ws/chat.",
                status_code=400,
                accept_headers=self.headers,
            )
            self._send_http_tuple(status_code, resp_headers, resp_body)
            return

        room = get_room_record(room_code)
        if not room:
            status_code, resp_headers, resp_body = error_response(
                f'Chat room "{room_code}" not found.',
                status_code=404,
                accept_headers=self.headers,
            )
            self._send_http_tuple(status_code, resp_headers, resp_body)
            return

        if room.get("status") == "closed":
            status_code, resp_headers, resp_body = room_closed_response(self.headers)
            self._send_http_tuple(status_code, resp_headers, resp_body)
            return

        authorized, auth_err = authorize_room_access(
            room, headers=self.headers, query_args=query_args
        )
        if not authorized:
            status_code, resp_headers, resp_body = error_response(
                auth_err,
                status_code=403,
                accept_headers=self.headers,
            )
            self._send_http_tuple(status_code, resp_headers, resp_body)
            return

        ws_key = self.headers.get("Sec-WebSocket-Key", "").strip()
        if not ws_key:
            self.send_error(400, "Missing Sec-WebSocket-Key header.")
            return

        accept_digest = hashlib.sha1((ws_key + WS_MAGIC_GUID).encode("utf-8")).digest()
        accept_key = base64.b64encode(accept_digest).decode("ascii")

        # Complete public HTTP -> WebSocket (101 Switching Protocols) handshake
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept_key)
        self.end_headers()
        self.wfile.flush()
        self.close_connection = True

        conn_id, entry = chat_manager.add_connection(
            room_code, self.connection, sender_name, client_id
        )

        try:
            while True:
                opcode, payload = ws_read_frame(self.rfile)
                if opcode is None:
                    break
                if opcode == 0x8:
                    try:
                        with entry["send_lock"]:
                            entry["sock"].sendall(ws_encode_frame(b"", opcode=0x8))
                    except OSError:
                        pass
                    break
                if opcode == 0x9:
                    try:
                        with entry["send_lock"]:
                            entry["sock"].sendall(ws_encode_frame(payload, opcode=0xA))
                    except OSError:
                        break
                    continue
                if opcode != 0x1:
                    continue

                try:
                    event = json.loads(payload.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError):
                    continue

                if not isinstance(event, dict):
                    continue

                event_type = event.get("type")
                if event_type == "typing":
                    chat_manager.broadcast_room(
                        room_code,
                        {
                            "type": "typing",
                            "room_code": room_code,
                            "client_id": client_id,
                            "sender_name": sender_name,
                            "is_typing": bool(event.get("is_typing")),
                        },
                        exclude_conn_id=conn_id,
                    )
                elif event_type == "message":
                    latest_room = get_room_record(room_code)
                    if not latest_room or latest_room.get("status") == "closed":
                        try:
                            ws_send_json(
                                entry,
                                {
                                    "type": "error",
                                    "code": "ROOM_CLOSED",
                                    "error": ROOM_CLOSED_ERROR,
                                },
                            )
                        except OSError:
                            pass
                        break

                    raw_text = str(event.get("message_text", "")).strip()
                    if not raw_text:
                        try:
                            ws_send_json(entry, {"type": "error", "error": "Message cannot be empty."})
                        except OSError:
                            break
                        continue

                    clipped_text = raw_text[:MAX_CHAT_MESSAGE_LENGTH]
                    saved_msg = save_chat_message(
                        room_code, sender_name, clipped_text, sender_id=client_id
                    )
                    chat_manager.broadcast_room(
                        room_code,
                        {
                            "type": "new_message",
                            "room_code": room_code,
                            "data": saved_msg,
                        },
                    )
        except (OSError, ConnectionResetError):
            pass
        finally:
            chat_manager.remove_connection(room_code, conn_id)

    def do_GET(self):
        parsed_path = urlparse(self.path).path
        upgrade_hdr = self.headers.get("Upgrade", "").lower()
        if parsed_path == "/ws/chat" and "websocket" in upgrade_hdr:
            self._handle_websocket_chat()
            return
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def do_PUT(self):
        self._handle("PUT")

    def do_PATCH(self):
        self._handle("PATCH")

    def do_DELETE(self):
        self._handle("DELETE")


class ThreadedHTTPServer(ThreadingHTTPServer):
    """Multi-threaded HTTP + WebSocket server with daemon worker threads."""

    daemon_threads = True


def create_server(host="127.0.0.1", port=5000):
    """Create a multi-threaded HTTP + WebSocket server using Python's http.server."""
    return ThreadedHTTPServer((host, port), InventoryHTTPHandler)


def start_room_cleanup_thread(interval_seconds=30):
    """Start a lightweight background thread that auto-closes rooms empty for 10+ minutes."""
    stop_event = threading.Event()

    def _cleanup_worker():
        while not stop_event.wait(interval_seconds):
            if db_ready and not CONFIG.get("TESTING"):
                try:
                    close_expired_empty_rooms()
                except Exception:
                    pass

    thread = threading.Thread(target=_cleanup_worker, daemon=True)
    thread.start()
    return stop_event


if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "5000"))
    cleanup_stop = start_room_cleanup_thread()
    server = create_server(host, port)
    print(f"Serving Inventory Management (http.server) on http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        cleanup_stop.set()
        server.server_close()
