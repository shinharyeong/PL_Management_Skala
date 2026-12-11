# 저장소 루트를 빌드 컨텍스트로 쓴다(다른 서비스와 같다): docker build -f goal-agent/Dockerfile .
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app/server
WORKDIR /app
COPY goal-agent/requirements.txt ./
COPY shared /tmp/shared
RUN pip install --no-cache-dir -r requirements.txt && useradd --uid 10001 --create-home agent
RUN pip install --no-cache-dir /tmp/shared && rm -rf /tmp/shared
COPY goal-agent/server ./server
COPY goal-agent/web ./web
COPY goal-agent/config ./config
USER 10001
EXPOSE 18700
CMD ["python", "-B", "-m", "uvicorn", "goal_agent.app:app", "--host", "0.0.0.0", "--port", "18700", "--no-access-log"]
