# Build context = repo root (needs packages/shared).
FROM python:3.11-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY packages/shared /app/packages/shared
COPY VERSION /app/VERSION
COPY services/speech/requirements.txt /app/services/speech/requirements.txt
RUN pip install --no-cache-dir -e /app/packages/shared \
    && pip install --no-cache-dir -r /app/services/speech/requirements.txt \
    && python -c 'import edge_tts, redis'
COPY services/speech /app/services/speech
ENV PYTHONPATH=/app/services/speech/src
WORKDIR /app/services/speech
EXPOSE 8000
CMD ["uvicorn", "speech_gw.main:app", "--host", "0.0.0.0", "--port", "8000"]
