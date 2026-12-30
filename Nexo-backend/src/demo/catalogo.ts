import type { Unidad } from '@prisma/client';

/** Zonas de reparto y sus comunas. Es también lo que se siembra en una base nueva. */
export const ZONAS: ReadonlyArray<readonly [zona: string, comunas: readonly string[]]> = [
  ['Centro', ['Concepción', 'Chiguayante', 'Hualqui']],
  ['Costa', ['Talcahuano', 'Hualpén', 'Penco', 'Tomé']],
  ['Sur', ['San Pedro de la Paz', 'Coronel', 'Lota', 'Arauco']],
  ['Interior', ['Los Ángeles', 'Cabrero', 'Yumbel', 'Chillán']],
];

export const CATEGORIAS = [
  'Construcción',
  'Ferretería',
  'Línea blanca',
  'Tecnología',
  'Electricidad',
  'Pinturas',
  'Jardín',
] as const;

export const PROVEEDORES: ReadonlyArray<[nombre: string, giro: string, contacto: string, dias: number]> = [
  ['Cementos del Sur', 'Materiales de construcción', 'Raúl Ortiz', 30],
  ['Proveedor Norte', 'Herramientas y ferretería', 'Marta Díaz', 30],
  ['Hogar Mayorista', 'Electrodomésticos', 'Óscar Peña', 45],
  ['Importadora Lazo', 'Tecnología y redes', 'Lucía Lazo', 30],
  ['Voltix Chile', 'Material eléctrico', 'Jaime Mora', 30],
  ['Pinturas del Valle', 'Pinturas y solventes', 'Elisa Toro', 15],
  ['Verde Campo', 'Jardinería', 'Hugo Rivas', 0],
];

/** Código, nombre, marca, unidad, costo, precio, demanda (0 es detenido) y cuánto se pide por vez. */
export type ProductoBase = readonly [string, string, string, Unidad, number, number, number, number];

/** En el orden de `CATEGORIAS`, y cada una con el proveedor del mismo lugar en `PROVEEDORES`. */
export const PRODUCTOS: ReadonlyArray<readonly ProductoBase[]> = [
  [
    ['CON-0007', 'Cemento, saco 25 kg', 'Andino', 'saco', 4100, 5490, 10, 200],
    ['CON-0012', 'Yeso, saco 25 kg', 'Andino', 'saco', 5200, 7290, 4, 80],
    ['CON-0015', 'Cal, saco 20 kg', 'Andino', 'saco', 3600, 4990, 3, 60],
    ['CON-0021', 'Plancha de yeso cartón 10 mm', 'Muralia', 'unidad', 6400, 8990, 6, 90],
    ['CON-0030', 'Fierro estriado 8 mm, barra 6 m', 'Aceros Bío', 'unidad', 3900, 5690, 6, 120],
    ['CON-0034', 'Zinc acanalado 3,66 m', 'Aceros Bío', 'unidad', 11800, 16490, 3, 50],
    ['CON-0041', 'Adhesivo cerámico, saco 25 kg', 'Pegamax', 'saco', 4300, 6290, 5, 90],
  ],
  [
    ['FER-0121', 'Taladro percutor 750 W', 'Kraftor', 'unidad', 38500, 54990, 5, 25],
    ['FER-0128', 'Esmeril angular 4 1/2"', 'Kraftor', 'unidad', 26900, 39990, 4, 20],
    ['FER-0133', 'Sierra circular 1.400 W', 'Kraftor', 'unidad', 52400, 74990, 2, 12],
    ['FER-0140', 'Juego de destornilladores, 12 piezas', 'Tenaz', 'unidad', 7900, 12990, 5, 40],
    ['FER-0145', 'Martillo carpintero 20 oz', 'Tenaz', 'unidad', 5400, 8990, 4, 40],
    ['FER-0152', 'Tornillo volcanita 6 x 1", caja 500', 'Tenaz', 'caja', 3700, 5990, 7, 80],
    ['FER-0160', 'Escalera de aluminio, 6 peldaños', 'Altura', 'unidad', 34800, 49990, 2, 12],
    ['FER-0166', 'Candado de bronce 50 mm', 'Seguro', 'unidad', 4900, 7990, 3, 40],
  ],
  [
    ['LBL-0040', 'Refrigerador 320 L', 'Frizz', 'unidad', 256000, 329990, 2, 8],
    ['LBL-0052', 'Lavadora 9 kg', 'Frizz', 'unidad', 231000, 289990, 2, 8],
    ['LBL-0058', 'Cocina a gas, 4 platos', 'Hornal', 'unidad', 148000, 199990, 2, 8],
    ['LBL-0063', 'Microondas 20 L', 'Hornal', 'unidad', 47900, 66990, 3, 15],
    ['LBL-0070', 'Hervidor eléctrico 1,7 L', 'Hornal', 'unidad', 11400, 17990, 4, 30],
    ['LBL-0077', 'Campana extractora 60 cm', 'Hornal', 'unidad', 58500, 82990, 1, 6],
  ],
  [
    ['TEC-0312', 'Router doble banda', 'Netix', 'unidad', 27900, 39990, 5, 30],
    ['TEC-0318', 'Switch de red, 8 puertos', 'Netix', 'unidad', 14800, 21990, 3, 25],
    ['TEC-0325', 'Cámara de seguridad exterior', 'Netix', 'unidad', 32600, 46990, 3, 20],
    ['TEC-0331', 'Televisor LED 43"', 'Visor', 'unidad', 158000, 209990, 2, 8],
    ['TEC-0340', 'Parlante portátil', 'Visor', 'unidad', 19000, 29990, 0, 15],
    ['TEC-0346', 'Cable HDMI 2 m', 'Netix', 'unidad', 2600, 4990, 4, 60],
  ],
  [
    ['ELE-0203', 'Cable eléctrico 2,5 mm', 'Voltix', 'metro', 340, 540, 9, 1500],
    ['ELE-0208', 'Cable eléctrico 1,5 mm', 'Voltix', 'metro', 220, 360, 8, 1500],
    ['ELE-0215', 'Enchufe doble', 'Voltix', 'unidad', 1700, 2990, 6, 120],
    ['ELE-0221', 'Interruptor simple', 'Voltix', 'unidad', 1300, 2290, 6, 120],
    ['ELE-0230', 'Automático 16 A', 'Voltix', 'unidad', 3200, 5490, 4, 80],
    ['ELE-0238', 'Ampolleta LED 9 W, caja 10', 'Lumen', 'caja', 6900, 10990, 6, 70],
    ['ELE-0244', 'Foco proyector LED 50 W', 'Lumen', 'unidad', 8800, 13990, 3, 35],
  ],
  [
    ['PIN-0018', 'Látex blanco, galón', 'Tinta Sur', 'unidad', 9700, 14990, 7, 70],
    ['PIN-0022', 'Látex blanco, tineta 4 galones', 'Tinta Sur', 'unidad', 34500, 49990, 3, 24],
    ['PIN-0027', 'Esmalte rojo, galón', 'Tinta Sur', 'unidad', 11900, 18990, 0, 20],
    ['PIN-0031', 'Barniz marino, galón', 'Tinta Sur', 'unidad', 13800, 20990, 3, 30],
    ['PIN-0036', 'Rodillo 23 cm con mango', 'Pincelar', 'unidad', 2900, 4990, 5, 60],
    ['PIN-0039', 'Brocha 3"', 'Pincelar', 'unidad', 1800, 3290, 5, 70],
  ],
  [
    ['JAR-0009', 'Cortadora de césped 1.400 W', 'Verdal', 'unidad', 79000, 109990, 0, 8],
    ['JAR-0014', 'Manguera 1/2", 20 m', 'Verdal', 'unidad', 8200, 12990, 4, 40],
    ['JAR-0019', 'Pala punta huevo', 'Verdal', 'unidad', 6100, 9490, 4, 40],
    ['JAR-0025', 'Tierra de hoja, saco 50 L', 'Verdal', 'saco', 2700, 4490, 5, 80],
    ['JAR-0033', 'Carretilla 90 L', 'Verdal', 'unidad', 29900, 42990, 2, 15],
  ],
];

