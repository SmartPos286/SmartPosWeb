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

El ingreso a la aplicación es **obligatorio mediante Supabase Auth** (correo y contraseña) seguido de la verificación de licencia en la tabla `public.account_licenses`:

1. **Paso 1 — Cuenta Supabase y Licencia**: Inicia sesión o regístrate con tu correo y contraseña. Solo acceden usuarios con una licencia activa en `public.account_licenses` o administradores registrados en `public.admins`. Si no existe licencia o está inactiva/vencida, el acceso es rechazado automáticamente.
2. **Paso 2 — Operador Local del POS**: Una vez validada la licencia, ingresa con tu usuario y PIN local. En una caja nueva sin operadores, el sistema solicita crear el primer usuario `ADMIN` local (no existen usuarios ni PINes por defecto en el código).

## Variables de Entorno

Copia `.env.example` y configura en el servidor / entorno:

- `GEMINI_API_KEY`: Clave de API de Google Gemini (usada exclusivamente en el backend Express para `/api/gemini/*`).
- `VITE_SUPABASE_MAIN_URL` / `VITE_SUPABASE_MAIN_KEY`: URL y clave pública `anon` (nunca `service_role`) del proyecto Supabase principal (Auth, PostgREST, Realtime y respaldos cifrados). Si se omiten, se reutilizan `VITE_SUPABASE_URL` / `VITE_SUPABASE_KEY`.
- `VITE_SUPABASE_ENTORNO`: Entorno del catálogo SmartList286 (`prod` por defecto). **Solo cuando vale `dev` y la URL no corresponde al proyecto de producción (`rpldrdopicbyunuulgnh`)** se habilitan escrituras, borrados y subida de fotos en el catálogo.
- `VITE_SUPABASE_URL` / `VITE_SUPABASE_KEY`: URL y clave pública `anon` del proyecto Supabase de catálogo SmartList286 (tablas `negocios`, `productos` y bucket Storage `catalogo`).
- `VITE_BACKUP_SYNC_PASSPHRASE`: Passphrase por cuenta para cifrar/descifrar respaldos AES-256-GCM (opcionalmente `VITE_LEGACY_BACKUP_PASSPHRASE` durante migración de 90 días).
- `PORT`: Puerto del servidor HTTP (por defecto `3000`).

### Configuración de Base de Datos Supabase

1. Abre el SQL Editor en tu proyecto de Supabase.
2. Ejecuta el contenido completo de `supabase/schema.sql`.
3. Crea tu cuenta desde la pantalla de inicio de sesión (o en Supabase Auth) y luego registra tu UUID como administrador global:
   ```sql
   insert into public.admins (user_id, email)
   values ('TU_AUTH_USER_UUID', 'tu-correo@ejemplo.com')
   on conflict (user_id) do nothing;
   ```

## Scripts

```bash
npm install
npm run dev      # Inicia Express + Vite middleware en http://0.0.0.0:3000
npm run build    # Genera el bundle de producción en dist/
npm start        # Sirve la aplicación compilada y la API en producción
npm run lint     # Ejecuta ESLint
```

## Verificación de Ventas Simultáneas (Multi-caja)

1. Abre SmartPOS286 en **dos pestañas** o **dos dispositivos** con la misma cuenta Supabase y una licencia activa.
2. Verifica que el mismo producto tenga por ejemplo `stock = 10` en ambas terminales.
3. Registra simultáneamente una venta de `2` unidades en la Terminal A y una venta de `3` unidades en la Terminal B.
4. Confirma que ninguna venta se sobrescribe ni desaparece: ambas terminales deben mostrar **las dos facturas** con IDs canónicos únicos (`sale_<timestamp>_<cents>_<deviceId>_<seq>`).
5. Recarga ambas pestañas y verifica que el stock final del producto sea **`5`** (`10 - 2 - 3`).
6. Si una terminal pierde conexión al facturar, la venta queda marcada como `PENDIENTE_DE_NUBE` en la cola local y se reintenta automáticamente al volver la conexión sin descartarse ni duplicar el descuento de stock.

