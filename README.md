# SmartPOS286

Plataforma integral de punto de venta (POS), inventario, contabilidad fiscal venezolana (SENIAT, IVA 16%, IGTF 3%, BCV) e inteligencia artificial para comercios multimoneda (**USD / Bs.**), construida con **React 19**, **TypeScript**, **Tailwind CSS v4**, **Vite** y **Express** con integración server-side de **Gemini AI**.

## Funcionalidades Principales

- **Facturación POS Multimoneda**: Carrito con precios unitarios/mayoristas/editables, descuento global, pagos mixtos (Efectivo USD con cálculo automático de IGTF 3%, Pago Móvil Bs., Tarjeta Bs., Crédito, Cashea), ventas en espera (hold/restore) y tickets térmicos imprimibles o enviables por WhatsApp.
- **Presupuestos y Notas de Entrega**: Cotizaciones sin descuento de inventario convertibles a factura y notas de entrega (SENIAT no fiscal) con descuento y reversión de stock.
- **Inventario Avanzado y Combos**: Productos simples, combos compuestos, servicios/recetas, control multi-ubicación (pasillo, depósito, mostrador), alertas de stock mínimo/agotado, importación/exportación CSV y organización inteligente de categorías con IA.
- **Gestión Fiscal y Compras**: Historial de facturas de venta, facturas de compra a proveedores, cuentas por pagar/cobrar, retenciones de IVA e ISLR (clientes y proveedores) y exportación de libro contable CSV.
- **Conciliación y Finanzas**: Módulo de liquidaciones Cashea, registro de vouchers de puntos de venta bancarios con OCR por IA, egresos/gastos operativos, dashboard analítico de rentabilidad y cierre de caja diario (Reporte X / Z).
- **Asistente Virtual "Oli" y OCR Multimodal (Gemini)**: Chat contextual en vivo sobre el negocio, lectura automática de facturas de compra y tickets de datáfono desde imágenes mediante rutas API seguras en el servidor.
- **Control de Acceso por Roles y Temas**: Usuarios con PIN y permisos granulares por módulo (`ADMIN`, `SUPERVISOR`, `CASHIER`, `ORDERS`) y modo Dual (`DARK` / `LIGHT`).

## Acceso y Autenticación

El ingreso a la aplicación es **obligatorio mediante Google Sign-In** (Firebase Auth) seguido de la verificación de licencia en Firestore (`account_licenses`):

1. **Paso 1 — Cuenta Google y Licencia**: Inicia sesión con tu cuenta Google verificada. Solo acceden usuarios con una licencia activa en `account_licenses` o administradores registrados en `/admins/{uid}`. Si no existe licencia o está inactiva/vencida, el acceso es rechazado automáticamente.
2. **Paso 2 — Operador Local del POS**: Una vez validada la licencia, ingresa con tu usuario y PIN local. En una caja nueva sin operadores, el sistema solicita crear el primer usuario `ADMIN` local (no existen usuarios ni PINes por defecto en el código).

## Variables de Entorno

Copia `.env.example` y configura en el servidor:

- `GEMINI_API_KEY`: Clave de API de Google Gemini (usada exclusivamente en el backend Express para `/api/gemini/*`).
- `VITE_FIREBASE_FIRESTORE_DATABASE_ID`: ID real de Firestore (`ai-studio-android-cajapos-9575fbef-8e43-46f9-8f4a-798a9b59d5bf`). Debe coincidir con `firebase-applet-config.json`.
- `VITE_SUPABASE_ENTORNO`: Entorno del catálogo SmartList286 (`prod` por defecto). **Solo cuando vale `dev` y la URL no corresponde al proyecto de producción (`rpldrdopicbyunuulgnh`)** se habilitan escrituras, borrados y subida de fotos en Supabase.
- `VITE_SUPABASE_URL` / `VITE_SUPABASE_KEY`: URL y clave pública `anon` (nunca `service_role`) de un proyecto Supabase de pruebas que cuente con las tablas `negocios`, `productos` y el bucket Storage `catalogo`.
- `VITE_BACKUP_SYNC_PASSPHRASE`: Passphrase por cuenta para cifrar/descifrar respaldos AES-256-GCM (opcionalmente `VITE_LEGACY_BACKUP_PASSPHRASE` durante migración de 90 días).
- `PORT`: Puerto del servidor HTTP (por defecto `3000`).

## Scripts

```bash
npm install
npm run dev      # Inicia Express + Vite middleware en http://0.0.0.0:3000
npm run build    # Genera el bundle de producción en dist/
npm start        # Sirve la aplicación compilada y la API en producción
npm run lint     # Ejecuta ESLint
```

## Verificación de Ventas Simultáneas (Multi-caja)

1. Abre SmartPOS286 en **dos pestañas** o **dos dispositivos** con la misma cuenta Google y una licencia activa.
2. Verifica que el mismo producto tenga por ejemplo `stock = 10` en ambas terminales.
3. Registra simultáneamente una venta de `2` unidades en la Terminal A y una venta de `3` unidades en la Terminal B.
4. Confirma que ninguna venta se sobrescribe ni desaparece: ambas terminales deben mostrar **las dos facturas** con IDs canónicos únicos (`sale_<timestamp>_<cents>_<deviceId>_<seq>`).
5. Recarga ambas pestañas y verifica que el stock final del producto sea **`5`** (`10 - 2 - 3`).
6. Si una terminal pierde conexión al facturar, la venta queda marcada como `PENDIENTE_DE_NUBE` en la cola local y se reintenta automáticamente al volver la conexión sin descartarse ni duplicar el descuento de stock.

