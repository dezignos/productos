# Catálogo Web Sin Mantenimiento

Esta página está construida con **HTML, CSS y JavaScript puro** (cero servidores, cero bases de datos, cero dependencias que actualizar). Funciona igual hoy y dentro de años.

## Archivos principales

- **`index.html`**: Tu tienda/catálogo público (moderno, limpio, con buscador, filtros por categoría, vista ampliada y botón opcional de WhatsApp).
- **`admin.html`**: Tu panel privado para editar precios, stock/inventario, descripciones, ocultar artículos y configurar tu número de WhatsApp. *(No está enlazado desde `index.html`, solo tú lo abres).*
- **`productos.js`**: Archivo de datos con tus 35 artículos y la configuración de la tienda.

## Cómo editar precios, inventario y configuración

1. Abre **`admin.html`** haciendo doble clic (en tu navegador).
2. Edita el **Nombre de la tienda**, **Moneda** y tu **WhatsApp** (con código de país, ej. `573001234567`).
3. Ajusta el **Precio**, **Stock** (`0` = Agotado) o si está **Visible en la tienda**.
4. Haz clic en **"Vista previa"** para ver cómo queda en `index.html`.
5. Cuando termines, haz clic en **"Guardar (Descargar productos.js)"** y reemplaza el archivo `productos.js` de esta carpeta por el descargado.

## Cómo publicarla gratis y sin mantenimiento (y actualizar en vivo desde tu celular)

### Opción recomendada: GitHub + Cloudflare Pages (actualizas en 1 clic desde `admin.html`)
1. Crea un repositorio en **GitHub** (puede ser **privado** para que nadie vea tus archivos ni `admin.html`) y sube esta carpeta.
2. Entra a [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** y selecciona tu repositorio (deja el comando de build vacío).
3. En GitHub, ve a **Settings → Developer settings → Personal access tokens → Fine-grained tokens**, crea un token solo para ese repositorio con permiso **Contents: Read and write**.
4. Abre `admin.html` en tu celular/PC, pega tu **Usuario**, **Repositorio** y **Token** en la sección **"Publicación en vivo"** (se guarda solo en tu navegador, nunca en `productos.js`).
5. Desde ese momento, cada vez que cambies precios o registres una venta, pulsa **"Publicar en vivo"** y tu tienda pública se actualizará sola en ~20 segundos.
