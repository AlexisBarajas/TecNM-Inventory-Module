# Referencia de API

Todas las rutas usan `/api`. Excepto salud y login, requieren token Bearer. Errores usan JSON `{ "error": "…" }`.

| Método | Ruta | Acceso | Función |
| --- | --- | --- | --- |
| GET | `/health` | público | Salud de API y PostgreSQL |
| POST | `/auth/login` | público | `{email,password}`; entrega JWT y usuario |
| GET | `/tables` | autenticado | Tablas operables del dump |
| GET | `/inventory?table=public.tabla&q=&page=1&limit=50&filters=[]` | autenticado | Columnas, página solicitada, total y filtros por columna; límite máximo 100 |
| POST | `/inventory/:table` | autenticado | Alta validada por columnas y restricciones DB |
| PATCH | `/inventory/:table/:id` | autenticado | Modifica campos permitidos |
| DELETE | `/inventory/:table/:id` | autenticado | Baja por llave `id` o `id_*` |
| GET | `/events` | autenticado | Stream SSE con evento `change` |
| GET | `/admin/audit?q=&action=&limit=50&after_id=0` | administrador | Bitácora paginada, filtrable por acción (INSERT, UPDATE, DELETE, SELECT) o eventos posteriores al cursor |
| GET | `/admin/changes` | administrador | Solicitudes pendientes con valores anteriores y propuestos |
| POST | `/admin/changes/:id/approve` | administrador | Aplica la operación pendiente y la audita |
| POST | `/admin/changes/:id/reject` | administrador | Rechaza; acepta `{reason}` opcional |
| GET | `/admin/monitor?table=` | administrador | Tamaño, datos, índices y filas estimadas |
| GET | `/admin/tables` | administrador | Tablas para elegir índices |
| GET | `/admin/indexes` | administrador | Método, columnas, accesos, filas, tamaño y estado de índices |
| POST | `/admin/indexes` | administrador | `{table,column}` crea índice B-Tree |
| GET | `/admin/backup` | administrador | Descarga dump custom PostgreSQL |

La vista de inventario ofrece 25, 50 o 100 filas por página y conserva búsqueda y tabla al avanzar o retroceder. `POST`, `PATCH` y `DELETE` validan las columnas contra el catálogo de PostgreSQL. Las reglas de dominio, nulabilidad, tipos, llaves y checks del esquema restaurado son la validación final del servidor.

La bitácora carga sus 50 eventos más recientes al abrirse. Mientras permanece visible, consulta cada tres segundos con `after_id` y agrega solo los eventos nuevos; el cursor usa el identificador de auditoría para no volver a transferir registros ya mostrados.

La consulta de inventario acepta hasta cinco filtros en `filters`, como JSON codificado en URL. Ejemplo: `[ {"column":"estado","operator":"equals","value":"Activo"} ]`. Los operadores disponibles son `equals`, `contains` y `starts`; los filtros se combinan entre sí y con la búsqueda general. Las comparaciones exactas conservan el uso potencial de índices de la columna.

Las operaciones `POST`, `PATCH` y `DELETE` de AUXILIAR se guardan en `solicitudes_cambio` y responden `202` con `{pending:true,requestId}`; no modifican el inventario hasta la decisión del administrador. La bandeja recibe avisos por SSE. Si el registro cambió desde que se propuso, el servidor detecta el conflicto y deja la solicitud pendiente para que el administrador la revise.
