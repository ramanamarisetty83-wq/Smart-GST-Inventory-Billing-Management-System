import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { BusinessConfig, SaleItemRecord, SaleRecord } from '../types/domain';
import { formatINR } from './gst';

export function generateGstInvoicePdf(
  sale: SaleRecord,
  items: SaleItemRecord[],
  business: BusinessConfig,
  options: { format: 'a4' | 'thermal'; isDuplicate?: boolean }
): void {
  if (options.format === 'thermal') {
    const estimatedHeight = Math.max(150, 105 + items.length * 14);
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [80, estimatedHeight],
    });

    let y = 8;
    const cx = 40;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(business.businessName.toUpperCase(), cx, y, { align: 'center' });
    y += 4.5;

    doc.setFontSize(8.5);
    doc.text('TAX INVOICE', cx, y, { align: 'center' });
    y += 4;

    if (options.isDuplicate || sale.printCount > 0) {
      doc.setFontSize(7.5);
      doc.text('*** DUPLICATE COPY ***', cx, y, { align: 'center' });
      y += 4;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    if (business.address) {
      const addrLines = doc.splitTextToSize(business.address, 70);
      doc.text(addrLines, cx, y, { align: 'center' });
      y += addrLines.length * 3.2;
    }
    if (business.phone) {
      doc.text(`Ph: ${business.phone}`, cx, y, { align: 'center' });
      y += 3.5;
    }
    if (business.gstin) {
      doc.text(`GSTIN: ${business.gstin}`, cx, y, { align: 'center' });
      y += 3.5;
    }
    doc.text(`State: ${business.registrationState} (${business.gstStateCode})`, cx, y, { align: 'center' });
    y += 3;

    doc.line(4, y, 76, y);
    y += 4;

    doc.setFontSize(7.2);
    doc.text(`Inv No: ${sale.invoiceNumber}`, 4, y);
    y += 3.5;
    doc.text(`Date: ${sale.invoiceDate}`, 4, y);
    y += 3.5;
    doc.text(`Cust: ${sale.customerName}`, 4, y);
    y += 3.5;
    if (sale.customerGstin) {
      doc.text(`Cust GSTIN: ${sale.customerGstin}`, 4, y);
      y += 3.5;
    }
    doc.text(`Supply: ${sale.placeOfSupplyState} (${sale.placeOfSupplyCode}) - ${sale.supplyType.toUpperCase()}`, 4, y);
    y += 3;

    doc.line(4, y, 76, y);
    y += 4;

    doc.setFont('helvetica', 'bold');
    doc.text('Item', 4, y);
    doc.text('Qty', 43, y, { align: 'right' });
    doc.text('GST', 54, y, { align: 'right' });
    doc.text('Total', 76, y, { align: 'right' });
    y += 2;
    doc.line(4, y, 76, y);
    y += 3.5;

    doc.setFont('helvetica', 'normal');
    for (const item of items) {
      const nameLines = doc.splitTextToSize(item.productName, 36);
      doc.text(nameLines, 4, y);
      doc.text(`${item.quantity} ${item.unit}`, 43, y, { align: 'right' });
      doc.text(`${item.gstRate}%`, 54, y, { align: 'right' });
      doc.text(item.totalAmount.toFixed(2), 76, y, { align: 'right' });
      y += Math.max(4, nameLines.length * 3.3);
      doc.setFontSize(6.5);
      doc.text(`HSN:${item.hsnCode} @ ${item.rate.toFixed(2)}`, 4, y);
      doc.setFontSize(7.2);
      y += 3.5;
    }

    doc.line(4, y, 76, y);
    y += 4;

    const addSummaryRow = (label: string, val: string, bold = false) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.text(label, 4, y);
      doc.text(val, 76, y, { align: 'right' });
      y += 3.8;
    };

    addSummaryRow('Taxable Value', sale.taxableValue.toFixed(2));
    if (sale.discountTotal > 0) addSummaryRow('Discount', `-${sale.discountTotal.toFixed(2)}`);
    if (sale.supplyType === 'intra') {
      addSummaryRow('CGST', sale.cgstTotal.toFixed(2));
      addSummaryRow('SGST', sale.sgstTotal.toFixed(2));
    } else {
      addSummaryRow('IGST', sale.igstTotal.toFixed(2));
    }
    if (sale.roundOff !== 0) addSummaryRow('Round Off', sale.roundOff.toFixed(2));
    doc.line(4, y, 76, y);
    y += 4;
    doc.setFontSize(8.5);
    addSummaryRow('GRAND TOTAL (INR)', sale.grandTotal.toFixed(2), true);
    doc.setFontSize(7.2);
    addSummaryRow(`Paid (${sale.paymentMethod.toUpperCase()})`, sale.paidAmount.toFixed(2));
    if (sale.balanceDue > 0) addSummaryRow('Balance Due', sale.balanceDue.toFixed(2), true);

    y += 2;
    doc.line(4, y, 76, y);
    y += 4;
    doc.setFontSize(6.5);
    const wordsLines = doc.splitTextToSize(sale.amountInWords, 72);
    doc.text(wordsLines, 4, y);
    y += wordsLines.length * 3.2 + 3;
    doc.text('Thank you for your business!', cx, y, { align: 'center' });

    doc.save(`${sale.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_thermal.pdf`);
    return;
  }

  // A4 Rule 46 CGST Tax Invoice
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setDrawColor(203, 213, 225);
  doc.rect(10, 10, pageWidth - 20, 277);

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(business.businessName.toUpperCase(), 15, 20);

  doc.setFontSize(11);
  doc.setTextColor(30, 64, 175);
  doc.text('TAX INVOICE', pageWidth - 15, 19, { align: 'right' });

  if (options.isDuplicate || sale.printCount > 0) {
    doc.setFontSize(8);
    doc.setTextColor(180, 83, 9);
    doc.text('DUPLICATE FOR RECIPIENT', pageWidth - 15, 24, { align: 'right' });
  }

  if (sale.status === 'cancelled') {
    doc.setFontSize(10);
    doc.setTextColor(220, 38, 38);
    doc.text('CANCELLED INVOICE', pageWidth - 15, 29, { align: 'right' });
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  let headerY = 26;
  if (business.address) {
    const addr = doc.splitTextToSize(business.address, 105);
    doc.text(addr, 15, headerY);
    headerY += addr.length * 4;
  }
  const contactParts: string[] = [];
  if (business.phone) contactParts.push(`Phone: ${business.phone}`);
  if (business.email) contactParts.push(`Email: ${business.email}`);
  if (contactParts.length > 0) {
    doc.text(contactParts.join(' | '), 15, headerY);
    headerY += 4.2;
  }
  doc.text(
    `GSTIN: ${business.gstin || 'Not Configured'} | State: ${business.registrationState} (Code: ${business.gstStateCode})`,
    15,
    headerY
  );

  // Invoice Metadata & Customer Grid
  const boxTop = Math.max(46, headerY + 6);
  doc.line(10, boxTop, pageWidth - 10, boxTop);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Bill To (Recipient):', 15, boxTop + 6);
  doc.text('Invoice Details:', pageWidth / 2 + 5, boxTop + 6);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  let leftY = boxTop + 11;
  doc.setFont('helvetica', 'bold');
  doc.text(sale.customerName, 15, leftY);
  doc.setFont('helvetica', 'normal');
  leftY += 4.5;
  if (sale.customerAddress) {
    const cAddr = doc.splitTextToSize(sale.customerAddress, 85);
    doc.text(cAddr, 15, leftY);
    leftY += cAddr.length * 4;
  }
  if (sale.customerPhone) {
    doc.text(`Phone: ${sale.customerPhone}`, 15, leftY);
    leftY += 4.2;
  }
  doc.text(`Customer GSTIN: ${sale.customerGstin || 'Unregistered'}`, 15, leftY);
  leftY += 4.2;
  doc.text(`Place of Supply: ${sale.placeOfSupplyState} (${sale.placeOfSupplyCode})`, 15, leftY);

  let rightY = boxTop + 11;
  const rx = pageWidth / 2 + 5;
  doc.text(`Invoice No: ${sale.invoiceNumber}`, rx, rightY);
  rightY += 4.5;
  doc.text(`Invoice Date: ${sale.invoiceDate}`, rx, rightY);
  rightY += 4.5;
  doc.text(`Supply Type: ${sale.supplyType === 'intra' ? 'Intra-State (CGST + SGST)' : 'Inter-State (IGST)'}`, rx, rightY);
  rightY += 4.5;
  doc.text(`Payment Method: ${sale.paymentMethod.toUpperCase()} | Status: ${sale.paymentStatus.toUpperCase()}`, rx, rightY);
  rightY += 4.5;
  doc.text(`Financial Year: ${business.financialYear}`, rx, rightY);

  const tableStartY = Math.max(leftY, rightY) + 6;
  const isIntra = sale.supplyType === 'intra';

  const head = isIntra
    ? [['#', 'Description', 'HSN', 'Qty', 'Rate', 'Disc', 'Taxable', 'GST%', 'CGST', 'SGST', 'Total']]
    : [['#', 'Description', 'HSN', 'Qty', 'Rate', 'Disc', 'Taxable', 'GST%', 'IGST', 'Total']];

  const body = items.map((item, idx) =>
    isIntra
      ? [
          String(idx + 1),
          item.productName,
          item.hsnCode,
          `${item.quantity} ${item.unit}`,
          item.rate.toFixed(2),
          item.discountAmount.toFixed(2),
          item.taxableValue.toFixed(2),
          `${item.gstRate}%`,
          item.cgstAmount.toFixed(2),
          item.sgstAmount.toFixed(2),
          item.totalAmount.toFixed(2),
        ]
      : [
          String(idx + 1),
          item.productName,
          item.hsnCode,
          `${item.quantity} ${item.unit}`,
          item.rate.toFixed(2),
          item.discountAmount.toFixed(2),
          item.taxableValue.toFixed(2),
          `${item.gstRate}%`,
          item.igstAmount.toFixed(2),
          item.totalAmount.toFixed(2),
        ]
  );

  autoTable(doc, {
    startY: tableStartY,
    margin: { left: 10, right: 10 },
    head,
    body,
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
    styles: { cellPadding: 2 },
  });

  const afterTableY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? tableStartY + 20) + 6;

  // Totals block
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('Amount in Words:', 15, afterTableY);
  doc.setFont('helvetica', 'normal');
  const words = doc.splitTextToSize(sale.amountInWords, 100);
  doc.text(words, 15, afterTableY + 4.5);

  let sumY = afterTableY;
  const labelX = 135;
  const valX = pageWidth - 15;
  const addTot = (label: string, val: string, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.text(label, labelX, sumY);
    doc.text(val, valX, sumY, { align: 'right' });
    sumY += 5;
  };

  addTot('Taxable Value:', formatINR(sale.taxableValue));
  if (sale.discountTotal > 0) addTot('Total Discount:', formatINR(sale.discountTotal));
  if (isIntra) {
    addTot('CGST:', formatINR(sale.cgstTotal));
    addTot('SGST:', formatINR(sale.sgstTotal));
  } else {
    addTot('IGST:', formatINR(sale.igstTotal));
  }
  addTot('Round Off:', formatINR(sale.roundOff));
  doc.line(labelX, sumY - 2, valX, sumY - 2);
  addTot('Grand Total:', formatINR(sale.grandTotal), true);
  addTot('Paid Amount:', formatINR(sale.paidAmount));
  if (sale.balanceDue > 0) addTot('Balance Due:', formatINR(sale.balanceDue), true);

  // Bank Details & Signature
  const footerY = Math.max(sumY + 8, afterTableY + 32);
  if (footerY < 265) {
    doc.line(10, footerY, pageWidth - 10, footerY);
    doc.setFontSize(8);
    if (business.bankName || business.bankAccountNo) {
      doc.setFont('helvetica', 'bold');
      doc.text('Bank Details:', 15, footerY + 6);
      doc.setFont('helvetica', 'normal');
      doc.text(`Bank: ${business.bankName} | Branch: ${business.bankBranch}`, 15, footerY + 10.5);
      doc.text(`A/C: ${business.bankAccountNo} | IFSC: ${business.bankIfsc}`, 15, footerY + 15);
    }

    doc.setFont('helvetica', 'bold');
    doc.text(business.invoiceSignatureText || `For ${business.businessName}`, pageWidth - 15, footerY + 6, {
      align: 'right',
    });
    doc.setFont('helvetica', 'normal');
    doc.text('Authorised Signatory', pageWidth - 15, footerY + 22, { align: 'right' });
  }

  doc.save(`${sale.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
}

export function generateReportPdf(
  title: string,
  subtitle: string,
  columns: string[],
  rows: (string | number)[][],
  business: BusinessConfig,
  summaryLines: { label: string; value: string }[] = []
): void {
  const doc = new jsPDF({ orientation: columns.length > 7 ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`${business.businessName} — ${title}`, 14, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(subtitle, 14, 22);
  if (business.gstin) {
    doc.text(`GSTIN: ${business.gstin} | State: ${business.registrationState} (${business.gstStateCode})`, 14, 27);
  }

  autoTable(doc, {
    startY: business.gstin ? 32 : 27,
    head: [columns],
    body: rows,
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 8 },
  });

  if (summaryLines.length > 0) {
    let y =
      ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 40) + 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    for (const s of summaryLines) {
      doc.text(`${s.label}: ${s.value}`, 14, y);
      y += 5;
    }
  }

  doc.save(`${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.pdf`);
}
