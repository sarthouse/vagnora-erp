# SPEC — Arquitectura dual Vagnora ERP ↔ Indinopy (e-OP / FIMCA)

> Especificación de la integración entre **Vagnora ERP** (nodo cliente ERP/MES/MRP) e **Indinopy** (nodo de gobernanza y fondo del Fideicomiso de Desarrollo Industrial — FDI), en torno a la **e-OP** (Orden de Producción electrónica): orden fabril firmada por comitente y ejecutor, con BOM sellada por árbol de Merkle, hitos de pago verificables y trazabilidad fiscal completa.
>
> Estado: decisión de arquitectura (roadmap §21). Este documento define la separación de servicios, la estrategia de repositorio y la especificación técnica del módulo opcional `eop` del lado ERP cliente.

---

## 1. Separación en dos servicios

La integración se separa en dos servicios con responsabilidades disjuntas. Ninguno contiene la lógica del otro: se hablan por contratos JSON firmados.

### Servicio 1 — Vagnora ERP (nodo cliente ERP/MES/MRP)

El nodo operativo de cada empresa. Es el Vagnora ERP actual, sin cambios de identidad:

- Gestión operativa de **marcas y talleres**: contactos (cliente, taller, proveedor), portal de talleres, tarifas con snapshot.
- **Recetas/BOM, MRP y producción**: órdenes de producción con etapas, consumo de insumos por etapa, capacidad y rendimientos de centros de trabajo.
- **Stock y logística**: quants por lote/serie, FEFO/FIFO, operaciones de stock (remitos), flotas y hojas de ruta, geocodificación y tracking.
- **Circuito comercial y fiscal**: ventas/compras, POS, AFIP/ARCA (CAE, letras, notas de crédito), contabilidad partida doble, tesorería y conciliación.
- **Emisión local de la e-OP**: cuando una orden de producción se contrata bajo el esquema e-OP, el ERP cliente genera el sobre local (módulo `eop`, §3), firma su parte y despacha los eventos de interoperabilidad (§4).

### Servicio 2 — Indinopy (nodo de gobernanza y fondo)

El nodo institucional del FDI/MES. No opera la fábrica de nadie: gobierna el fideicomiso y registra lo que los ERP cliente declaran:

- **Gobernanza del FDI**: fideicomiso y su subcuenta de desarrollo industrial, reglas de afectación, canon operativo y de stock, tesorería del fondo.
- **Mesas de Enlace Sectorial (MES)**: composición, actas, cupos y criterios de admisión por sector/rubro.
- **Registro de e-OPs**: registro externo autoritativo de órdenes electrónicas (id de registro, estados, objeciones, convalidaciones).
- **Bonos BIP**: emisión y seguimiento de bonos de incentivo a la producción vinculados a hitos convalidados.
- **SETP y CDD/FAEL**: liquidación/pago (SETP) y certificados de deuda/cuotas (CDD), fondo de adelanto de exportaciones de libre disponibilidad (FAEL) según la norma aplicable.
- **Peritajes INTI**: encargos de peritaje técnico (sello de buen diseño, verificación de hitos físicos) y su resultado.
- **Alertas ex-post**: monitoreo posterior sobre el registro completo (desvíos de hitos, vencimientos, calidad objetada) con notificaciones a las partes.

> Regla de borde: **el dinero y la fe pública viven en Indinopy; la operación fabril vive en Vagnora.** Vagnora declara hechos (emite, entrega, factura); Indinopy convalida, registra y liquida. Ninguna pantalla de gobernanza se implementa dentro del ERP cliente.

---

## 2. Estrategia de repositorio: por qué NO usar una branch paralela eterna en `dev`

Mantener una rama de larga vida divergente de `dev` en `vagnora-erp` (una «rama Indinopy» permanente) se descarta por tres motivos estructurales:

