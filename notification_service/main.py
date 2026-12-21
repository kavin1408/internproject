import os
import sqlite3
import threading
import time
from datetime import datetime, timezone
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("NOTIFICATION_DB_PATH", os.path.join(BASE_DIR, "notifications.db"))
INTERNAL_SERVICE_KEY = os.environ.get(
    "INTERNAL_SERVICE_KEY", "inventory-internal-service-key-2026"
)
SERVICE_PORT = int(os.environ.get("NOTIFICATION_SERVICE_PORT", "8001"))
STARTED_AT = time.monotonic()

_db_lock = threading.Lock()


def utc_now_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_notification_db() -> None:
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    with _db_lock:
        with get_conn() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS notifications (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    item_id INTEGER,
                    item_name TEXT NOT NULL,
                    quantity INTEGER NOT NULL,
                    threshold INTEGER NOT NULL DEFAULT 10,
                    severity TEXT NOT NULL DEFAULT 'warning',
                    source TEXT NOT NULL DEFAULT 'cron-worker',
                    message TEXT NOT NULL,
                    is_read INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS request_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    method TEXT NOT NULL,
                    path TEXT NOT NULL,
                    source TEXT NOT NULL,
                    status_code INTEGER NOT NULL,
                    detail TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.commit()


def log_service_request(method: str, path: str, source: str, status_code: int, detail: str) -> None:
    with _db_lock:
        with get_conn() as conn:
            conn.execute(
                """
                INSERT INTO request_logs (method, path, source, status_code, detail, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (method, path, source, status_code, detail[:300], utc_now_str()),
            )
            conn.commit()


def verify_internal_key(x_internal_service_key: Optional[str] = Header(default=None)) -> None:
    if not x_internal_service_key or x_internal_service_key != INTERNAL_SERVICE_KEY:
        raise HTTPException(
            status_code=403,
            detail="Forbidden: invalid or missing internal service key.",
        )


class NotifyPayload(BaseModel):
    item_id: Optional[int] = None
    item_name: str = Field(..., min_length=1, max_length=120)
    quantity: int = Field(..., ge=0)
    threshold: int = Field(default=10, ge=1)
    severity: str = Field(default="warning", pattern="^(info|warning|critical)$")
    source: str = Field(default="cron-worker", min_length=1, max_length=64)
    message: Optional[str] = Field(default=None, max_length=500)


app = FastAPI(
    title="Inventory Notification Microservice",
    version="1.0.0",
    description="Independent FastAPI microservice storing and serving low-stock alerts.",
)


@app.on_event("startup")
def on_startup() -> None:
    init_notification_db()


@app.get("/health")
def health_check():
    init_notification_db()
    with _db_lock:
        with get_conn() as conn:
            total_alerts = conn.execute("SELECT COUNT(*) FROM notifications").fetchone()[0]
            unread_alerts = conn.execute(
                "SELECT COUNT(*) FROM notifications WHERE is_read = 0"
            ).fetchone()[0]
            total_requests = conn.execute("SELECT COUNT(*) FROM request_logs").fetchone()[0]
    return {
        "status": "healthy",
        "service": "notification-service",
        "framework": "FastAPI",
        "port": SERVICE_PORT,
        "database": f"sqlite ({os.path.basename(DB_PATH)})",
        "total_alerts": total_alerts,
        "unread_alerts": unread_alerts,
        "total_requests": total_requests,
        "uptime_seconds": round(time.monotonic() - STARTED_AT, 1),
        "checked_at": utc_now_str(),
    }


@app.post("/notify", status_code=201, dependencies=[Depends(verify_internal_key)])
def create_notification(payload: NotifyPayload, request: Request):
    init_notification_db()
    created_at = utc_now_str()
    severity = "critical" if payload.quantity == 0 else payload.severity
    alert_message = (
        payload.message.strip()
        if payload.message and payload.message.strip()
        else f'Low stock alert: "{payload.item_name}" has {payload.quantity} unit(s) left (threshold < {payload.threshold}).'
    )

    with _db_lock:
        with get_conn() as conn:
            # Avoid creating duplicate unread alerts for the exact same item_id & quantity
            if payload.item_id is not None:
                existing = conn.execute(
                    """
                    SELECT id, item_id, item_name, quantity, threshold, severity, source, message, is_read, created_at
                    FROM notifications
                    WHERE item_id = ? AND quantity = ? AND is_read = 0
                    ORDER BY id DESC LIMIT 1
                    """,
                    (payload.item_id, payload.quantity),
                ).fetchone()
                if existing:
                    alert_dict = dict(existing)
                    alert_dict["is_read"] = bool(alert_dict["is_read"])
                    conn.execute(
                        """
                        INSERT INTO request_logs (method, path, source, status_code, detail, created_at)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (
                            "POST",
                            str(request.url.path),
                            payload.source,
                            200,
                            f"Deduplicated existing unread alert #{alert_dict['id']} for {payload.item_name} (qty={payload.quantity})",
                            created_at,
                        ),
                    )
                    conn.commit()
                    return {
                        "success": True,
                        "deduplicated": True,
                        "message": "Existing unread alert already recorded for this stock level.",
                        "alert": alert_dict,
                    }

            cur = conn.execute(
                """
                INSERT INTO notifications (item_id, item_name, quantity, threshold, severity, source, message, is_read, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
                """,
                (
                    payload.item_id,
                    payload.item_name.strip(),
                    payload.quantity,
                    payload.threshold,
                    severity,
                    payload.source.strip(),
                    alert_message,
                    created_at,
                ),
            )
            new_id = cur.lastrowid
            row = conn.execute(
                """
                SELECT id, item_id, item_name, quantity, threshold, severity, source, message, is_read, created_at
                FROM notifications WHERE id = ?
                """,
                (new_id,),
            ).fetchone()
            conn.execute(
                """
                INSERT INTO request_logs (method, path, source, status_code, detail, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    "POST",
                    str(request.url.path),
                    payload.source,
                    201,
                    f"Stored alert #{new_id}: {payload.item_name} (qty={payload.quantity})",
                    created_at,
                ),
            )
            conn.commit()

    alert_dict = dict(row)
    alert_dict["is_read"] = bool(alert_dict["is_read"])
    return {
        "success": True,
        "deduplicated": False,
        "message": "Notification processed and stored.",
        "alert": alert_dict,
    }


@app.get("/alerts", dependencies=[Depends(verify_internal_key)])
def list_alerts(
    limit: int = Query(default=50, ge=1, le=200),
    unread_only: bool = Query(default=False),
):
    init_notification_db()
    with _db_lock:
        with get_conn() as conn:
            where = "WHERE is_read = 0" if unread_only else ""
            rows = conn.execute(
                f"""
                SELECT id, item_id, item_name, quantity, threshold, severity, source, message, is_read, created_at
                FROM notifications
                {where}
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
            unread_count = conn.execute(
                "SELECT COUNT(*) FROM notifications WHERE is_read = 0"
            ).fetchone()[0]
            total_count = conn.execute("SELECT COUNT(*) FROM notifications").fetchone()[0]
            req_rows = conn.execute(
                """
                SELECT id, method, path, source, status_code, detail, created_at
                FROM request_logs
                ORDER BY id DESC
                LIMIT 25
                """
            ).fetchall()

    alerts = []
    for r in rows:
        item = dict(r)
        item["is_read"] = bool(item["is_read"])
        alerts.append(item)

    return {
        "success": True,
        "total": total_count,
        "unread_count": unread_count,
        "alerts": alerts,
        "recent_requests": [dict(r) for r in req_rows],
    }


@app.patch("/alerts/{alert_id}/read", dependencies=[Depends(verify_internal_key)])
def mark_alert_read(alert_id: int):
    init_notification_db()
    with _db_lock:
        with get_conn() as conn:
            cur = conn.execute(
                "UPDATE notifications SET is_read = 1 WHERE id = ?",
                (alert_id,),
            )
            if cur.rowcount == 0:
                raise HTTPException(status_code=404, detail="Notification alert not found.")
            row = conn.execute(
                """
                SELECT id, item_id, item_name, quantity, threshold, severity, source, message, is_read, created_at
                FROM notifications WHERE id = ?
                """,
                (alert_id,),
            ).fetchone()
            conn.commit()
    item = dict(row)
    item["is_read"] = bool(item["is_read"])
    return {"success": True, "alert": item}


@app.post("/alerts/read-all", dependencies=[Depends(verify_internal_key)])
def mark_all_read():
    init_notification_db()
    with _db_lock:
        with get_conn() as conn:
            cur = conn.execute("UPDATE notifications SET is_read = 1 WHERE is_read = 0")
            conn.commit()
            updated = cur.rowcount
    return {"success": True, "marked_read": updated}


if __name__ == "__main__":
    import uvicorn

    init_notification_db()
    uvicorn.run(app, host="127.0.0.1", port=SERVICE_PORT)

