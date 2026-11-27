import type {DamagedExpiredEntry, PaymentMethod, Product, Sale, ReportPeriod} from '../types';

export interface ChartBucket {
  label: string;
  revenue: number;
  count: number;
}

export interface TopProductRow {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  revenue: number;
  profit: number;
}

export interface PeriodReport {
  period: ReportPeriod;
  periodLabel: string;
  startDate: Date;
  endDate: Date;
  totalRevenue: number;
  totalCost: number;
  estimatedProfit: number;
  transactionCount: number;
  itemsSoldCount: number;
  averageTicket: number;
  damagedCount: number;
  damagedLoss: number;
  expiredCount: number;
  expiredLoss: number;
  totalShrinkageLoss: number;
  paymentBreakdown: Record<PaymentMethod, {count: number; total: number}>;
  buckets: ChartBucket[];
  topProducts: TopProductRow[];
  filteredSales: Sale[];
  filteredDamaged: DamagedExpiredEntry[];
}

export function formatMoney(amount: number, currency = '$'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${currency}${safe.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPaymentLabel(method: string, customerName?: string): string {
  if (method === 'cash') return 'Cash';
  const base = 'Chikwereti (Credit)';
  return customerName ? `${base} · ${customerName}` : base;
}

export function getPeriodBounds(period: ReportPeriod, offset: number): {
  start: Date;
  end: Date;
  label: string;
} {
  const now = new Date();
  if (period === 'daily') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 0, 0, 0, 0);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 23, 59, 59, 999);
    const label =
      offset === 0
        ? `Today · ${start.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'})}`
        : offset === -1
          ? `Yesterday · ${start.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'})}`
          : start.toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'});
    return {start, end, label};
  }

  if (period === 'weekly') {
    const dayOfWeek = (now.getDay() + 6) % 7;
    const start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - dayOfWeek + offset * 7,
      0,
      0,
      0,
      0
    );
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59, 999);
    const label = `${start.toLocaleDateString(undefined, {month: 'short', day: 'numeric'})} – ${end.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'})}`;
    return {start, end, label};
  }

  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1, 0, 0, 0, 0);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999);
  const label = start.toLocaleDateString(undefined, {month: 'long', year: 'numeric'});
  return {start, end, label};
}

export function buildPeriodReport(
  period: ReportPeriod,
  offset: number,
  sales: Sale[],
  damagedExpired: DamagedExpiredEntry[]
): PeriodReport {
  const {start, end, label} = getPeriodBounds(period, offset);
  const startMs = start.getTime();
  const endMs = end.getTime();

  const filteredSales = sales.filter((s) => {
    const t = Date.parse(s.createdAt);
    return t >= startMs && t <= endMs;
  });

  const filteredDamaged = damagedExpired.filter((d) => {
    const t = Date.parse(d.createdAt);
    return t >= startMs && t <= endMs;
  });

  let totalRevenue = 0;
  let totalCost = 0;
  let itemsSoldCount = 0;

  const paymentBreakdown: Record<PaymentMethod, {count: number; total: number}> = {
    cash: {count: 0, total: 0},
    chikwereti: {count: 0, total: 0},
  };

  const productMap = new Map<string, TopProductRow>();

  for (const sale of filteredSales) {
    totalRevenue += sale.total;
    const method: PaymentMethod = sale.paymentMethod === 'cash' ? 'cash' : 'chikwereti';
    paymentBreakdown[method].count += 1;
    paymentBreakdown[method].total += sale.total;

    for (const item of sale.items) {
      itemsSoldCount += item.quantity;
      const itemCost = (item.costPrice || 0) * item.quantity;
      totalCost += itemCost;
      const existing = productMap.get(item.productId) || {
        productId: item.productId,
        name: item.name,
        sku: item.sku,
        quantity: 0,
        revenue: 0,
        profit: 0,
      };
      existing.quantity += item.quantity;
      existing.revenue += item.lineTotal;
      existing.profit += item.lineTotal - itemCost;
      productMap.set(item.productId, existing);
    }
  }

  let damagedCount = 0;
  let damagedLoss = 0;
  let expiredCount = 0;
  let expiredLoss = 0;

  for (const d of filteredDamaged) {
    if (d.reason === 'damaged') {
      damagedCount += d.quantity;
      damagedLoss += d.lossValue;
    } else {
      expiredCount += d.quantity;
      expiredLoss += d.lossValue;
    }
  }

  const buckets: ChartBucket[] = [];
  if (period === 'daily') {
    const blocks = [
      {label: '6–9am', minH: 0, maxH: 9},
      {label: '9–12pm', minH: 10, maxH: 12},
      {label: '12–3pm', minH: 13, maxH: 15},
      {label: '3–6pm', minH: 16, maxH: 18},
      {label: '6–9pm', minH: 19, maxH: 21},
      {label: '9pm+', minH: 22, maxH: 23},
    ];
    for (const b of blocks) {
      let revenue = 0;
      let count = 0;
      for (const s of filteredSales) {
        const h = new Date(s.createdAt).getHours();
        if (h >= b.minH && h <= b.maxH) {
          revenue += s.total;
          count += 1;
        }
      }
      buckets.push({label: b.label, revenue, count});
    }
  } else if (period === 'weekly') {
    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    for (let i = 0; i < 7; i++) {
      const dayStart = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 0, 0, 0, 0).getTime();
      const dayEnd = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 23, 59, 59, 999).getTime();
      let revenue = 0;
      let count = 0;
      for (const s of filteredSales) {
        const t = Date.parse(s.createdAt);
        if (t >= dayStart && t <= dayEnd) {
          revenue += s.total;
          count += 1;
        }
      }
      buckets.push({label: dayNames[i], revenue, count});
    }
  } else {
    const daysInMonth = end.getDate();
    const ranges = [
      {label: 'Wk 1', from: 1, to: 7},
      {label: 'Wk 2', from: 8, to: 14},
      {label: 'Wk 3', from: 15, to: 21},
      {label: 'Wk 4', from: 22, to: daysInMonth},
    ];
    for (const r of ranges) {
      let revenue = 0;
      let count = 0;
      for (const s of filteredSales) {
        const d = new Date(s.createdAt).getDate();
        if (d >= r.from && d <= r.to) {
          revenue += s.total;
          count += 1;
        }
      }
      buckets.push({label: r.label, revenue, count});
    }
  }

  const topProducts = Array.from(productMap.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 12);

  const transactionCount = filteredSales.length;
  const averageTicket = transactionCount > 0 ? totalRevenue / transactionCount : 0;

  return {
    period,
    periodLabel: label,
    startDate: start,
    endDate: end,
    totalRevenue,
    totalCost,
    estimatedProfit: totalRevenue - totalCost,
    transactionCount,
    itemsSoldCount,
    averageTicket,
    damagedCount,
    damagedLoss,
    expiredCount,
    expiredLoss,
    totalShrinkageLoss: damagedLoss + expiredLoss,
    paymentBreakdown,
    buckets,
    topProducts,
    filteredSales,
    filteredDamaged,
  };
}

