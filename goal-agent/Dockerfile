FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app/server
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt && useradd --uid 10001 --create-home agent
COPY server ./server
COPY web ./web
COPY config ./config
USER 10001
EXPOSE 18700
CMD ["python", "-B", "-m", "uvicorn", "goal_agent.app:app", "--host", "0.0.0.0", "--port", "18700", "--no-access-log"]
