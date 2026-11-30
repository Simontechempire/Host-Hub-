#!/bin/bash
# Host Hub - Real Production Deploy
# Run inside /opt/host-hub on VPS

set -e
echo "Pulling latest Host Hub code..."
git pull origin main

echo "Rebuilding..."
docker compose down
docker compose up -d --build

echo "Checking..."
docker compose ps
curl -s http://localhost:5000/api/health

echo "Host Hub is LIVE"