1. **El núcleo se mueve rápido.** Cada tanda cerrada sobre `dev` (POS, tesorería, MRP, integraciones) agranda el divergente; el costo de.mergear semanas de núcleo contra semanas de política crece hasta volverse impagable y la rama termina siendo un fork disfrazado, sin las ventajas de un fork.
2. **Dominios con ciclos distintos.** El ERP cliente cambia por uso diario de PyMEs; la gobernanza cambia por norma del fideicomiso. Acoplar ambos ciclos en un solo repo/rama obliga a frenar uno por el otro.
3. **El contrato ya existe.** La superficie pública de Vagnora (API REST v1 con API keys, webhooks salientes firmados HMAC, rate-limit y colas de reintento) fue diseñada exactamente para consumidores externos desacoplados. Usarla evita duplicar identidad, permisos y transporte.

### Camino (a) — Indinopy como servicio aparte (recomendado)

Repo `indinopy` independiente (https://github.com/sarthouse/indinopy):

- Consume la API REST v1 de cada Vagnora cliente con **API key propia por empresa** (whitelist de IP y permisos acotados) y recibe los eventos de interoperabilidad (§4) por **webhook con HMAC-SHA256** sobre el body crudo.
- Cada contrato es JSON versionado (`contrato: "eop.v1"`), con `uuid` de la e-OP como clave de idempotencia de punta a punta.
- Vagnora no conoce a Indinopy más allá de un destino webhook más y un módulo `eop` opcional apagable (§3): apagar el módulo o no configurar el webhook deja el ERP funcionando igual.

### Camino (b) — Fork/repo independiente derivado de un release

Si en algún momento se requiere desplegar Indinopy con la misma base de código:

- Se parte de un **release etiquetado** de `vagnora-erp` (nunca de `dev` en movimiento) hacia el repo `indinopy`.
- La capa política vive **aislada en módulos propios** (`src/modules/eop/`, `src/modules/fdi/`, `src/modules/mes/`), con manifiestos y permisos propios; el núcleo queda intacto salvo el registro de módulos.
- `upstream` apunta a `vagnora-erp` y solo se hacen **cherry-picks puntuales** del núcleo (correcciones acotadas), nunca merges de ramas enteras.
- Este camino paga el costo de mantener dos historias; se elige solo si el camino (a) demuestra no alcanzar (por ejemplo, despliegue único exigido por norma).

---

## 3. Especificación técnica del módulo opcional `eop` (lado ERP cliente)

Módulo `APP` opcional en `moduleRegistry` (apagable sin romper el circuito comercial), con permisos propios (`eop.ver` / `eop.editar`) y `requires` sobre MRP e inventario. Consume la orden de producción existente; no crea un circuito paralelo.

### 3.1 `eop_ordenes`

Sobre de la orden electrónica, vinculado 1:1 a la orden de producción del ERP:

| Campo | Tipo | Notas |
|---|---|---|
| `id` / `empresa_id` | INTEGER | Empresa-scoped como el resto del sistema |
| `orden_produccion_id` | INTEGER FK | La OP de MRP que respalda físicamente la e-OP |
| `uuid` | TEXT UNIQUE | Identidad del sobre; clave de idempotencia con Indinopy |
| `cuit_comitente` | TEXT | Marca/cliente que encarga |
| `cuit_ejecutor` | TEXT | Taller/fábrica que ejecuta (resuelto contra el taller de la OP) |
| `bom_merkle_root` | TEXT | Raíz del árbol de Merkle del BOM (§3.4) |
| `firma_comitente` | TEXT | Firma Ed25519 del comitente sobre el canonical JSON |
| `firma_ejecutor` | TEXT | Firma Ed25519 del ejecutor |
| `moneda_unidad` | TEXT | `ARS` \| `USD` \| `UCI` \| `UVA` |
| `indice_referencia` | TEXT | Índice de ajuste de la unidad (UVA/UCI) o referencia cambiaria |
| `monto_mano_obra` | REAL | Base del canon e hitos |
| `valor_insumos_custodia` | REAL | Insumos en custodia del ejecutor valuados |
| `sello_buen_diseno` | INTEGER 0/1 | SBD: sello de buen diseño convalidado (peritaje INTI vía Indinopy) |
| `vto_comercial` | DATE | Vencimiento comercial del sobre |
| `canon_operativo_pct` | REAL | 1,5 % por defecto (sobre monto de mano de obra) |
| `canon_stock_pct` | REAL | ≤ 0,5 % (sobre insumos en custodia) |
| `registro_externo_id` | TEXT | Id devuelto por el Registro de e-OPs de Indinopy |
| `estado` | TEXT | Ciclo de vida local (borrador, emitida, convalidada, liquidándose, cerrada, objetada) |

### 3.2 `eop_etapas`

Divisibilidad multitaller: cada etapa de la OP puede ejecutarse en un CUIT distinto, con *clearing* desacoplado por CUIT y etapa (cada ejecutor cobra solo sus hitos).

- FK a `eop_ordenes` + etapa de la OP (`orden_etapa_id`), `cuit_ejecutor_etapa`, porcentaje de participación, estado propio y hash de avance (cantidad producida firmada por el taller).

### 3.3 `eop_hitos`

Esquema de hitos sobre el monto de mano de obra, con dos variantes según sello:

- **Sin SBD:** `35 % / 45 % / 20 %` (inicio / avance / entrega).
- **Con SBD:** `50 % / 30 % / 20 %` (el sello adelanta el primer hito).

Estados por hito: `Pendiente → Declarado → Convalidado → Liquidado`. El **RCF del 20 %** (retención de cierre) se libera únicamente contra factura con CAE vigente vinculada a la e-OP: sin comprobante fiscal, el último hito no liquida.

### 3.4 `eopSeal.js` (sellado criptográfico, `node:crypto`, cero dependencias)

Utilidad pura en el módulo `eop`:

- **Merkle del BOM:** canonicalización determinista de líneas del BOM (plantilla, cantidades, insumos, mermas) en JSON con claves ordenadas; hash SHA-256 por hoja y por nivel hasta `bom_merkle_root`. Cambiar un insumo cambia la raíz: el sobre queda atado a la receta exacta firmada.
- **Ed25519:** firma y verificación con `node:crypto` (`generateKeyPairSync('ed25519')`, `sign`/`verify`) sobre el canonical JSON del sobre (sin las firmas). Claves por actor (comitente/ejecutor) custodiadas como credenciales cifradas del sistema (`enc:v1:`), nunca en texto plano ni en logs.
- Mismas primitivas que el resto de la plataforma: reglas de integrador (solo vías oficiales, cero dependencias runtime nuevas).

### 3.5 Cierre fiscal

- Flag **`vinculada_eop`** en el comprobante de venta: al facturar una e-OP, el comprobante nace marcado y se **bloquea su derivación a Factura de Crédito Electrónica (FCE, Ley 27.440)**, para que el instrumento no circule duplicado como título y como compromiso fiduciario a la vez.
- La factura vinculada es la que libera el RCF del 20 % (§3.3) y la que Indinopy observa para cerrar el sobre.

### 3.6 Tránsito y PoPW (Proof of Physical Work)

- **Reutilización total de `operaciones_stock`:** cada movimiento físico (remito de insumos al taller, remito de devolución, entrega parcial) es una operación de stock normal, con ubicación `TALLER-<contacto_id>` y recepción QC ya existentes.
- **Geolocalización:** el remito lleva el `lat`/`lng` del contacto/destino ya soportados; el tránsito queda anclado a coordenadas además de a la operación.
- **Identidad del bulto:** el remito de la e-OP lleva el `uuid` de la e-OP y un **QR** con ese UUID + remito, de modo que cualquier escaneo (portal de talleres, lectura en planta) resuelve al sobre y a su etapa.

---

## 4. Contratos de interoperabilidad (webhooks / API)

Contratos JSON versionados (`"contrato": "eop.v1"`), firmados con HMAC-SHA256 sobre el body crudo con el secreto del destino (mismo patrón que los webhooks salientes actuales), reintentables por la cola existente e idempotentes por `uuid` + `evento_id`.

### Eventos mínimos salientes (Vagnora → Indinopy)

| Evento | Disparo | Payload mínimo |
|---|---|---|
| `eop.emitida` | Emisión del sobre con ambas firmas | `uuid`, CUITs, `bom_merkle_root`, moneda/unidad, montos, canon, `orden_produccion_id` local |
| `eop.hito_declarado` | El ejecutor declara un hito (§3.3) | `uuid`, hito n.º, %, etapa, evidencia (remito/QR, cantidades) |
| `remito.entregado` | Recepción QC conforme de una operación vinculada | `uuid` e-OP, operación/remito, CUIT receptor, coordenadas, hash de recepción |
| `factura.cerrada` | Factura con CAE vinculada a la e-OP | `uuid`, comprobante, CAE, vencimiento, monto; habilita el RCF 20 % |

### Eventos mínimos entrantes (Indinopy → Vagnora)

| Evento | Disparo | Efecto local |
|---|---|---|
| `eop.convalidada` | El Registro acepta el sobre y devuelve `registro_externo_id` | Se guarda el id externo; el hito/sobre avanza de estado |
| `eop.desembolso_confirmado` | SETP acredita un hito liquidado | Se registra el cobro/desembolso contra el hito (sin duplicar por idempotencia) |
| `eop.objecion_calidad` | Peritaje INTI o mesa objeta un hito/entrega | El hito queda `Objetado`; la OP y la etapa se pausan para revisión del taller |

### Reglas comunes

- **API keys por empresa** con whitelist de IP y rate-limit (429 con `Retry-After`), igual que la API pública vigente; la clave de Indinopy no tiene acceso a nada fuera del módulo `eop`.
- **Idempotencia de punta a punta:** reemitir el mismo `evento_id` nunca duplica hitos, cobros ni asientos (mismo criterio que la idempotencia POS por `client_tx_id`).
- **Sin red no hay bloqueo:** si Indinopy está caído, el ERP sigue operando; los eventos quedan en la cola de entregas con reintentos y se ven en la pantalla de salud de integraciones.

---

## 5. Fases de implementación sugeridas

1. **Fase 0 — Sello local:** módulo `eop` con `eop_ordenes`/`eop_etapas`/`eop_hitos`, `eopSeal.js` (Merkle + Ed25519) y flag `vinculada_eop`. Sin red: el sobre existe y es verificable offline.
2. **Fase 1 — Contrato saliente:** webhooks `eop.emitida` / `eop.hito_declarado` / `remito.entregado` / `factura.cerrada` contra un destino Indinopy de homologación; verificación HMAC en ambos extremos.
3. **Fase 2 — Contrato entrante:** `eop.convalidada`, `eop.desembolso_confirmado` (cobro contra hito) y `eop.objecion_calidad` (pausa de etapa), con pantalla de estado del sobre en la OP.
4. **Fase 3 — Cierre:** RCF 20 % contra factura con CAE, bloqueo FCE por `vinculada_eop` y reporte de canon operativo/de stock para la liquidación del fondo.

### Criterio de aceptación global

- Una OP con BOM firmada genera un `bom_merkle_root` estable: mismos insumos, misma raíz; cualquier cambio posterior es detectable.
- El evento `eop.emitida` llega firmado a Indinopy y la respuesta `eop.convalidada` deja el `registro_externo_id` guardado, sin tocar la operación fabril.
- Apagar el módulo `eop` (o no configurar Indinopy) deja el ERP operando exactamente igual que hoy.
