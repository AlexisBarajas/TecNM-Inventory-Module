# Arquitectura

## Flujo de arranque

Compose inicia PostgreSQL, que restaura el dump y después añade auditoría y roles. La HBA de `database/inventario.conf` requiere SCRAM en TCP, y Compose no publica el puerto de PostgreSQL. La API usa el usuario de servicio `inventario_app`, distinto de la cuenta bootstrap. La API espera el healthcheck de PostgreSQL; el cliente Nginx sirve la aplicación y redirige `/api` al servicio `server`.

## Auditoría y tiempo real

Los triggers guardan antes/después en JSONB y ejecutan `pg_notify`. Una conexión dedicada `LISTEN` en Express distribuye el evento por SSE. La interfaz reconecta al stream y vuelve a cargar la vista visible cuando ocurre una modificación.

## Seguridad

JWT de ocho horas, contraseñas comparadas con bcrypt, permisos de administrador verificados en cada ruta administrativa, parámetros SQL para valores y lista blanca dinámica de tablas y columnas. Cambia los secretos del archivo `.env` y termina TLS en un proxy confiable antes de uso externo. La cuenta PostgreSQL del servidor opera como mediador; no se exponen credenciales DB al navegador.
