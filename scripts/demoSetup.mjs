import crypto from 'node:crypto';
import { initDb, runWithDatabase, closeConnection } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import {
  TIPOS_PRODUCTO,
  TIPOS_OPERACION_STOCK,
  ESTADOS_OP_STOCK,
  ETAPAS_OPORTUNIDAD,
  BASES_CALCULO_COMISION,
  BASES_IMPONIBLE_COMISION,
} from '../src/core/stateMachine.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import { defaultCrmPipelineService } from '../src/modules/crm/services/crmPipelineService.js';
import { defaultComisionService } from '../src/modules/ventas/services/comisionService.js';

const DB_NAME = process.env.DEMO_DB || 'demo';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function main() {
  initDb(DB_NAME);

  runWithDatabase(DB_NAME, () => {
    const empresaCfgRepo = new BaseRepository({ model: MODELS.empresa_config });
    const grupoRepo = new BaseRepository({ model: MODELS.grupos });
    const usuarioRepo = new BaseRepository({ model: MODELS.usuarios });
    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const productoRepo = new BaseRepository({ model: MODELS.productos });
    const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });

    // 1. Empresa Demo
    const empCfg = empresaCfgRepo.query().where('id', 1).get();
    if (empCfg && !empCfg.cuit) {
      empresaCfgRepo.update(1, {
        razon_social: 'Empresa Demo SRL',
        nombre_fantasia: 'Vagnora Demo',
        cuit: '30712345671',
        condicion_iva: 'Responsable Inscripto',
        direccion: 'Av. Corrientes 1234',
        localidad: 'CABA',
        provincia: 'Ciudad Autónoma de Buenos Aires',
        codigo_postal: '1043',
      });
    }

    // 2. Usuario admin demo
    let adminGroup = grupoRepo.query().where('es_admin', 1).get();
    if (!adminGroup) {
      const gid = grupoRepo.create({
        nombre: 'Administradores',
        descripcion: 'Acceso total demo',
        permisos_json: '["*"]',
        es_admin: 1,
      });
      adminGroup = grupoRepo.findById(gid);
    }
    const adminUser = usuarioRepo.query().where('username', 'admin').get();
    if (!adminUser) {
      usuarioRepo.create({
        username: 'admin',
        nombre: 'Administrador Demo',
        email: 'admin@demo.example.com',
        password_hash: hashPassword('admin123'),
        grupo_id: adminGroup.id,
        activo: 1,
      });
    }

    // 3. Contactos demo
    if (contactoRepo.query().count() === 0) {
      contactoRepo.create({
        nombre: 'Consumidor Final',
        tipo_documento: 'DNI',
        cuit: '00000000',
        condicion_iva: 'Consumidor Final',
        es_cliente: 1,
      });
      const cliId = contactoRepo.create({
        nombre: 'Distribuidora Norte SRL',
        razon_social: 'Distribuidora Norte SRL',
        tipo_documento: 'CUIT',
        cuit: '30709998881',
        condicion_iva: 'Responsable Inscripto',
        provincia: 'Buenos Aires',
        email: 'compras@norte.example.com',
        telefono: '+5491155550001',
        es_cliente: 1,
      });
      contactoRepo.create({
        nombre: 'Proveedor Textil Sur SA',
        tipo_documento: 'CUIT',
        cuit: '30701112223',
        condicion_iva: 'Responsable Inscripto',
        es_proveedor: 1,
      });

      defaultCrmPipelineService.createOportunidad({
        contacto_id: cliId,
        titulo: 'Reposición Temporada Invierno',
        etapa: ETAPAS_OPORTUNIDAD.PRESUPUESTO,
        valor_estimado: 480000,
        origen_canal: 'whatsapp',
      });
    }

    // 4. Productos y stock inicial demo
    if (productoRepo.query().count() === 0) {
      const items = [
        { nombre: 'Bota Urbana Cuero', codigo: 'BOT-URB', sku: 'BOT-URB-42', ean: '7790000000018', precio: 120000, costo: 65000, stock: 25 },
        { nombre: 'Campera Ruta Kevlar', codigo: 'CAM-KEV', sku: 'CAM-KEV-L', ean: '7790000000025', precio: 240000, costo: 130000, stock: 12 },
        { nombre: 'Guante Touring Piel', codigo: 'GUA-TOU', sku: 'GUA-TOU-M', ean: '7790000000032', precio: 45000, costo: 22000, stock: 40 },
      ];
      const ubi = ubicacionRepo.query().where('tipo', 'interna').get()
        || { id: ubicacionRepo.create({ codigo: 'DEP-CENTRAL', nombre: 'Depósito Central', tipo: 'interna' }) };

      const lineas = [];
      for (const it of items) {
        const pltId = prodSvc.createPlantilla({
          nombre: it.nombre,
          codigo: it.codigo,
          tipo: TIPOS_PRODUCTO.ALMACENABLE,
          udm: 'unidades',
          precio: it.precio,
          costo: it.costo,
        });
        const prod = productoRepo.query().where('plantilla_id', pltId).get();
        productoRepo.update(prod.id, {
          sku: it.sku,
          codigo_barras: it.ean,
          precio: it.precio,
          costo: it.costo,
        });
        lineas.push({ producto_id: prod.id, cantidad: it.stock });
      }

      opStockSvc.createOperacionStock({
        tipo: TIPOS_OPERACION_STOCK.RECEPCION,
        ubicacion_destino_id: ubi.id,
        estado: ESTADOS_OP_STOCK.CONFIRMADO,
        motivo: 'Stock inicial demo',
        lineas,
      });
    }

    // 5. Plan de comisiones demo
    if (defaultComisionService.listPlanes().length === 0) {
      defaultComisionService.savePlan({
        nombre: 'Plan General Mostrador (5%)',
        base_calculo: BASES_CALCULO_COMISION.VENTA_CONFIRMADA,
        base_imponible: BASES_IMPONIBLE_COMISION.NETO_SIN_IVA,
        porcentaje_default: 5,
        activo: 1,
      });
    }
  });

  closeConnection(DB_NAME);
  console.log(`Base demo "${DB_NAME}" lista en ./db/${DB_NAME}.sqlite`);
  console.log('Usuario demo: admin / admin123');
  console.log(`Para iniciar con esta base: DEFAULT_DB=${DB_NAME} npm start`);
}

main();
