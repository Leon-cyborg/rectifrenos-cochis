# Rectifrenos Cochis · Operaciones de taller

Aplicación configurable para registrar llamadas, cotizar productos y servicios, coordinar mensajería y seguir cada solicitud hasta el cobro. Los equipos conectados a la misma red ven los cambios del folio en tiempo real.

## Probar la demo

1. Instala Node.js 22 o posterior.
2. Ejecuta `node server.cjs` desde la carpeta del proyecto. En Windows también puedes abrir `Iniciar Rectifrenos.cmd`.
3. Visita [http://127.0.0.1:8788/](http://127.0.0.1:8788/) e introduce la clave generada que aparece en la consola.
4. Abre **Configuración → Abrir demostración**. Prueba una recogida de discos y una cotización de fibras. La demo usa nombres, direcciones, teléfonos y precios ficticios.

En otro equipo de la misma red, abre la dirección de red que muestra el servidor e introduce la clave. Usa la aplicación en una red privada. La clave es compartida y permite editar las solicitudes.

## Adaptar a otro negocio

Abre **Configuración → Nuevo negocio** o edita el perfil inicial vacío. Selecciona la moneda, los módulos de productos y servicios, la mensajería y las etapas del trabajo. Agrega el catálogo en el espacio correspondiente.

La aplicación registra referencias de facturas emitidas y pagos ya recibidos. La operación telefónica, la facturación y el procesamiento de pagos se realizan con los canales del negocio.

## Datos y contribuciones

El servidor guarda datos y clave fuera del código, en `%LOCALAPPDATA%\Rectifrenos-Cochis-OSS` en Windows o en `Rectifrenos-Cochis-OSS` dentro de la carpeta de usuario en otros sistemas. Puedes cambiar la ubicación con `RECTIFRENOS_DATA` y el puerto con `RECTIFRENOS_PORT`.

Para proponer una mejora, abre un issue con los pasos para reproducirla o envía un pull request. Usa los registros ficticios de la demo para ejemplos y capturas. Guarda fuera del repositorio las exportaciones, copias de seguridad y credenciales.

Código bajo la [licencia MIT](LICENSE).
