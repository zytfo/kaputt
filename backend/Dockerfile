# Build from the repo root: docker build -f backend/Dockerfile .
# (the backend reads chain/KaputtRegistry.json next to backend/)
FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/opt/venv PATH=/opt/venv/bin:$PATH

WORKDIR /srv/backend
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY backend/ ./
COPY chain/KaputtRegistry.json /srv/chain/KaputtRegistry.json

ARG GIT_SHA=dev
ENV UPLOADS_DIR=/data/uploads RUN_SCHEDULER=true GIT_SHA=$GIT_SHA
VOLUME /data
EXPOSE 8000
# One worker: the follow-up scheduler and the chain anchor run inside the app process.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
