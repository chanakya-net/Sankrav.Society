#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../src/backend"
python3 ../../eng/bootstrap-packages.py
reports=$(mktemp -d)
trap 'rm -rf "$reports"' EXIT
dotnet test --solution Sankrav.Society.slnx --max-parallel-test-modules 1 --results-directory "$reports" \
  --coverlet --coverlet-include '[Sankrav.Society.*]*' --coverlet-output-format json \
  --coverlet-exclude-by-file '**/Internal/Generated/**' --coverlet-exclude-by-file '**/obj/**'
python3 ../../scripts/quality/coverage.py "$reports"
