#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --set=admin_password="$ADMIN_PASSWORD" --set=auxiliary_password="$AUXILIARY_PASSWORD" <<'SQL'
ALTER ROLE "ADMINISTRADOR" PASSWORD :'admin_password';
ALTER ROLE "AUXILIAR" PASSWORD :'auxiliary_password';
SQL
