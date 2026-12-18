import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from . import db, errors
from .errors import ApiError
from .config import BACKEND_DIR, settings
from .agent import follow_up
from .routes import admin, chain, events, preview, reports, voice, worker
from .spa import SpaStaticFiles, dist_dir


@asynccontextmanager
async def lifespan(_: FastAPI):
    await db.pool.open()
    await db.apply_schema()
    await events.broadcaster.start()
    from .agent import anchor

    tasks = [asyncio.create_task(follow_up.scheduler()), asyncio.create_task(anchor.loop())] \
        if settings.run_scheduler else []
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        from .voice import host as voice_host

        await voice_host.stop_all()
        await events.broadcaster.stop()
        await db.pool.close()


app = FastAPI(title="Kaputt API", lifespan=lifespan)
errors.install(app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:5174"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health():
    # provider details only via the admin-protected /api/admin/providers
    return {"ok": True, "report_preview": preview.available(), "version": settings.git_sha}


app.include_router(admin.router)
app.include_router(chain.router)
app.include_router(preview.router)  # before reports: /reports/preview vs /reports/{id}
app.include_router(reports.router)
app.include_router(events.router)
app.include_router(voice.router)
app.include_router(worker.router)


@app.get("/voice-test", include_in_schema=False)
async def voice_test_page():
    """Developer page for trying Percept-1 live; only in demo mode."""
    if not settings.demo_mode:
        raise ApiError(404, "not_found", "not found")
    return FileResponse(BACKEND_DIR / "app" / "static" / "voice-test.html")


@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
async def unknown_api(path: str):
    raise ApiError(404, "not_found", f"no such endpoint: /api/{path}")

settings.uploads_dir.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=settings.uploads_dir), name="uploads")
if admin_dist := dist_dir("admin"):
    app.mount("/admin", SpaStaticFiles(directory=admin_dist, html=True), name="admin")
if client_dist := dist_dir("client"):
    app.mount("/", SpaStaticFiles(directory=client_dist, html=True), name="client")
