import json
import os
import sqlite3
import threading
import time
from datetime import datetime, timezone
from typing import Optional

import httpx
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger
from fastapi import Depends, FastAPI, Header, HTTPException

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("CRON_DB_PATH", os.path.join(BASE_DIR, "cron_state.db"))
MAIN_BACKEND_URL = os.environ.get("MAIN_BACKEND_URL", "http://127.0.0.1:5000").rstrip("/")
NOTIFICATION_SERVICE_URL = os.environ.get(
    "NOTIFICATION_SERVICE_URL", "http://127.0.0.1:8001"
).rstrip("/")
INTERNAL_SERVICE_KEY = os.environ.get(
    "INTERNAL_SERVICE_KEY", "inventory-internal-service-key-2026"
)
CRON_SERVICE_PORT = int(os.environ.get("CRON_SERVICE_PORT", "8002"))
STARTED_AT = time.monotonic()

_db_lock = threading.Lock()
_scheduler_lock = threading.Lock()

JOB_CATALOG = {
    "low_stock_monitor": {
        "name": "Low-Stock Monitor",
        "description": "Checks inventory via REST API and sends alerts to the Notification Microservice when quantity < threshold (default 10).",
        "interval": "Every 1 minute",
    },
    "daily_inventory_report": {
        "name": "Daily Inventory Report",
        "description": "Generates and stores a daily inventory valuation and low-stock summary report.",
        "interval": "Daily at 00:00 UTC",
    },
    "system_monitoring": {
        "name": "System Monitoring",
        "description": "Audits scheduled job success/failure rates and verifies Main Backend and Notification Microservice health.",
        "interval": "Every 1 minute",
    },
}


def utc_now_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_cron_db() -> None:
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    with _db_lock:
        with get_conn() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS job_states (
                    job_id TEXT PRIMARY KEY,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    last_status TEXT NOT NULL DEFAULT 'idle',
                    last_run TEXT
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS job_executions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    job_id TEXT NOT NULL,
                    job_name TEXT NOT NULL,
                    status TEXT NOT NULL,
                    duration_ms INTEGER NOT NULL DEFAULT 0,
                    summary TEXT NOT NULL,
                    error_message TEXT NOT NULL DEFAULT '',
                    executed_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS daily_reports (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    report_date TEXT NOT NULL,
                    total_items INTEGER NOT NULL,
                    total_units INTEGER NOT NULL,
                    total_value REAL NOT NULL,
                    low_stock_count INTEGER NOT NULL,
                    report_json TEXT NOT NULL,
                    generated_at TEXT NOT NULL
                )
                """
            )
            for job_id in JOB_CATALOG:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO job_states (job_id, enabled, last_status, last_run)
                    VALUES (?, 1, 'idle', NULL)
                    """,
                    (job_id,),
                )
            conn.commit()


def verify_internal_key(x_internal_service_key: Optional[str] = Header(default=None)) -> None:
    if not x_internal_service_key or x_internal_service_key != INTERNAL_SERVICE_KEY:
        raise HTTPException(
            status_code=403,
            detail="Forbidden: invalid or missing internal service key.",
        )


