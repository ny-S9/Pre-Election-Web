FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
# Litestream copies the database to cloud storage all the time, and restores it when the host restarts
RUN curl -fsSL https://github.com/benbjohnson/litestream/releases/download/v0.3.13/litestream-v0.3.13-linux-amd64.tar.gz | tar -xz -C /usr/local/bin litestream
WORKDIR /app
COPY . .
ENV DB_PATH=/tmp/murangapoll.db
CMD ["sh", "start.sh"]
