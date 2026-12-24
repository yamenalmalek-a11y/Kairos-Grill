import { KAIROS_INFO, formatEuro } from '@/src/data/kairosData';
import { OrderRecord } from '@/src/services/kairosFirebase';

export type ReceiptPaperWidth = '58mm' | '80mm';

const CP858_MAP: Record<string, number> = {
  ä: 0x84,
  ö: 0x94,
  ü: 0x81,
  Ä: 0x8e,
  Ö: 0x99,
  Ü: 0x9a,
  ß: 0xe1,
  '€': 0xd5,
  '°': 0xf8,
  '·': 0xfa,
  '–': 0x2d,
  '—': 0x2d,
  '×': 0x78,
};

function encodeCp858(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    if (ch in CP858_MAP) {
      bytes.push(CP858_MAP[ch]);
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code >= 0x0a && code <= 0x7e) {
      bytes.push(code);
    } else if (code === 0x0d) {
      bytes.push(0x0d);
    } else {
      // Non-CP858 glyph fallback so thermal printer never prints corrupted symbols
      bytes.push(0x20);
    }
  }
  return bytes;
}

function padColumns(left: string, right: string, totalCols: number): string {
  const cleanLeft = left.replace(/\s+/g, ' ').trim();
  const cleanRight = right.trim();
  const maxRightGap = cleanRight.length + 1;
  const maxSingleLeft = Math.max(8, totalCols - maxRightGap);
  if (cleanLeft.length <= maxSingleLeft) {
    const spaces = Math.max(1, totalCols - cleanLeft.length - cleanRight.length);
    return `${cleanLeft}${' '.repeat(spaces)}${cleanRight}`;
  }
  // Word-wrap long item names neatly without cutting words in half
  const lines: string[] = [];
  let remaining = cleanLeft;
  while (remaining.length > totalCols) {
    let splitAt = remaining.lastIndexOf(' ', totalCols);
    if (splitAt <= 4) {
      splitAt = totalCols;
    }
    lines.push(remaining.slice(0, splitAt).trimEnd());
    remaining = `  ${remaining.slice(splitAt).trimStart()}`;
  }
  if (remaining.length <= maxSingleLeft) {
    const spaces = Math.max(1, totalCols - remaining.length - cleanRight.length);
    lines.push(`${remaining}${' '.repeat(spaces)}${cleanRight}`);
  } else {
    lines.push(remaining);
    const spaces = Math.max(0, totalCols - cleanRight.length);
    lines.push(`${' '.repeat(spaces)}${cleanRight}`);
  }
  return lines.join('\n');
}

