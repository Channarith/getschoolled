# Build context = repo root (needs packages/shared).
FROM python:3.11-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY packages/shared /app/packages/shared
COPY VERSION /app/VERSION
COPY services/billing/requirements.txt /app/services/billing/requirements.txt
RUN pip install --no-cache-dir -e /app/packages/shared \
    && pip install --no-cache-dir -r /app/services/billing/requirements.txt \
    && python -c 'import redis'
COPY services/billing /app/services/billing
ENV PYTHONPATH=/app/services/billing/src
WORKDIR /app/services/billing
EXPOSE 8000
CMD ["uvicorn", "billing.main:app", "--host", "0.0.0.0", "--port", "8000"]
