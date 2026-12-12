# Terre Botanique — guía del Atelier

## Editar productos y publicar cambios

La tienda lee el catálogo desde `products.json`. Leo debe iniciar sesión en la cuenta GitHub que tenga permisos de escritura en el repositorio y abrir:

https://github.com/luisito-yessss/Terre-Botanique/edit/main/products.json

Editar los campos del producto y pulsar **Commit changes**. GitHub Pages publicará la actualización automáticamente; los visitantes verán el cambio al terminar el despliegue (puede tardar uno o dos minutos).

Para cambiar una fotografía, subir el nuevo archivo a `assets/` en el repositorio y actualizar el campo `image` del producto con su ruta, por ejemplo `assets/03.webp`.

## Campos de cada producto

- `id`: identificador único; no cambiar si no es necesario.
- `name`: nombre comercial.
- `subtitle`: tipo o familia.
- `description`: descripción aprobada por Leo.
- `image`: ruta de la imagen.
- `price`: precio numérico en euros, por ejemplo `49.9`. Dejar `null` mientras no esté confirmado.
- `available`: `true` o `false`.
- `stock`: unidades disponibles o `null` si no se controla el inventario.
- `paymentUrl`: enlace Stripe Payment Link exacto del producto. No copiar el mismo enlace a productos distintos.

La tienda no permite añadir al carrito productos sin precio o enlace de pago. Así se evita cobrar por una fragancia equivocada.

## Email de pedidos

GitHub Pages es un alojamiento estático: no puede enviar emails de forma segura ni guardar claves privadas. El email de pedidos debe configurarse en Stripe desde la cuenta del titular: activar las notificaciones de pagos correctos y revisar los ajustes de emails/recibos. Stripe debe enviar las notificaciones al email del propietario desde su propio panel. No se ha insertado la dirección privada del propietario en el código público.

Para un correo personalizado con detalles del pedido haría falta un backend/webhook (por ejemplo, Cloudflare Worker) con el secreto de firma de Stripe y un proveedor de correo. Esos secretos deben configurarlos Leo/el titular en un servicio seguro, nunca en `index.html` ni en `products.json`.

## Antes de vender

- Confirmar nombres, precios, descripciones, stock y fotografías.
- Asignar el Payment Link correcto a cada fragancia.
- Verificar que Stripe está en modo live y que la cuenta del titular tiene activas las notificaciones.
- Probar el recorrido completo en modo de prueba antes de aceptar pedidos reales.
- Añadir textos legales, privacidad, envíos, devoluciones y datos fiscales aprobados por el titular.


## Pagos Stripe por precio

Los enlaces de pago están configurados automáticamente en la web según el precio del producto en `products.json`:
- `45` → https://buy.stripe.com/aFa3cucmeeT6bOS6ypfw404
- `60` → https://buy.stripe.com/aFa00i71U8uIdX0bSJfw403

Leo solo tiene que introducir `45` o `60` en el campo `price` de cada perfume. No copies enlaces Stripe dentro de cada producto. El carrito permite pagar cuando todos los artículos tienen el mismo precio unitario; Stripe gestiona el pago.
