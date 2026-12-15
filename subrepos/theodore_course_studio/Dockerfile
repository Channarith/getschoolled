# Build context = repo root (needs packages/shared and the studio package).
FROM python:3.12-slim

WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HOME=/tmp \
    THEODORE_COURSE_STUDIO_DATA=/tmp/course-studio

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

COPY packages/shared /app/packages/shared
RUN pip install --no-cache-dir /app/packages/shared

COPY subrepos/theodore_course_studio/pyproject.toml /app/pyproject.toml
COPY subrepos/theodore_course_studio/src /app/src
# The repo keeps this file as a symlink into apps/web; COPY would not replace it, and StaticFiles will not follow it.
RUN rm -f /app/src/theodore_course_studio/voice_static/drivers-ed-intro.mp4
COPY apps/web/public/video/drivers-ed-intro.mp4 /app/src/theodore_course_studio/voice_static/drivers-ed-intro.mp4
# Driver's ed overlays. The package path inside the image has no repo VERSION
# file, so the loader uses this directory instead of walking parents.
COPY data/cert_machine /app/data/cert_machine
ENV AOEP_CERT_MACHINE_DIR=/app/data/cert_machine
# voices extra is edge-tts, so narration still speaks when the speech gateway
# is down. The demo page falls back to the device voice only if that fails too.
RUN pip install --no-cache-dir -e ".[voices]" \
    && python -c 'import edge_tts'

EXPOSE 8040
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8040/health >/dev/null || exit 1

CMD ["uvicorn", "theodore_course_studio.main:app", "--host", "0.0.0.0", "--port", "8040"]