def _record_execution(
    job_id: str,
    status: str,
    duration_ms: int,
    summary: str,
    error_message: str = "",
) -> dict:
    executed_at = utc_now_str()
    job_name = JOB_CATALOG[job_id]["name"]
    with _db_lock:
        with get_conn() as conn:
            cur = conn.execute(
                """
                INSERT INTO job_executions (job_id, job_name, status, duration_ms, summary, error_message, executed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (job_id, job_name, status, duration_ms, summary, error_message, executed_at),
            )
            exec_id = cur.lastrowid
            conn.execute(
                """
                UPDATE job_states
                SET last_status = ?, last_run = ?
                WHERE job_id = ?
                """,
                (status, executed_at, job_id),
            )
            conn.commit()
    return {
        "id": exec_id,
        "job_id": job_id,
        "job_name": job_name,
        "status": status,
        "duration_ms": duration_ms,
        "summary": summary,
        "error_message": error_message,
        "executed_at": executed_at,
    }


def fetch_inventory_snapshot() -> tuple[list[dict], int]:
    """Read inventory items and threshold from the Main Backend over REST."""
    with httpx.Client(timeout=5.0, trust_env=False) as client:
        resp = client.get(
            f"{MAIN_BACKEND_URL}/api/internal/inventory-snapshot",
            headers={"X-Internal-Service-Key": INTERNAL_SERVICE_KEY},
        )
        resp.raise_for_status()
        payload = resp.json()
    return payload.get("items", []), int(payload.get("low_stock_threshold", 10))


def run_low_stock_monitor() -> dict:
    started = time.monotonic()
    try:
        items, threshold = fetch_inventory_snapshot()
        low_items = [item for item in items if int(item.get("quantity", 0)) < threshold]
        notified = 0
        deduplicated = 0

        if low_items:
            with httpx.Client(timeout=5.0, trust_env=False) as client:
                for item in low_items:
                    qty = int(item.get("quantity", 0))
                    resp = client.post(
                        f"{NOTIFICATION_SERVICE_URL}/notify",
                        headers={"X-Internal-Service-Key": INTERNAL_SERVICE_KEY},
                        json={
                            "item_id": item["id"],
                            "item_name": item["name"],
                            "quantity": qty,
                            "threshold": threshold,
                            "severity": "critical" if qty == 0 else "warning",
                            "source": "cron_worker:low_stock_monitor",
                            "message": f'Low stock detected by Cron Worker: "{item["name"]}" has {qty} unit(s) remaining (threshold < {threshold}).',
                        },
                    )
                    resp.raise_for_status()
                    if resp.json().get("deduplicated"):
                        deduplicated += 1
                    else:
                        notified += 1

        duration_ms = int((time.monotonic() - started) * 1000)
        summary = (
            f"Scanned {len(items)} item(s) (threshold < {threshold}): "
            f"{len(low_items)} low-stock, {notified} new alert(s) sent, {deduplicated} already active."
        )
        return _record_execution("low_stock_monitor", "success", duration_ms, summary)
    except Exception as exc:
        duration_ms = int((time.monotonic() - started) * 1000)
        return _record_execution(
            "low_stock_monitor",
            "failed",
            duration_ms,
            "Low-stock monitoring cycle failed.",
            error_message=str(exc),
        )


def run_daily_inventory_report() -> dict:
    started = time.monotonic()
    try:
        items, threshold = fetch_inventory_snapshot()
        total_items = len(items)
        total_units = sum(int(item.get("quantity", 0)) for item in items)
        total_value = round(
            sum(float(item.get("price", 0.0)) * int(item.get("quantity", 0)) for item in items),
            2,
        )
        low_items = [
            {
                "id": item["id"],
                "name": item["name"],
                "quantity": int(item.get("quantity", 0)),
                "price": float(item.get("price", 0.0)),
            }
            for item in items
            if int(item.get("quantity", 0)) < threshold
        ]
        generated_at = utc_now_str()
        report_date = generated_at[:10]
        report_body = {
            "report_date": report_date,
            "generated_at": generated_at,
            "threshold": threshold,
            "total_items": total_items,
            "total_units": total_units,
            "total_value": total_value,
            "low_stock_count": len(low_items),
            "low_stock_items": low_items,
        }

        with _db_lock:
            with get_conn() as conn:
                conn.execute(
                    """
                    INSERT INTO daily_reports (report_date, total_items, total_units, total_value, low_stock_count, report_json, generated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        report_date,
                        total_items,
                        total_units,
                        total_value,
                        len(low_items),
                        json.dumps(report_body),
                        generated_at,
                    ),
                )
                conn.commit()

        duration_ms = int((time.monotonic() - started) * 1000)
        summary = (
            f"Generated daily report for {report_date}: {total_items} item(s), "
            f"{total_units} total units, ${total_value:.2f} value, {len(low_items)} low-stock."
        )
        return _record_execution("daily_inventory_report", "success", duration_ms, summary)
    except Exception as exc:
        duration_ms = int((time.monotonic() - started) * 1000)
        return _record_execution(
            "daily_inventory_report",
            "failed",
            duration_ms,
            "Daily inventory report generation failed.",
            error_message=str(exc),
        )


