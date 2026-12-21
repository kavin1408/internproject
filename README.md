# Inventory Management, Live Chat & Architecture Hub

Full-stack web application combining a Python Monolith (`http.server` + RFC 6455 WebSockets + PostgreSQL), a React + Vite + Tailwind CSS frontend, an independent FastAPI Notification Microservice, and an APScheduler Cron Worker.

## Services & Ports

| Service | Port | Command |
| :--- | :--- | :--- |
| React + Vite Frontend | `5173` | `cd frontend && npm run dev` |
| Main Monolith Backend | `5000` | `.\.venv\Scripts\python.exe app.py` |
| Notification Microservice (FastAPI) | `8001` | `.\.venv\Scripts\python.exe notification_service\main.py` |
| Cron Worker (APScheduler + FastAPI) | `8002` | `.\.venv\Scripts\python.exe cron_worker\main.py` |
| PostgreSQL (`inventory`) | `5432` | `docker start inventory-postgres` |

## Running Tests

```powershell
.\.venv\Scripts\python.exe -m pytest test_app.py -v
```

```powershell
cd frontend
npm run build
```
