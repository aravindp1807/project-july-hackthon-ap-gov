FROM node:20-alpine AS web
WORKDIR /w
COPY frontend/package*.json ./
RUN npm ci
COPY frontend ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY backend/requirements.txt backend/
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend backend
COPY --from=web /w/dist frontend/dist
ENV HOST=0.0.0.0
EXPOSE 8000
CMD ["python", "backend/main.py"]