def run_system_monitoring() -> dict:
    started = time.monotonic()
    try:
        with httpx.Client(timeout=3.0, trust_env=False) as client:
            main_res = client.get(f"{MAIN_BACKEND_URL}/api/health")
            notif_res = client.get(f"{NOTIFICATION_SERVICE_URL}/health")
        main_ok = main_res.status_code == 200
        notif_ok = notif_res.status_code == 200

        with _db_lock:
            with get_conn() as conn:
                counts = conn.execute(
                    """
                    SELECT
                        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS ok_count,
                        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS fail_count
                    FROM job_executions
                    """
                ).fetchone()
        ok_count = int(counts["ok_count"] or 0)
        fail_count = int(counts["fail_count"] or 0)

        duration_ms = int((time.monotonic() - started) * 1000)
        summary = (
            f"Recorded executions: {ok_count} success / {fail_count} failed. "
            f"Main Backend={'OK' if main_ok else 'DOWN'}, Notification Service={'OK' if notif_ok else 'DOWN'}."
        )
        status = "success" if (main_ok and notif_ok) else "failed"
        err = "" if status == "success" else "One or more upstream services did not return HTTP 200 /health."
        return _record_execution("system_monitoring", status, duration_ms, summary, error_message=err)
    except Exception as exc:
        duration_ms = int((time.monotonic() - started) * 1000)
        return _record_execution(
            "system_monitoring",
            "failed",
            duration_ms,
            "System monitoring probe failed.",
            error_message=str(exc),
        )


JOB_RUNNERS = {
    "low_stock_monitor": run_low_stock_monitor,
    "daily_inventory_report": run_daily_inventory_report,
    "system_monitoring": run_system_monitoring,
}

scheduler = BackgroundScheduler(timezone="UTC")


def ensure_scheduler_started() -> None:
    init_cron_db()
    with _scheduler_lock:
        if scheduler.running:
            return
        scheduler.add_job(
            run_low_stock_monitor,
            trigger=IntervalTrigger(minutes=1),
            id="low_stock_monitor",
            replace_existing=True,
            max_instances=1,
        )
        scheduler.add_job(
            run_daily_inventory_report,
            trigger=CronTrigger(hour=0, minute=0),
            id="daily_inventory_report",
            replace_existing=True,
            max_instances=1,
        )
        scheduler.add_job(
            run_system_monitoring,
            trigger=IntervalTrigger(minutes=1),
            id="system_monitoring",
            replace_existing=True,
            max_instances=1,
        )
        scheduler.start()

        # Sync persisted enable/disable state with APScheduler
        with _db_lock:
            with get_conn() as conn:
                rows = conn.execute("SELECT job_id, enabled FROM job_states").fetchall()
                report_count = conn.execute("SELECT COUNT(*) FROM daily_reports").fetchone()[0]
        for row in rows:
            if not row["enabled"]:
                scheduler.pause_job(row["job_id"])

        # Run an initial pass in background only if no reports exist yet and not in unit testing
        if report_count == 0 and not os.environ.get("CRON_SKIP_INITIAL_RUN"):
            threading.Thread(target=run_daily_inventory_report, daemon=True).start()


app = FastAPI(
    title="Inventory APScheduler Cron Worker",
    version="1.0.0",
    description="Scheduled background worker for low-stock monitoring, daily reports, and execution monitoring.",
)


@app.on_event("startup")
def on_startup() -> None:
    ensure_scheduler_started()


@app.on_event("shutdown")
def on_shutdown() -> None:
    with _scheduler_lock:
        if scheduler.running:
            scheduler.shutdown(wait=False)


@app.get("/health")
def health_check():
    init_cron_db()
    with _db_lock:
        with get_conn() as conn:
            exec_total = conn.execute("SELECT COUNT(*) FROM job_executions").fetchone()[0]
            report_total = conn.execute("SELECT COUNT(*) FROM daily_reports").fetchone()[0]
    return {
        "status": "healthy" if scheduler.running else "initializing",
        "service": "cron-worker",
        "scheduler": "APScheduler (BackgroundScheduler)",
        "port": CRON_SERVICE_PORT,
        "database": f"sqlite ({os.path.basename(DB_PATH)})",
        "total_executions": exec_total,
        "total_reports": report_total,
        "uptime_seconds": round(time.monotonic() - STARTED_AT, 1),
        "checked_at": utc_now_str(),
    }


