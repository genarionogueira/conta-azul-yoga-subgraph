#!/bin/sh
set -eu

export PGPASSWORD="${PGPASSWORD:-temporal}"
host="${POSTGRES_HOST:-postgresql}"

until psql -h "${host}" -U temporal -d postgres -c 'SELECT 1' >/dev/null 2>&1; do
  sleep 1
done

# auto-setup creates the `temporal` database itself; only ensure visibility exists.
exists="$(psql -h "${host}" -U temporal -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='temporal_visibility'")"
if [ "${exists}" != "1" ]; then
  echo "Creating database temporal_visibility..."
  psql -h "${host}" -U temporal -d postgres -c "CREATE DATABASE temporal_visibility" || true
fi
echo "Temporal visibility database ready"
