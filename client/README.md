# Cliente web

Interfaz React compacta en español: resumen operativo, consulta y búsqueda, alta y baja de registros, auditoría, espacio e índices PostgreSQL y descarga de respaldos. La navegación administrativa se muestra según el rol incluido en el JWT. Los cambios actualizan el tablero mediante Server-Sent Events.

El cliente no contiene credenciales de base de datos. Todas las acciones pasan por `/api`, que Nginx reenvía al servidor. Los estilos usan la paleta del archivo de referencia y estados breves para foco, hover, carga y confirmación.
