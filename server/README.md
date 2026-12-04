# Servidor y API

API Express sobre PostgreSQL con validación Zod, JWT y roles de aplicación. Las cuentas iniciales vienen de variables de entorno. El pool usa `DATABASE_URL`; no almacena credenciales en el código. Al iniciar, el servicio crea de forma idempotente `public.solicitudes_cambio` y deja AUXILIAR con permisos de solo lectura directos en PostgreSQL.

Las rutas están prefijadas por `/api`. `POST /auth/login` entrega token; el resto requiere `Authorization: Bearer <token>`. Rutas `/admin/*` están restringidas a ADMINISTRADOR. Las rutas `/inventory` solo permiten tablas y columnas leídas de `information_schema`, y escapan identificadores SQL. Los valores siempre viajan como parámetros. Las altas, ediciones y bajas de AUXILIAR se guardan como solicitudes; ADMINISTRADOR compara los valores, las aprueba para aplicarlas o las rechaza. AUXILIAR no tiene permisos SQL de escritura directa.

La auditoría de fila la captura el trigger PostgreSQL. El servidor también agrega el usuario de aplicación a `log_sistema` para facilitar búsquedas. PostgreSQL `NOTIFY` y el endpoint `/events` publican cambios por SSE a las sesiones conectadas. `GET /admin/backup` transmite un dump formato custom generado con `pg_dump`.

Ver el catálogo completo en [../docs/api.md](../docs/api.md). El servicio usa una cuenta de aplicación con acceso de datos para mediar operaciones; el esquema PostgreSQL además crea roles nominales para administración y operación.
