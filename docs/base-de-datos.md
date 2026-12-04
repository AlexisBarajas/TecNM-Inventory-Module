# Base de datos PostgreSQL

## Fuente

`inventario.dump` es el volcado personalizado entregado (`PGDMP`, versión de formato 1.15). En el primer arranque, `database/01-restore.sh` crea el tablespace `ts_inventarios_fisico` en un volumen persistente y carga el dump usando `pg_restore`. Docker ejecuta la restauración solo con un volumen vacío. No se sustituyen ni renombran objetos del dump.

## Extensión del sistema

`database/02-inventory-extension.sql` agrega `public.log_sistema`, índices de bitácora, función y triggers `AFTER INSERT/UPDATE/DELETE` sobre las tablas de usuario presentes, y un canal `inventario_cambios` para notificaciones. El servidor escucha el canal y retransmite eventos SSE. El API crea de forma idempotente `public.solicitudes_cambio` para guardar las operaciones de AUXILIAR y su decisión administrativa.

PostgreSQL no ofrece triggers por fila para `SELECT`; las consultas de inventario hechas por la API se auditan en el servidor con usuario, tabla, filtro y número de resultados. Los `INSERT`, `UPDATE` y `DELETE` hechos fuera de la API se capturan en base de datos con el rol de sesión.

El rol `ADMINISTRADOR` tiene privilegios completos sobre el esquema público. `AUXILIAR` tiene lectura directa y solicita por la aplicación cualquier alta, edición o baja; la API deniega escrituras en nombre del auxiliar hasta que ADMINISTRADOR apruebe la solicitud. Para revisar permisos en `psql`: `\dp`, `SELECT has_table_privilege('AUXILIAR','public.log_sistema','SELECT');` y consultas a `information_schema.role_table_grants`. Las contraseñas SQL iniciales deben reemplazarse en despliegues reales.

La cuenta de servicio `inventario_app` posee los objetos operables para atender la API sin conectarse como superusuario. AUXILIAR puede leer inventario desde la app, pero solo conserva permisos directos de lectura en PostgreSQL; el trigger usa una función `SECURITY DEFINER` para insertar registros de auditoría. Las reglas HBA están en `database/inventario.conf`: conexión local de inicialización y SCRAM en conexiones TCP. El puerto de PostgreSQL no se publica al host en Compose.

`ADMINISTRADOR` es miembro de `inventario_app`, rol propietario de las relaciones restauradas, por lo que puede ejecutar operaciones propietarias en una sesión SQL (`SET ROLE inventario_app`). Los privilegios por defecto de objetos nuevos quedan preparados para ADMINISTRADOR y AUXILIAR.

## Inspección y tamaños

El panel consulta `pg_stat_user_tables`, `pg_total_relation_size`, `pg_relation_size`, `pg_indexes_size` y `pg_size_pretty`. La vista administrativa filtra por tabla o lista el tamaño total. La pestaña Índices muestra el método de acceso, columnas indexadas, unicidad, estado válido/listo, escaneos (`idx_scan`), filas leídas (`idx_tup_read`), filas recuperadas (`idx_tup_fetch`), bytes y tablespace. Los contadores provienen de `pg_stat_user_indexes` y son acumulados desde el último reinicio de estadísticas; cero escaneos puede significar que aún no hubo uso desde ese reinicio. Se crean B-Tree adicionales sobre columnas seleccionadas desde el módulo. En `psql`, `EXPLAIN (ANALYZE, BUFFERS) SELECT ...` permite comparar planes y `REINDEX INDEX nombre_indice` reconstruye un índice.

La aplicación ofrece un dump descargable generado por `pg_dump -Fc`. La restauración de un dump descargado puede hacerse con `pg_restore -d inventario_nueva archivo.dump`.

## Tablas originales

La restauración quedó verificada: PostgreSQL 17 cargó diez tablas de aplicación: `accesos_edificios`, `auditoria_respaldos`, `categorias_objetos`, `edificios`, `historiales_movimientos`, `inventarios`, `log_eliminaciones_inventarios`, `logs_inventarios`, `roles` y `usuarios`. La tabla `inventarios` contiene 15,022 registros y sus columnas son `id_objeto`, `id_edificio`, `id_categoria`, `nombre_objeto`, `marca`, `modelo`, `fecha_adquisicion`, `fecha_ultima_auditoria`, `estado_fisico`, `activo` y `registrado_por`. `GET /api/tables` permite consultar el catálogo vigente; `log_sistema` es la tabla de auditoría añadida por el sistema y se excluye de operaciones ordinarias.

## Libro Excel de referencia

`inventario.xlsx` contiene tres hojas: `EDIF 2` (rango usado A1:M160), `EDIF L` (B1:N130) y `EDIF Y` (A1:M990), con hasta 1,277 filas de activos además de encabezados. Las hojas incluyen etiqueta, números SEP e inventario, descripción, marca, modelo, serie, valor, área, ubicación, estatus y responsable; hay variaciones de encabezados y campos vacíos. Es un diseño distinto al de `public.inventarios`: el dump ya tiene 15,022 objetos y no incluye columnas para etiqueta SEP, número de inventario, serie, valor ni área. Importar las filas sin una tabla de mapeo y reglas de duplicados podría perder campos o duplicar bienes, así que se conserva el Excel adjunto como referencia y la app ya opera sobre el dump solicitado.
