#!/bin/sh
if [ -n "$BUCKET" ]; then
  # 1) bring back the saved database if the bucket already has one
  litestream restore -if-db-not-exists -if-replica-exists -config litestream.yml "$DB_PATH"
  # 2) first deploy only: no saved copy yet, so start from your own database (seed.db) if you included it
  if [ ! -f "$DB_PATH" ] && [ -f seed.db ]; then
    echo "First start: using seed.db as the starting database"
    cp seed.db "$DB_PATH"
  fi
  exec litestream replicate -config litestream.yml -exec "python3 server.py"
else
  echo "WARNING: BUCKET is not set. Data will NOT survive a restart."
  [ ! -f "$DB_PATH" ] && [ -f seed.db ] && cp seed.db "$DB_PATH"
  exec python3 server.py
fi
