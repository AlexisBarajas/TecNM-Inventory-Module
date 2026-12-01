#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "CREATE TABLESPACE ts_inventarios_fisico LOCATION '/var/lib/postgresql/tablespaces/inventario'"
pg_restore --no-owner --no-privileges --exit-on-error -U "$POSTGRES_USER" -d "$POSTGRES_DB" /seed/inventario.dump || {
  echo 'No se pudo restaurar inventario.dump. Verifica compatibilidad del dump y registros del contenedor.' >&2
  exit 1
}
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --set=app_password="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE inventario_app LOGIN PASSWORD :'app_password';
SQL
