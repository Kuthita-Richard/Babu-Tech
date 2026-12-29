#!/bin/bash
# Start the local test PostgreSQL if it is not running (sandbox helper only).
if ! su postgres -c "psql -tAc 'select 1'" >/dev/null 2>&1; then
  pg_ctlcluster 16 main start 2>&1 | tail -1
  for i in $(seq 1 20); do su postgres -c "psql -tAc 'select 1'" >/dev/null 2>&1 && break; sleep 1; done
fi
su postgres -c "psql -tAc 'select 1'" >/dev/null 2>&1 && echo "postgres up" || echo "postgres FAILED"
