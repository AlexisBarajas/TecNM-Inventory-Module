# Módulo de inventario

Sistema web para operar el inventario PostgreSQL entregado, con auditoría de cambios en tiempo real, administración de roles, monitoreo de almacenamiento, índices y respaldo descargable.

## Puesta en marcha

Requiere Docker Desktop con el motor Linux activo; no hace falta instalar Node.js ni PostgreSQL en Windows porque Docker construye los servicios. Abre **PowerShell** en la carpeta del proyecto y ejecuta:

```powershell
cd "C:\Users\alexi\OneDrive\Desktop\InventarioModulo"
Copy-Item .env.example .env   # solo la primera vez; opcional para demo local
docker compose up --build -d
docker compose ps
```

Abre [http://localhost:8080](http://localhost:8080). En el primer inicio, PostgreSQL restaura `inventario.dump`, crea el tablespace y aplica las extensiones de `database/`. La restauración puede tardar un poco; para ver el progreso ejecuta `docker compose logs -f db server`. El volcado original queda como fuente de verdad; la carga de `inventario.xlsx` no es automática para evitar duplicar filas ya presentes.

Si `docker compose up` muestra `permission denied` o no encuentra `dockerDesktopLinuxEngine`, inicia Docker Desktop y espera a que indique que el motor está ejecutándose; después vuelve a intentar desde PowerShell. Para comprobar que Compose lee correctamente los archivos, ejecuta `docker compose config`. Si el puerto 8080 está ocupado, cambia `PORT=8081` en `.env` y abre `http://localhost:8081`.

Para detener la web sin borrar la base usa `docker compose down`; para arrancarla de nuevo basta `docker compose up -d`. **No uses `docker compose down -v`** salvo que quieras eliminar la base local completa y restaurarla desde cero.

Accesos de demostración local (cámbialos antes de exponer el servicio): `admin@inventario.local` / `Admin123!` y `auxiliar@inventario.local` / `Auxiliar123!`. La autenticación de la aplicación se administra con usuarios propios; PostgreSQL usa una cuenta de servicio y roles SQL segregados `ADMINISTRADOR` y `AUXILIAR`.

## Componentes

- `server/`: API REST Express, validación Zod, JWT, autorización por rol, SSE de cambios, respaldos y pruebas de salud.
- `client/`: interfaz React y Vite adaptable a escritorio y móvil.
- `database/`: restauración del dump, auditoría, roles, índices recomendados y vistas de monitorización.
- `docs/`: diseño de base de datos, API, servidor y cliente.
- PostgreSQL 17, Node.js 22 y Docker Compose. El dump adjunto utiliza la versión de formato personalizada 1.15, por lo que el servicio de base emplea PostgreSQL 17.

La API valida y limita las tablas y columnas que acepta para consultas; no expone SQL arbitrario. PostgreSQL no publica su puerto al host y `database/inventario.conf` exige SCRAM para conexiones TCP. El servicio web usa una cuenta DB separada, no la cuenta bootstrap de PostgreSQL. Los respaldos se generan con `pg_dump` dentro del contenedor y se transmiten para descarga. Los eventos de cambios se entregan por Server-Sent Events.

El rol AUXILIAR conserva consultas y búsquedas, pero sus altas, modificaciones y bajas quedan en la bandeja **Aprobaciones**. El administrador revisa el solicitante y los valores anterior/propuesto; al aprobar, el servidor comprueba que el registro no haya cambiado y aplica la operación de forma transaccional. Los permisos directos de escritura del rol SQL `AUXILIAR` también quedan revocados.

## Configuración

Copia `.env.example` a `.env` y cambia `JWT_SECRET`, contraseñas y credenciales antes de usar datos reales. `docker compose down` conserva datos. Para reiniciar por completo la base local usa `docker compose down -v` (elimina el volumen local). El dump se restaura solo cuando el volumen está vacío.

## Paleta

Azul `#1D4289`, naranja `#FF9E1B`, carbón `#2D2926`, gris `#B1B3B3`, fondo `#F3F4F6`, blanco `#FFFFFF`, divisores `#E5E7EB`, texto secundario `#6B7280`, verde `#10B981`, rojo `#EF4444`.

## Base existente

El archivo fuente es el volcado PostgreSQL personalizado `inventario.dump` (formato `PGDMP`, v1.15). La restauración se comprobó con 10 tablas de aplicación y 15,022 registros en `inventarios`. Revisa [docs/base-de-datos.md](docs/base-de-datos.md) para el catálogo y la diferencia con los encabezados del Excel adjunto, que se conserva como referencia y no se mezcla automáticamente con el dump.
