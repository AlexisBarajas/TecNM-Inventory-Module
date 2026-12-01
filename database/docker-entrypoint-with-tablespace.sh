#!/bin/sh
set -eu
mkdir -p /var/lib/postgresql/tablespaces/inventario
chown -R postgres:postgres /var/lib/postgresql/tablespaces
exec docker-entrypoint.sh "$@"
