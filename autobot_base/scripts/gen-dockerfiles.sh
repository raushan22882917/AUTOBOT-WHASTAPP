#!/bin/sh
# Railway selects a Dockerfile per service (RAILWAY_DOCKERFILE_PATH) but not a build target,
# so emit Dockerfile.<svc> = Dockerfile + "FROM <svc>" (the last stage is what gets built).
set -e
cd "$(dirname "$0")/.."
for svc in api worker web migrate; do
  { cat Dockerfile; printf '\nFROM %s\n' "$svc"; } > "Dockerfile.$svc"
done
