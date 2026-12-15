# Build context = repo root (needs packages/shared).
FROM python:3.11-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY packages/shared /app/packages/shared
COPY VERSION /app/VERSION
COPY services/identity/requirements.txt /app/services/identity/requirements.txt
RUN pip install --no-cache-dir -e '/app/packages/shared[object-store]' \
    && pip install --no-cache-dir -r /app/services/identity/requirements.txt \
    && python -c 'import boto3, botocore, redis, jwt, cryptography'
COPY services/identity /app/services/identity
# Machine translations the staff review page shows (interim: a volume later).
COPY data/course_translations /app/course_translations
ENV AOEP_COURSE_TRANSLATION_DIR=/app/course_translations
ENV PYTHONPATH=/app/services/identity/src
WORKDIR /app/services/identity
EXPOSE 8000
CMD ["uvicorn", "identity.main:app", "--host", "0.0.0.0", "--port", "8000"]
