import { Readable } from 'node:stream';

import type { Content, ContentText, TDocumentDefinitions } from 'pdfmake/interfaces';
import PdfPrinter from 'pdfmake/src/printer';

import { hoy, soloFecha } from '../common';
import type { DespachoCompleto } from './despachos.service';

export const numeroDeGuia = (id: number): string => `G-${String(id).padStart(4, '0')}`;

// Las fuentes estándar de PDF no necesitan archivos y cubren las tildes.
const FUENTES = {
  Helvetica: {
    normal: 'Helvetica',
    bold: 'Helvetica-Bold',
    italics: 'Helvetica-Oblique',
    bolditalics: 'Helvetica-BoldOblique',
  },
};
const GRIS = '#5d6664';
const LINEA = '#c9d3cf';

/** Una página por despacho, con lugar para la firma de quien recibe. */
export function pdfDeGuias(despachos: DespachoCompleto[]): Readable {
  const definicion: TDocumentDefinitions = {
    pageSize: 'LETTER',
    pageMargins: [40, 44, 40, 44],
    defaultStyle: { font: 'Helvetica', fontSize: 10, lineHeight: 1.15 },
    info: { title: 'Guía de despacho' },
    content: despachos.map(pagina),
    footer: (actual: number, total: number) => ({
      margin: [40, 14, 40, 0],
      fontSize: 8,
      color: GRIS,
      columns: [
        { text: 'Documento interno de reparto. No es un documento tributario.' },
        { text: `Página ${actual} de ${total}`, alignment: 'right' },
      ],
    }),
  };
  const documento = new PdfPrinter(FUENTES).createPdfKitDocument(definicion);
  documento.end();
  return documento;
}

const dia = (fecha: Date | null) => soloFecha(fecha)?.split('-').reverse().join('-') ?? '';

function pagina(d: DespachoCompleto, indice: number): Content {
  const { pedido } = d;
  const { cliente, direccion, lineas } = pedido;
  const campo = (etiqueta: string, valor: string | null | undefined): Content => ({
    stack: [
      { text: etiqueta, fontSize: 8, color: GRIS },
      { text: valor?.trim() || 'Sin dato', margin: [0, 0, 0, 8] },
    ],
  });
  const celda = (text: string, extra: object = {}): ContentText => ({ text, margin: [0, 3, 0, 3], ...extra });

  return {
    ...(indice > 0 && { pageBreak: 'before' as const }),
    stack: [
      {
        columns: [
          { text: `Guía de despacho ${numeroDeGuia(d.id)}`, fontSize: 18, bold: true },
          { text: `Emitida el ${dia(hoy())}`, alignment: 'right', color: GRIS, margin: [0, 7, 0, 0] },
        ],
      },
      { text: `Pedido ${pedido.id}`, margin: [0, 2, 0, 14], fontSize: 12 },
      {
        columns: [
          {
            stack: [
              campo('Cliente', cliente.nombre),
              campo('RUT', cliente.rut),
              campo('Contacto', [cliente.contacto, cliente.tel].filter(Boolean).join(', ')),
              campo(
                'Dirección',
                [direccion?.direccion, direccion?.sucursal, direccion?.sector?.sector].filter(Boolean).join(', '),
              ),
            ],
          },
          {
            stack: [
              campo('Fecha programada', [dia(d.fecha), d.hora].filter(Boolean).join(', ')),
              campo('Repartidor', d.repartidor?.nombre || d.repartidor?.username),
              campo('Vehículo', d.vehiculo),
              campo('Zona', direccion?.sector?.zona.zona),
            ],
          },
        ],
        columnGap: 24,
      },
      {
        margin: [0, 8, 0, 0],
        table: {
          headerRows: 1,
          widths: [80, '*', 60, 60],
          body: [
            ['Código', 'Producto', 'Unidad', 'Cantidad'].map((t, i) =>
              celda(t, { bold: true, ...(i === 3 && { alignment: 'right' }) }),
            ),
            ...lineas.map((l) => [
              celda(l.producto.codigo),
              celda(l.producto.nombre),
              celda(l.producto.unidad),
              celda(l.cantidad.toLocaleString('es-CL'), { alignment: 'right' }),
            ]),
          ],
        },
        layout: {
          hLineWidth: (i: number) => (i === 0 ? 0 : 0.7),
          vLineWidth: () => 0,
          hLineColor: () => LINEA,
        },
      },
      ...(pedido.notas ? [{ margin: [0, 14, 0, 0] as [number, number, number, number], ...(campo('Notas del pedido', pedido.notas) as object) } as Content] : []),
      {
        margin: [0, 56, 0, 0],
        unbreakable: true,
        columnGap: 30,
        columns: ['Nombre y RUT de quien recibe', 'Firma'].map((texto) => ({
          stack: [
            { canvas: [{ type: 'line' as const, x1: 0, y1: 0, x2: 240, y2: 0, lineWidth: 0.7 }] },
            { text: texto, fontSize: 8, color: GRIS, margin: [0, 4, 0, 0] as [number, number, number, number] },
          ],
        })),
      },
    ],
  };
}