export function getReceiptOrderDate(order: OrderRecord): string {
  const dateObj = order.createdAt?.toDate ? order.createdAt.toDate() : new Date();
  return dateObj.toLocaleString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getReceiptQrTarget(order: OrderRecord): string {
  if (order.orderMode === 'delivery') {
    if (order.gpsText && order.gpsText.trim().length > 0) {
      return `https://maps.google.com/?q=${encodeURIComponent(order.gpsText.trim())}`;
    }
    if (order.address) {
      return `https://maps.google.com/?q=${encodeURIComponent(`${order.address}, Rostock`)}`;
    }
  }
  const phoneDigits = order.customerPhone.replace(/[^\d]/g, '');
  if (phoneDigits) {
    return `tel:${order.customerPhone}`;
  }
  return `https://maps.google.com/?q=${encodeURIComponent('Kairos Grill, Schiffbauerring 59, 18109 Rostock')}`;
}

export function buildThermalReceiptText(
  order: OrderRecord,
  paperWidth: ReceiptPaperWidth = '58mm'
): string {
  const cols = paperWidth === '58mm' ? 32 : 46;
  const line = '-'.repeat(cols);
  const dblLine = '='.repeat(cols);
  const isPaid = order.paymentMethod === 'payment_link';
  const payBadge = isPaid ? 'BEZAHLT (ONLINE)' : 'BARZAHLUNG BEI ERHALT';
  const modeBadge =
    order.orderMode === 'pickup' ? 'ABHOLUNG IM RESTAURANT' : 'LIEFERUNG';

  const out: string[] = [
    KAIROS_INFO.brandName.toUpperCase(),
    KAIROS_INFO.address,
    `Tel: ${KAIROS_INFO.phoneDisplay}`,
    dblLine,
    `BESTELLUNG #${order.orderNumber}`,
    `Datum: ${getReceiptOrderDate(order)}`,
    `Typ:   ${modeBadge}`,
    `Zahl.: ${payBadge}`,
    line,
    `Kunde: ${order.customerName}`,
    `Tel:   ${order.customerPhone}`,
    `Adr:   ${order.address}`,
    line,
  ];

  for (const item of order.items) {
    const label = `${item.qty}x ${item.itemNumber ? `#${item.itemNumber} ` : ''}${item.nameDe}`;
    const price = formatEuro(item.unitPrice * item.qty);
    out.push(padColumns(label, price, cols));
    if (item.variantLabel) {
      out.push(`   (${item.variantLabel})`);
    }
  }

  if (order.notes && order.notes.trim().length > 0) {
    out.push(line);
    out.push(`HINWEIS: ${order.notes.trim()}`);
  }

  const grossItemsTotal = Math.max(0, +(order.total - order.deliveryFee).toFixed(2));
  out.push(line);
  out.push(padColumns('Zwischensumme (inkl.)', formatEuro(grossItemsTotal), cols));
  out.push(padColumns('Liefergebühr', formatEuro(order.deliveryFee), cols));
  out.push(dblLine);
  out.push(padColumns('GESAMT (inkl. MwSt.)', formatEuro(order.total), cols));
  out.push(line);
  if (order.foodTax > 0) {
    out.push(padColumns('inkl. 7% MwSt. (Speisen)', formatEuro(order.foodTax), cols));
  }
  if (order.drinksTax > 0) {
    out.push(padColumns('inkl. 19% MwSt. (Getränke)', formatEuro(order.drinksTax), cols));
  }
  out.push(padColumns('Netto', formatEuro(order.subtotal), cols));
  out.push(dblLine);
  out.push('Vielen Dank für Ihre Bestellung!');
  out.push(`${KAIROS_INFO.brandName} · Rostock`);

  return out.join('\n');
}

export function buildThermalEscPosBase64(
  order: OrderRecord,
  paperWidth: ReceiptPaperWidth = '58mm'
): string {
  const cols = paperWidth === '58mm' ? 32 : 46;
  const line = `${'-'.repeat(cols)}\n`;
  const dblLine = `${'='.repeat(cols)}\n`;
  const isPaid = order.paymentMethod === 'payment_link';
  const payText = isPaid ? 'BEZAHLT (ONLINE)' : 'BARZAHLUNG';
  const modeText = order.orderMode === 'pickup' ? 'ABHOLUNG' : 'LIEFERUNG';

  const bytes: number[] = [];
  const pushRaw = (...vals: number[]) => bytes.push(...vals);
  const pushText = (txt: string) => bytes.push(...encodeCp858(txt));

  // ESC @ (Init), ESC t 19 (CP858 West European / € umlauts)
  pushRaw(0x1b, 0x40, 0x1b, 0x74, 0x13);

  // Center & Double Size Title: KAIROS GRILL
  pushRaw(0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01, 0x1d, 0x21, 0x11);
  pushText('KAIROS GRILL\n');
  pushRaw(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);
  pushText(`${KAIROS_INFO.address}\n`);
  pushText(`Tel: ${KAIROS_INFO.phoneDisplay}\n`);
  pushText(dblLine);

  // Order Number & Status Inverted Bar
  pushRaw(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x11);
  pushText(`#${order.orderNumber}\n`);
  pushRaw(0x1d, 0x21, 0x00);
  pushText(`${getReceiptOrderDate(order)}\n\n`);

  // Reverse black/white highlight bar: GS B 1
  pushRaw(0x1d, 0x42, 0x01);
  pushText(`  ${payText} · ${modeText}  \n`);
  pushRaw(0x1d, 0x42, 0x00, 0x1b, 0x45, 0x00);

  // Switch back to left-aligned customer & item block
  pushRaw(0x1b, 0x61, 0x00);
  pushText(line);
  pushRaw(0x1b, 0x45, 0x01);
  pushText(`${order.customerName}\n`);
  pushRaw(0x1b, 0x45, 0x00);
  pushText(`Tel: ${order.customerPhone}\n`);
  pushText(`${order.address}\n`);
  pushText(line);

  // Items
  for (const item of order.items) {
    const left = `${item.qty}x ${item.itemNumber ? `#${item.itemNumber} ` : ''}${item.nameDe}`;
    const right = formatEuro(item.unitPrice * item.qty);
    pushRaw(0x1b, 0x45, 0x01);
    pushText(`${padColumns(left, right, cols)}\n`);
    pushRaw(0x1b, 0x45, 0x00);
    if (item.variantLabel) {
      pushText(`   (${item.variantLabel})\n`);
    }
  }

  if (order.notes && order.notes.trim().length > 0) {
    pushText(line);
    pushRaw(0x1b, 0x45, 0x01);
    pushText(`HINWEIS: ${order.notes.trim()}\n`);
    pushRaw(0x1b, 0x45, 0x00);
  }

  // Totals (Gross VAT-inclusive)
  const grossItemsTotalEsc = Math.max(0, +(order.total - order.deliveryFee).toFixed(2));
  pushText(line);
  pushText(`${padColumns('Zwischensumme (inkl.)', formatEuro(grossItemsTotalEsc), cols)}\n`);
  pushText(`${padColumns('Lieferung', formatEuro(order.deliveryFee), cols)}\n`);
  pushText(dblLine);

  // Large bold GESAMT
  pushRaw(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
  pushText(`${padColumns('GESAMT', formatEuro(order.total), cols)}\n`);
  pushRaw(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);
  pushText(line);
  if (order.foodTax > 0) {
    pushText(`${padColumns('inkl. 7% MwSt.', formatEuro(order.foodTax), cols)}\n`);
  }
  if (order.drinksTax > 0) {
    pushText(`${padColumns('inkl. 19% MwSt.', formatEuro(order.drinksTax), cols)}\n`);
  }
  pushText(`${padColumns('Netto', formatEuro(order.subtotal), cols)}\n`);
  pushText(dblLine);

  // Footer centered + Feed & Cut
  pushRaw(0x1b, 0x61, 0x01);
  pushText('Vielen Dank für Ihre Bestellung!\n');
  pushText('Kairos Grill · Rostock\n\n\n\n');
  pushRaw(0x1d, 0x56, 0x42, 0x00);

  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function buildRawBtEscPosUri(
  order: OrderRecord,
  paperWidth: ReceiptPaperWidth = '58mm'
): string {
  return `rawbt:base64,${buildThermalEscPosBase64(order, paperWidth)}`;
}

export function buildKairosPrintUri(
  order: OrderRecord,
  paperWidth: ReceiptPaperWidth = '58mm',
  target = ''
): string {
  const escPos = buildThermalEscPosBase64(order, paperWidth);
  const text = buildThermalReceiptText(order, paperWidth);
  const params = new URLSearchParams({
    data: escPos,
    text,
    qr: getReceiptQrTarget(order),
    w: paperWidth === '80mm' ? '80' : '58',
    job: `Kairos_${order.orderNumber}`,
  });
  if (target && target.trim().length > 0) {
    params.set('target', target.trim());
  }
  return `kairosprint://print?${params.toString()}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildThermalReceiptHtml(
  order: OrderRecord,
  paperWidth: ReceiptPaperWidth = '58mm',
  qrSvg = ''
): string {
  const sheetWidth = paperWidth === '58mm' ? '54mm' : '74mm';
  const pageWidth = paperWidth === '58mm' ? '58mm' : '80mm';
  const isPaid = order.paymentMethod === 'payment_link';
  const payText = isPaid ? 'BEZAHLT (ONLINE)' : 'BARZAHLUNG';
  const modeText = order.orderMode === 'pickup' ? 'ABHOLUNG' : 'LIEFERUNG';
  const dateStr = getReceiptOrderDate(order);

  const itemsHtml = order.items
    .map((item) => {
      const label = `${item.qty}x ${item.itemNumber ? `#${item.itemNumber} ` : ''}${item.nameDe}`;
      const price = formatEuro(item.unitPrice * item.qty);
      const variantHtml = item.variantLabel
        ? `<div class="variant">+ ${escapeHtml(item.variantLabel)}</div>`
        : '';
      return `
        <div class="item">
          <div class="item-row">
            <span class="item-name">${escapeHtml(label)}</span>
            <span class="item-price">${escapeHtml(price)}</span>
          </div>
          ${variantHtml}
        </div>
      `;
    })
    .join('');

  const notesHtml =
    order.notes && order.notes.trim().length > 0
      ? `
        <div class="notes-box">
          <div class="notes-title">HINWEIS / NOTIZ:</div>
          <div class="notes-body">${escapeHtml(order.notes.trim())}</div>
        </div>
      `
      : '';

  const grossItemsTotalHtml = Math.max(0, +(order.total - order.deliveryFee).toFixed(2));
  const foodTaxHtml =
    order.foodTax > 0
      ? `<div class="tot-row"><span>inkl. 7% MwSt.:</span><span>${escapeHtml(formatEuro(order.foodTax))}</span></div>`
      : '';
  const drinksTaxHtml =
    order.drinksTax > 0
      ? `<div class="tot-row"><span>inkl. 19% MwSt.:</span><span>${escapeHtml(formatEuro(order.drinksTax))}</span></div>`
      : '';

  const safeQrHtml =
    qrSvg && qrSvg.trim().startsWith('<svg')
      ? `
        <div class="qr-wrap">
          <div class="qr-box">${qrSvg}</div>
          <div class="qr-caption">${
            order.orderMode === 'delivery'
              ? 'QR: Navi / Adresse scannen'
              : 'QR: Kontakt / Bestellung'
          }</div>
        </div>
      `
      : '';

  return `<!DOCTYPE html>
<html lang="de" dir="ltr">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  @page { size: ${pageWidth} auto; margin: 1.5mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #000000;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    width: ${sheetWidth};
    margin: 0 auto;
    padding: 2mm 1.5mm;
    line-height: 1.3;
  }
  .header {
    text-align: center;
    padding-bottom: 6px;
    border-bottom: 2px solid #000;
  }
  .brand {
    font-size: 18px;
    font-weight: 900;
    text-transform: uppercase;
    letter-spacing: -0.3px;
  }
  .meta {
    font-size: 10px;
    font-weight: 700;
    margin-top: 2px;
  }
  .order-box {
    text-align: center;
    padding: 6px 0;
    border-bottom: 1px dashed #000;
  }
  .order-mode {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
  }
  .order-num {
    font-size: 21px;
    font-weight: 900;
    margin: 3px 0;
  }
  .pay-badge {
    background: #000;
    color: #fff;
    padding: 4px 6px;
    font-size: 11px;
    font-weight: 900;
    text-transform: uppercase;
  }
  .cust-box {
    padding: 6px 0;
    border-bottom: 1px dashed #000;
    font-size: 11px;
  }
  .cust-name { font-size: 12px; font-weight: 900; }
  .cust-line { font-weight: 700; word-break: break-word; margin-top: 1px; }
  .items-box {
    padding: 6px 0;
    border-bottom: 1px dashed #000;
    font-size: 11px;
  }
  .item { margin-bottom: 5px; }
  .item:last-child { margin-bottom: 0; }
  .item-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 6px;
    font-weight: 700;
  }
  .item-name { word-break: break-word; }
  .item-price { white-space: nowrap; }
  .variant { padding-left: 10px; font-size: 10px; font-weight: 600; }
  .notes-box {
    margin: 6px 0;
    border: 2px solid #000;
    padding: 5px;
    font-size: 11px;
  }
  .notes-title { font-size: 10px; font-weight: 900; text-transform: uppercase; }
  .notes-body { font-weight: 700; word-break: break-word; }
  .totals-box {
    padding: 6px 0;
    border-bottom: 2px solid #000;
    font-size: 11px;
  }
  .tot-row {
    display: flex;
    justify-content: space-between;
    margin-bottom: 2px;
  }
  .grand-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding-top: 5px;
    margin-top: 4px;
    border-top: 1px solid #000;
    font-size: 15px;
    font-weight: 900;
  }
  .qr-wrap {
    padding-top: 8px;
    text-align: center;
  }
  .qr-box {
    width: 25mm;
    height: 25mm;
    margin: 0 auto;
  }
  .qr-box svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .qr-caption {
    font-size: 9px;
    font-weight: 700;
    text-transform: uppercase;
    margin-top: 3px;
  }
  .footer {
    padding-top: 6px;
    margin-top: 6px;
    border-top: 1px dashed #000;
    text-align: center;
    font-size: 10px;
    font-weight: 700;
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div class="brand">${escapeHtml(KAIROS_INFO.brandName)}</div>
      <div class="meta">${escapeHtml(KAIROS_INFO.address)}</div>
      <div class="meta">Tel: ${escapeHtml(KAIROS_INFO.phoneDisplay)}</div>
    </div>
    <div class="order-box">
      <div class="order-mode">${escapeHtml(modeText)} · ${escapeHtml(dateStr)}</div>
      <div class="order-num">#${escapeHtml(order.orderNumber)}</div>
      <div class="pay-badge">${escapeHtml(payText)}</div>
    </div>
    <div class="cust-box">
      <div class="cust-name">${escapeHtml(order.customerName)}</div>
      <div class="cust-line">Tel: ${escapeHtml(order.customerPhone)}</div>
      <div class="cust-line">${escapeHtml(order.address)}</div>
    </div>
    <div class="items-box">
      ${itemsHtml}
    </div>
    ${notesHtml}
    <div class="totals-box">
      <div class="tot-row"><span>Zwischensumme (inkl.):</span><span>${escapeHtml(formatEuro(grossItemsTotalHtml))}</span></div>
      <div class="tot-row"><span>Lieferung:</span><span>${escapeHtml(formatEuro(order.deliveryFee))}</span></div>
      <div class="grand-row"><span>GESAMT (inkl. MwSt.)</span><span>${escapeHtml(formatEuro(order.total))}</span></div>
      ${foodTaxHtml}
      ${drinksTaxHtml}
      <div class="tot-row"><span>Netto:</span><span>${escapeHtml(formatEuro(order.subtotal))}</span></div>
    </div>
    ${safeQrHtml}
    <div class="footer">
      <div>Vielen Dank für Ihre Bestellung!</div>
      <div>${escapeHtml(KAIROS_INFO.brandName)} · Rostock</div>
    </div>
  </div>
</body>
</html>`;
}

