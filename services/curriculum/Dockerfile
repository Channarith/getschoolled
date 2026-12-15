# Build context = repo root (needs packages/shared and sample-curriculum).
FROM python:3.11-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY packages/shared /app/packages/shared
COPY VERSION /app/VERSION
COPY services/curriculum/requirements.txt /app/services/curriculum/requirements.txt
RUN pip install --no-cache-dir -e '/app/packages/shared[object-store]' \
    && pip install --no-cache-dir -r /app/services/curriculum/requirements.txt \
    && python -c 'import boto3, botocore, redis, numpy, pypdf, bs4, requests, psycopg'
COPY services/curriculum /app/services/curriculum
COPY sample-curriculum /app/sample-curriculum
# Pre-translated audio courses (interim: replace with a volume once the full batch is done).
COPY data/course_translations /app/course_translations
ENV AOEP_COURSE_TRANSLATION_DIR=/app/course_translations
ENV PYTHONPATH=/app/services/curriculum/src
WORKDIR /app/services/curriculum
EXPOSE 8000
CMD ["uvicorn", "curriculum.main:app", "--host", "0.0.0.0", "--port", "8000"]
