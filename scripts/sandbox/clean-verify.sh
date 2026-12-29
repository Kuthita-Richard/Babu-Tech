#!/bin/bash
# Verifies a release zip from a clean unzip: install, check, database tests twice. Usage: clean-verify.sh /path/to/vX.zip
# Needs PostgreSQL running (scripts/sandbox/pgup.sh) and a .env with TEST_ADMIN_URL to copy (path in ENV_FILE, default ./.env).
set -u
ZIP="${1:?give the zip path}"
ENV_FILE="${ENV_FILE:-$(pwd)/.env}"
rm -rf /tmp/verify && mkdir /tmp/verify && cd /tmp/verify && unzip -q "$ZIP" && cd platform || exit 1
pnpm install --frozen-lockfile 2>&1 | tail -1
cp "$ENV_FILE" .env
pnpm check > /tmp/verify-check.log 2>&1; echo "check exit=$?"
sed 's/\x1b\[[0-9;]*m//g' /tmp/verify-check.log | grep -E "Tests +[0-9]+ passed|boundaries ok|log ok"
for i in 1 2; do pnpm test:db 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "Tests +[0-9]+|FAIL |Error:"; done