export function exportReportCsv(
  report: PeriodReport,
  products: Product[],
  shopName: string,
  currency: string
): void {
  const escape = (val: string | number) => {
    const str = String(val);
    return str.includes(',') || str.includes('"') || str.includes('\n')
      ? `"${str.replace(/"/g, '""')}"`
      : str;
  };

  const lines: string[] = [
    `${escape(shopName)} - ${report.period.toUpperCase()} REPORT`,
    `Period,${escape(report.periodLabel)}`,
    `Generated By,SmartShop (EngiNancy)`,
    '',
    'SUMMARY METRIC,VALUE',
    `Gross Sales,${escape(formatMoney(report.totalRevenue, currency))}`,
    `Cash Sales,${escape(formatMoney(report.paymentBreakdown.cash.total, currency))}`,
    `Chikwereti (Credit) Sales,${escape(formatMoney(report.paymentBreakdown.chikwereti.total, currency))}`,
    `Estimated Gross Profit,${escape(formatMoney(report.estimatedProfit, currency))}`,
    `Transactions,${report.transactionCount}`,
    `Items Sold,${report.itemsSoldCount}`,
    `Damaged Loss,${escape(formatMoney(report.damagedLoss, currency))} (${report.damagedCount} units)`,
    `Expired Loss,${escape(formatMoney(report.expiredLoss, currency))} (${report.expiredCount} units)`,
    '',
    'WHAT SOLD (RECEIPTS),DATE,PAYMENT METHOD,CUSTOMER,ITEMS,TOTAL',
    ...report.filteredSales.map((s) =>
      [
        escape(s.receiptNumber),
        escape(new Date(s.createdAt).toLocaleString()),
        escape(s.paymentMethod === 'cash' ? 'Cash' : 'Chikwereti'),
        escape(s.customerName || '-'),
        s.items.reduce((acc, i) => acc + i.quantity, 0),
        s.total.toFixed(2),
      ].join(',')
    ),
    '',
    'WHAT IS LEFT ON STOCK,SKU,SECTION,UNITS LEFT,SELL PRICE,EXPIRY DATE',
    ...products.map((p) =>
      [
        escape(p.name),
        escape(p.sku),
        escape(p.category.toLowerCase().includes('beverage') ? 'Beverages' : `All Stock (${p.category})`),
        p.stock,
        p.price.toFixed(2),
        escape(p.expiryDate || 'None'),
      ].join(',')
    ),
    '',
    'DAMAGED & EXPIRED LOG,REASON,QTY,LOSS VALUE,NOTE',
    ...report.filteredDamaged.map((d) =>
      [
        escape(d.productName),
        escape(d.reason),
        d.quantity,
        d.lossValue.toFixed(2),
        escape(d.note),
      ].join(',')
    ),
  ];

  const blob = new Blob([lines.join('\n')], {type: 'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smartshop-${report.period}-report-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
