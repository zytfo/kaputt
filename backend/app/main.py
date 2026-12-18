from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from . import db, errors, providers
from .config import settings
from .routes import admin, reports
from .spa import SpaStaticFiles, dist_dir


@asynccontextmanager
async def lifespan(_: FastAPI):
    await db.pool.open()
    await db.apply_schema()
    try:
        yield
    finally:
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
    return {"ok": True, "providers": providers.state()}


app.include_router(admin.router)
app.include_router(reports.router)

settings.uploads_dir.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=settings.uploads_dir), name="uploads")
if admin_dist := dist_dir("admin"):
    app.mount("/admin", SpaStaticFiles(directory=admin_dist, html=True), name="admin")
if client_dist := dist_dir("client"):
    app.mount("/", SpaStaticFiles(directory=client_dist, html=True), name="client")