@app.get("/jobs", dependencies=[Depends(verify_internal_key)])
def get_jobs_dashboard():
    init_cron_db()
    with _db_lock:
        with get_conn() as conn:
            states = {
                row["job_id"]: dict(row)
                for row in conn.execute(
                    "SELECT job_id, enabled, last_status, last_run FROM job_states"
                ).fetchall()
            }
            logs = [
                dict(row)
                for row in conn.execute(
                    """
                    SELECT id, job_id, job_name, status, duration_ms, summary, error_message, executed_at
                    FROM job_executions
                    ORDER BY id DESC
                    LIMIT 40
                    """
                ).fetchall()
            ]
            latest_report_row = conn.execute(
                """
                SELECT id, report_date, total_items, total_units, total_value, low_stock_count, report_json, generated_at
                FROM daily_reports
                ORDER BY id DESC
                LIMIT 1
                """
            ).fetchone()
            counts = conn.execute(
                """
                SELECT
                    SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS ok_count,
                    SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS fail_count
                FROM job_executions
                """
            ).fetchone()

    jobs = []
    for job_id, meta in JOB_CATALOG.items():
        st = states.get(job_id, {})
        ap_job = scheduler.get_job(job_id) if scheduler.running else None
        next_run_dt = ap_job.next_run_time if ap_job else None
        enabled = bool(st.get("enabled", 1))
        jobs.append(
            {
                "id": job_id,
                "name": meta["name"],
                "description": meta["description"],
                "interval": meta["interval"],
                "enabled": enabled,
                "status": "paused" if not enabled else (st.get("last_status") or "scheduled"),
                "last_run": st.get("last_run"),
                "next_run": (
                    next_run_dt.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
                    if next_run_dt
                    else None
                ),
            }
        )

    latest_report = None
    if latest_report_row:
        try:
            latest_report = json.loads(latest_report_row["report_json"])
        except json.JSONDecodeError:
            latest_report = dict(latest_report_row)

    return {
        "success": True,
        "scheduler_running": scheduler.running,
        "jobs": jobs,
        "latest_report": latest_report,
        "execution_logs": logs,
        "stats": {
            "total_success": int(counts["ok_count"] or 0),
            "total_failed": int(counts["fail_count"] or 0),
        },
    }


@app.post("/jobs/{job_id}/toggle", dependencies=[Depends(verify_internal_key)])
def toggle_job(job_id: str):
    if job_id not in JOB_CATALOG:
        raise HTTPException(status_code=404, detail="Scheduled job not found.")
    init_cron_db()
    with _db_lock:
        with get_conn() as conn:
            row = conn.execute(
                "SELECT enabled FROM job_states WHERE job_id = ?", (job_id,)
            ).fetchone()
            new_enabled = 0 if (row and row["enabled"]) else 1
            conn.execute(
                "UPDATE job_states SET enabled = ? WHERE job_id = ?",
                (new_enabled, job_id),
            )
            conn.commit()

    if scheduler.running and scheduler.get_job(job_id):
        if new_enabled:
            scheduler.resume_job(job_id)
        else:
            scheduler.pause_job(job_id)

    return {
        "success": True,
        "job_id": job_id,
        "enabled": bool(new_enabled),
        "message": f'{JOB_CATALOG[job_id]["name"]} {"enabled" if new_enabled else "paused"}.',
    }


@app.post("/jobs/{job_id}/run", dependencies=[Depends(verify_internal_key)])
def trigger_job_now(job_id: str):
    runner = JOB_RUNNERS.get(job_id)
    if not runner:
        raise HTTPException(status_code=404, detail="Scheduled job not found.")
    init_cron_db()
    result = runner()
    return {
        "success": result["status"] == "success",
        "execution": result,
    }


if __name__ == "__main__":
    import uvicorn

    ensure_scheduler_started()
    uvicorn.run(app, host="127.0.0.1", port=CRON_SERVICE_PORT)

