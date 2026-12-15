# Build context = repo root (needs packages/shared).
FROM python:3.11-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
# OpenCV runtime needs libGL/libglib even for the headless wheel's deps.
# ffmpeg decodes browser/phone voice samples (webm/opus, mp4/aac, m4a).
RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 ffmpeg && rm -rf /var/lib/apt/lists/*
COPY packages/shared /app/packages/shared
COPY VERSION /app/VERSION
COPY services/perception/requirements.txt /app/services/perception/requirements.txt
RUN pip install --no-cache-dir -e /app/packages/shared \
    && pip install --no-cache-dir -r /app/services/perception/requirements.txt \
    && python -c 'import cv2, onnxruntime, numpy, sherpa_onnx, redis'
# YuNet, SFace, and the speaker-embedding model are gitignored. Bake them
# here so face or voice enrollment never depends on a runtime GitHub download.
# URLs and checksum verification live in aoep_shared.
ENV VISION_MODEL_DIR=/opt/aoep/vision-models
RUN python3 -c "from aoep_shared.vision.models import ensure_models; from aoep_shared.voice_identity import resolve_model_path; ensure_models(); resolve_model_path()"
COPY services/perception /app/services/perception
ENV PYTHONPATH=/app/services/perception/src
WORKDIR /app/services/perception
EXPOSE 8000
CMD ["uvicorn", "perception.main:app", "--host", "0.0.0.0", "--port", "8000"]
