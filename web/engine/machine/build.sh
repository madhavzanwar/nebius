#!/usr/bin/env bash
# Builds the CPU test machines. Python 3.10 ships with Ubuntu 22.04 and 3.12 with 24.04.
set -euo pipefail
cd "$(dirname "$0")"
docker build -q -t gpu-setup-checker/py310 --build-arg BASE=ubuntu:22.04 .
docker build -q -t gpu-setup-checker/py312 --build-arg BASE=ubuntu:24.04 .
docker build -q -t gpu-setup-checker/guard -f Dockerfile.guard .
