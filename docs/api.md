# Referencia de API

Todas las rutas usan `/api`. Excepto salud y login, requieren token Bearer. Errores usan JSON `{ "error": "…" }`.

| Método | Ruta | Acceso | Función |
| --- | --- | --- | --- |
| GET | `/health` | público | Salud de API y PostgreSQL |
| POST | `/auth/login` | público | `{email,password}`; entrega JWT y usuario |
| GET | `/tables` | autenticado | Tablas operables del dump |
| GET | `/inventory?table=public.tabla&q=&page=1&limit=50` | autenticado | Columnas, resultados paginados y total |
| POST | `/inventory/:table` | autenticado | Alta validada por columnas y restricciones DB |
| PATCH | `/inventory/:table/:id` | autenticado | Modifica campos permitidos |
| DELETE | `/inventory/:table/:id` | autenticado | Baja por llave `id` o `id_*` |
| GET | `/events` | autenticado | Stream SSE con evento `change` |
| GET | `/admin/audit?q=` | administrador | Últimos 300 eventos de bitácora |
| GET | `/admin/monitor?table=` | administrador | Tamaño, datos, índices y filas estimadas |
| GET | `/admin/tables` | administrador | Tablas para elegir índices |
| GET | `/admin/indexes` | administrador | Índices actuales |
| POST | `/admin/indexes` | administrador | `{table,column}` crea índice B-Tree |
| GET | `/admin/backup` | administrador | Descarga dump custom PostgreSQL |

`POST`, `PATCH` y `DELETE` validan las columnas contra el catálogo de PostgreSQL. Las reglas de dominio, nulabilidad, tipos, llaves y checks del esquema restaurado son la validación final del servidor.
