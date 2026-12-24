FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends nodejs npm fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
RUN npm install --prefix /opt/bi-tools eslint@9
WORKDIR /app/ai-service
COPY ai-service/requirements.txt ai-service/requirements-tools.txt ./
RUN pip install --no-cache-dir -r requirements.txt && python -m venv /opt/semgrep && /opt/semgrep/bin/pip install --no-cache-dir -r requirements-tools.txt
ENV PATH="/usr/local/bin:/opt/semgrep/bin:$PATH"
COPY ai-service/app ./app
COPY ai-service/tools ./tools
ENV STORAGE_DIR=/app/storage
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
