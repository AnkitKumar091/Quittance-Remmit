import { Injectable } from '@nestjs/common';
import { formatReference } from '@quittance/shared';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { InvoiceDto } from '../invoices/invoice.mapper';

/** The built-in PDF fonts only cover Latin-1; replace anything else instead of emitting garbage. */
export function pdfSafe(value: string): string {
  return value
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\t\n\r -\xff]/g, '?');
}

export interface PdfOptions {
  /** Absolute pay-page URL; rendered as a link and QR code for payable invoices. */
  payUrl: string | null;
  /** Disable stream compression (used by tests to inspect text). */
  compress?: boolean;
}

const MUTED = '#64748b';

@Injectable()
export class PdfService {
  async render(invoice: InvoiceDto, options: PdfOptions): Promise<Buffer> {
    const payable = invoice.status === 'OPEN' || invoice.status === 'PARTIALLY_PAID';
    const qr =
      payable && options.payUrl
        ? await QRCode.toBuffer(options.payUrl, { margin: 1, width: 220 })
        : null;

    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 50,
        compress: options.compress ?? true,
        info: { Title: `Invoice ${invoice.number ?? 'draft'}`, Producer: 'Quittance' },
      });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const asset = invoice.asset.code;
      const left = 50;
      const right = doc.page.width - 50;
      const width = right - left;

      // Header
      doc.font('Helvetica-Bold').fontSize(24).text('INVOICE', left, 50);
      doc
        .font('Helvetica')
        .fontSize(10)
        .fillColor(MUTED)
        .text(`${invoice.number ?? 'DRAFT'}  ·  ${invoice.status.replace('_', ' ')}`, left, 80);
      doc.fillColor('black');

      // Parties
      const top = 115;
      doc.font('Helvetica-Bold').fontSize(10).text('From', left, top);
      doc
        .font('Helvetica')
        .text(pdfSafe(invoice.fromName ?? '-'), left, top + 14, { width: width / 2 - 10 });
      doc
        .fontSize(7)
        .fillColor(MUTED)
        .text(invoice.payeeAccount, { width: width / 2 - 10 });
      doc.fillColor('black').fontSize(10);
      doc.font('Helvetica-Bold').text('Bill to', left + width / 2, top);
      const billTo = invoice.billTo
        ? [invoice.billTo.name, invoice.billTo.company, invoice.billTo.address]
            .filter(Boolean)
            .join('\n')
        : '-';
      doc.font('Helvetica').text(pdfSafe(billTo), left + width / 2, top + 14, { width: width / 2 });

      // Dates and reference
      let y = Math.max(doc.y, top + 60) + 20;
      const facts: [string, string][] = [
        ['Issued', invoice.issueDate ?? '-'],
        ['Due', invoice.dueDate],
        ['Payment reference', invoice.reference ? formatReference(invoice.reference) : '-'],
      ];
      facts.forEach(([label, value], index) => {
        const x = left + (index * width) / 3;
        doc.font('Helvetica-Bold').fontSize(9).text(label, x, y);
        doc
          .font('Helvetica')
          .fontSize(10)
          .text(value, x, y + 12);
      });

      // Line items
      y += 45;
      const cols = {
        desc: left,
        qty: left + width * 0.55,
        unit: left + width * 0.68,
        amount: left + width * 0.84,
      };
      doc.font('Helvetica-Bold').fontSize(9);
      doc.text('Description', cols.desc, y);
      doc.text('Qty', cols.qty, y, { width: width * 0.12, align: 'right' });
      doc.text('Unit price', cols.unit, y, { width: width * 0.15, align: 'right' });
      doc.text(`Amount (${asset})`, cols.amount, y, { width: width * 0.16, align: 'right' });
      y += 14;
      doc.moveTo(left, y).lineTo(right, y).strokeColor('#e2e8f0').stroke();
      y += 6;
      doc.font('Helvetica').fontSize(10);
      for (const item of invoice.items) {
        const description = pdfSafe(item.description);
        const height = doc.heightOfString(description, { width: width * 0.53 });
        if (y + height > doc.page.height - 120) {
          doc.addPage();
          y = 50;
        }
        doc.text(description, cols.desc, y, { width: width * 0.53 });
        doc.text(item.quantity, cols.qty, y, { width: width * 0.12, align: 'right' });
        doc.text(item.unitPrice, cols.unit, y, { width: width * 0.15, align: 'right' });
        doc.text(item.amount, cols.amount, y, { width: width * 0.16, align: 'right' });
        y += Math.max(height, 12) + 6;
      }
      doc.moveTo(left, y).lineTo(right, y).strokeColor('#e2e8f0').stroke();
      y += 10;

      // Totals
      const totals: [string, string, boolean?][] = [['Subtotal', invoice.subtotal]];
      if (invoice.discount !== '0') totals.push(['Discount', `-${invoice.discount}`]);
      if (invoice.taxBps > 0)
        totals.push([`Tax (${(invoice.taxBps / 100).toFixed(2)}%)`, invoice.taxAmount]);
      totals.push([`Total ${asset}`, invoice.total, true]);
      if (invoice.amountPaid !== '0') totals.push(['Paid', `-${invoice.amountPaid}`]);
      totals.push([`Balance due ${asset}`, invoice.remaining, true]);
      for (const [label, value, bold] of totals) {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
        doc.text(label, cols.unit - 60, y, { width: width * 0.15 + 60, align: 'right' });
        doc.text(value, cols.amount, y, { width: width * 0.16, align: 'right' });
        y += 16;
      }
      if (invoice.fiat) {
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(MUTED)
          .text(
            `Approx. ${invoice.fiat.total} ${invoice.fiat.currency} at ${invoice.fiat.rate} on ${invoice.fiat.at.slice(0, 10)} (display only)`,
            left,
            y,
            { width, align: 'right' },
          );
        doc.fillColor('black');
        y += 14;
      }

      // How to pay
      y += 14;
      if (payable && invoice.reference) {
        doc.font('Helvetica-Bold').fontSize(11).text('How to pay', left, y);
        doc
          .font('Helvetica')
          .fontSize(9)
          .text(
            `Send ${invoice.remaining} ${asset} on the Stellar test network to the account below, ` +
              `with the text memo ${invoice.reference}. Or scan the code to open the pay page.`,
            left,
            y + 16,
            { width: qr ? width - 130 : width },
          );
        doc
          .fontSize(8)
          .fillColor(MUTED)
          .text(invoice.payeeAccount, { width: qr ? width - 130 : width });
        if (options.payUrl) doc.text(options.payUrl, { link: options.payUrl, underline: true });
        doc.fillColor('black');
        if (qr) doc.image(qr, right - 110, y, { width: 110 });
        y = Math.max(doc.y, y + 120) + 10;
      }

      if (invoice.notes) {
        doc.font('Helvetica-Bold').fontSize(10).text('Notes', left, y);
        doc
          .font('Helvetica')
          .fontSize(9)
          .text(pdfSafe(invoice.notes), left, y + 14, { width });
      }

      if (invoice.contentHash) {
        doc
          .fontSize(7)
          .fillColor(MUTED)
          .text(
            `Content hash ${invoice.contentHash}${invoice.anchored ? ' · anchored on Stellar' : ''}`,
            left,
            doc.page.height - 60,
            { width, align: 'center', lineBreak: false },
          );
      }
      doc.end();
    });
  }
}
