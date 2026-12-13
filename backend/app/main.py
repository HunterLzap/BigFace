from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import PROJECT_ROOT
from .db import init_db
from .http_client import close_http_client
from .routers import admin, auth, call_ws, drills, home, sessions


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    try:
        yield
    finally:
        await close_http_client()


app = FastAPI(title="BigFace Oral Tutor", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(admin.router)
app.include_router(auth.router)
app.include_router(drills.router)
app.include_router(home.router)
app.include_router(sessions.router)
app.include_router(call_ws.router)


APP_VERSION = "0.2.0"


@app.get("/api/health")
async def health() -> dict:
    return {"ok": True, "version": APP_VERSION}


# Serve built PWA frontend when present (single-container production mode)
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        # Handle relative asset/manifest requests when visiting /admin/ with trailing slash
        if full_path.startswith("admin/"):
            sub_candidate = FRONTEND_DIST / full_path.removeprefix("admin/")
            if sub_candidate.is_file():
                return FileResponse(str(sub_candidate))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