export const EMPRESAS: ReadonlyArray<[nombre: string, giro: string]> = [
  ['Constructora Andes', 'Construcción'],
  ['Ferretería Sur', 'Comercio'],
  ['Hostal Los Robles', 'Hotelería'],
  ['Taller Medina', 'Servicios'],
  ['Constructora Biomar', 'Construcción'],
  ['Ferretería El Clavo', 'Comercio'],
  ['Condominio Las Lomas', 'Administración de edificios'],
  ['Restaurante La Caleta', 'Gastronomía'],
  ['Colegio San Martín', 'Educación'],
  ['Instalaciones Vega', 'Servicios'],
  ['Clínica Dental Sonríe', 'Salud'],
  ['Minimarket Don Lalo', 'Comercio'],
  ['Obras Civiles Ñuble', 'Construcción'],
  ['Hotel Costanera', 'Hotelería'],
  ['Viveros del Itata', 'Agrícola'],
  ['Maestranza Coronel', 'Industria'],
  ['Pastelería Dulce Sur', 'Gastronomía'],
  ['Inmobiliaria Quillón', 'Inmobiliaria'],
  ['Electricidad Parra', 'Servicios'],
  ['Pinturas y Terminaciones Soto', 'Construcción'],
  ['Transportes Laja', 'Transporte'],
  ['Centro Deportivo Andalién', 'Deportes'],
  ['Ferretería La Unión', 'Comercio'],
  ['Agrícola Santa Elisa', 'Agrícola'],
];

export const NOMBRES = [
  'María', 'José', 'Camila', 'Rodrigo', 'Elena', 'Tomás', 'Javiera', 'Héctor', 'Daniela', 'Marco',
  'Paula', 'Andrés', 'Francisca', 'Gonzalo', 'Rosa', 'Ignacio', 'Valentina', 'Claudio', 'Beatriz', 'Felipe',
];
export const APELLIDOS = [
  'Soto', 'Pinto', 'Fuentes', 'Sandoval', 'Contreras', 'Quezada', 'Bustos', 'Araneda', 'Millán', 'Vera',
  'Cáceres', 'Riquelme', 'Muñoz', 'Leal', 'Henríquez', 'Parra', 'Núñez', 'Ulloa', 'Espinoza', 'Gajardo',
];
export const CALLES = [
  'Av. Los Carrera', 'Maipú', 'Colón', 'Prat', 'Los Aromos', 'Freire', 'Camino al Lago', "O'Higgins",
  'Las Heras', 'Barros Arana', 'Los Copihues', 'Av. Costanera', 'San Martín', 'Los Boldos',
];
export const BANCOS = ['Banco Austral', 'Banco Cordillera', 'Banco del Valle', 'Caja Pacífico'];
