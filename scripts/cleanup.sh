#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$PROJECT_DIR"
echo "Stopping and removing containers, networks, volumes, and local images for schedule-task-app..."
docker compose down -v --rmi local --remove-orphans

echo ""
echo "Docker resources cleaned up."
echo "To remove the remaining assignment folder completely, run:"
echo "  rm -rf \"$PROJECT_DIR\""
