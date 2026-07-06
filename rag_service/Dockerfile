# RAG service (Python + FastAPI)
FROM python:3.12-slim

WORKDIR /app

# Cài dependencies
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy source
COPY . .

EXPOSE 4000

# API tìm kiếm. Consumer xử lý embedding chạy ở service rag_consumer (override command).
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "4000"]
