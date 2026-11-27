import {jsPDF} from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {Product, ShopSettings} from '../types';
import {formatMoney, type PeriodReport} from './reports';

interface LockedPdfOptions {
  report: PeriodReport;
  products: Product[];
  settings: ShopSettings;
  lockPassword?: string;
}

export function downloadLockedPdfReport({
  report,
  products,
  settings,
  lockPassword = '',
}: LockedPdfOptions): void {
  const currency = settings.currency || '$';
  const shopName = settings.shopName || 'SmartShop';
  const trimmedUserPwd = lockPassword.trim();

  // Encrypt PDF so editing, copying, and modification are locked (`print` permission only).
  // If `lockPassword` is provided, opening the PDF also requires that password.
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    encryption: {
      ...(trimmedUserPwd ? {userPassword: trimmedUserPwd} : {}),
      ownerPassword: `SmartShop-EngiNancy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      userPermissions: ['print'],
    },
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const todayStr = new Date().toISOString().slice(0, 10);

  // Header Banner
  doc.setFillColor(5, 150, 105); // emerald-600
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(`${shopName} — ${report.period.toUpperCase()} REPORT`, 14, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Period: ${report.periodLabel}`, 14, 20);
  doc.text(`Generated: ${new Date().toLocaleString()} · Locked PDF`, 14, 25);
  doc.text('EngiNancy', pageWidth - 14, 25, {align: 'right'});

  // Section 1: Summary & Payment Methods
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('1. Financial Summary & Payment Methods', 14, 38);

  autoTable(doc, {
    startY: 41,
    theme: 'grid',
    headStyles: {fillColor: [15, 23, 42], textColor: 255, fontSize: 9},
    bodyStyles: {fontSize: 9, textColor: [30, 41, 59]},
    head: [['Metric', 'Value', 'Detail']],
    body: [
      [
        'Gross Sales Revenue',
        formatMoney(report.totalRevenue, currency),
        `${report.transactionCount} receipts · ${report.itemsSoldCount} units sold`,
      ],
      [
        'Cash Payments',
        formatMoney(report.paymentBreakdown.cash.total, currency),
        `${report.paymentBreakdown.cash.count} Cash sale(s)`,
      ],
      [
        'Chikwereti (Credit)',
        formatMoney(report.paymentBreakdown.chikwereti.total, currency),
        `${report.paymentBreakdown.chikwereti.count} Chikwereti sale(s)`,
      ],
      [
        'Estimated Gross Profit',
        formatMoney(report.estimatedProfit, currency),
        `Inventory cost: ${formatMoney(report.totalCost, currency)}`,
      ],
      [
        'Damaged & Expired Loss',
        `-${formatMoney(report.totalShrinkageLoss, currency)}`,
        `${report.damagedCount} damaged · ${report.expiredCount} expired`,
      ],
    ],
  });

  // Section 2: What Sold (Products + Receipts)
  const afterSummaryY = (doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY ?? 95;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('2. What Sold in This Period', 14, afterSummaryY + 10);

  autoTable(doc, {
    startY: afterSummaryY + 13,
    theme: 'striped',
    headStyles: {fillColor: [5, 150, 105], textColor: 255, fontSize: 8.5},
    bodyStyles: {fontSize: 8.5},
    head: [['Product Sold', 'SKU', 'Qty Sold', 'Sales Revenue', 'Est. Profit']],
    body:
      report.topProducts.length > 0
        ? report.topProducts.map((tp) => [
            tp.name,
            tp.sku,
            String(tp.quantity),
            formatMoney(tp.revenue, currency),
            formatMoney(tp.profit, currency),
          ])
        : [['No items sold in this period', '-', '0', formatMoney(0, currency), formatMoney(0, currency)]],
  });

  const afterSoldProductsY =
    (doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY ?? afterSummaryY + 35;

  if (report.filteredSales.length > 0) {
    autoTable(doc, {
      startY: afterSoldProductsY + 5,
      theme: 'grid',
      headStyles: {fillColor: [67, 56, 202], textColor: 255, fontSize: 8.5},
      bodyStyles: {fontSize: 8},
      head: [['Receipt #', 'Date & Time', 'Payment Method', 'Customer', 'Items', 'Total']],
      body: report.filteredSales.map((s) => [
        s.receiptNumber,
        new Date(s.createdAt).toLocaleString(),
        s.paymentMethod === 'cash' ? 'Cash' : 'Chikwereti',
        s.customerName || '-',
        String(s.items.reduce((acc, i) => acc + i.quantity, 0)),
        formatMoney(s.total, currency),
      ]),
    });
  }

  // Section 3: What's Left on Stock (All Stock + Beverages)
  const afterSalesY =
    (doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY ?? afterSoldProductsY + 15;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text("3. What's Left on Stock (All Stock & Beverages)", 14, afterSalesY + 10);

  const sortedProducts = [...products].sort((a, b) => {
    const aBev = a.category.toLowerCase().includes('beverage') ? 1 : 0;
    const bBev = b.category.toLowerCase().includes('beverage') ? 1 : 0;
    if (aBev !== bBev) return aBev - bBev;
    return a.name.localeCompare(b.name);
  });

  autoTable(doc, {
    startY: afterSalesY + 13,
    theme: 'striped',
    headStyles: {fillColor: [2, 132, 199], textColor: 255, fontSize: 8.5},
    bodyStyles: {fontSize: 8},
    head: [['Product', 'Section', 'Qty Left', 'Sell Price', 'Stock Value', 'Expiry Status']],
    body:
      sortedProducts.length > 0
        ? sortedProducts.map((p) => {
            const isBev = p.category.toLowerCase().includes('beverage');
            const status = !p.expiryDate
              ? 'No Expiry'
              : p.expiryDate < todayStr
                ? `EXPIRED (${p.expiryDate})`
                : p.expiryDate;
            return [
              `${p.name} (${p.sku})`,
              isBev ? 'Beverages' : `All Stock · ${p.category}`,
              String(p.stock),
              formatMoney(p.price, currency),
              formatMoney(p.price * p.stock, currency),
              status,
            ];
          })
        : [['No products in inventory', '-', '0', '-', '-', '-']],
  });

  // Section 4: Damaged & Expired Products
  const afterStockY =
    (doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY ?? afterSalesY + 45;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text("4. What's Damaged & Expired", 14, afterStockY + 10);

  autoTable(doc, {
    startY: afterStockY + 13,
    theme: 'grid',
    headStyles: {fillColor: [190, 18, 60], textColor: 255, fontSize: 8.5},
    bodyStyles: {fontSize: 8},
    head: [['Product', 'Type', 'Qty', 'Loss Value', 'Logged By', 'Note']],
    body:
      report.filteredDamaged.length > 0
        ? report.filteredDamaged.map((d) => [
            `${d.productName} (${d.sku})`,
            d.reason === 'expired' ? 'Expired' : 'Damaged',
            String(d.quantity),
            `-${formatMoney(d.lossValue, currency)}`,
            d.loggedByLabel,
            d.note || '-',
          ])
        : [['No damaged or expired products in this period', '-', '0', formatMoney(0, currency), '-', '-']],
  });

  // Page footer on all pages
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    const pageH = doc.internal.pageSize.getHeight();
    doc.text(
      `SmartShop Locked Report · Read-Only · Crafted by EngiNancy`,
      14,
      pageH - 8
    );
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - 14, pageH - 8, {align: 'right'});
  }

  const fileDate = new Date().toISOString().slice(0, 10);
  doc.save(`SmartShop-${report.period}-locked-report-${fileDate}.pdf`);
}
