# Cliente web

Interfaz React compacta en español: resumen operativo personalizado, consulta y búsqueda con paginación, alta y baja de registros, auditoría, espacio e índices PostgreSQL y exportación completa de la base. La navegación administrativa se muestra según el rol incluido en el JWT. La tabla visible se actualiza mediante Server-Sent Events; la bitácora consulta cada tres segundos solo los eventos nuevos.

El cliente no contiene credenciales de base de datos. Todas las acciones pasan por `/api`, que Nginx reenvía al servidor. Los estilos usan la paleta del archivo de referencia y estados breves para foco, hover, carga y confirmación.
