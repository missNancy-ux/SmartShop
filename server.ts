import 'dotenv/config';
import express, {type NextFunction, type Request, type Response} from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

type Role = 'owner' | 'cashier';
type PaymentMethod = 'cash' | 'chikwereti';
type LossReason = 'damaged' | 'expired';

interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  price: number;
  costPrice: number;
  stock: number;
  lowStockThreshold: number;
  expiryDate: string | null;
  updatedAt: string;
}

interface SaleItem {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  costPrice: number;
  lineTotal: number;
}

interface Sale {
  id: string;
  receiptNumber: string;
  createdAt: string;
  cashierRole: Role;
  cashierLabel: string;
  items: SaleItem[];
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  total: number;
  amountPaid: number;
  changeDue: number;
  paymentMethod: PaymentMethod;
  customerName?: string;
  synced: boolean;
}

interface DamagedExpiredEntry {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  reason: LossReason;
  unitCost: number;
  lossValue: number;
  expiryDate: string | null;
  note: string;
  loggedByRole: Role;
  loggedByLabel: string;
  createdAt: string;
  deductedFromStock: boolean;
  synced: boolean;
}

interface ActivityLogEntry {
  id: string;
  type:
    | 'sale'
    | 'stock_added'
    | 'stock_restocked'
    | 'stock_updated'
    | 'damaged_expired'
    | 'pin_changed'
    | 'settings_updated';
  actorRole: Role;
  actorLabel: string;
  summary: string;
  detail: string;
  amount?: number;
  refId?: string;
  createdAt: string;
}

interface ShopSettings {
  shopName: string;
  currency: string;
  taxRatePercent: number;
  receiptFooter: string;
  updatedAt: string;
}

interface StoredPinCredential {
  role: Role;
  scryptSalt: string;
  scryptHash: string;
  offlineSalt: string;
  offlineHash: string;
  updatedAt: string;
}

interface StoreData {
  pins: {
    owner: StoredPinCredential;
    cashier: StoredPinCredential;
  };
  settings: ShopSettings;
  products: Product[];
  sales: Sale[];
  damagedExpired: DamagedExpiredEntry[];
  activityLog: ActivityLogEntry[];
  receiptCounter: number;
}

interface AuthSession {
  role: Role;
  exp: number;
}

interface AuthenticatedRequest extends Request {
  auth?: AuthSession;
}

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_FILE = path.join(DATA_DIR, 'smartshop-store.json');
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

function createPinCredential(role: Role, pin: string): StoredPinCredential {
  const scryptSalt = crypto.randomBytes(16).toString('hex');
  const scryptHash = crypto.scryptSync(pin, scryptSalt, 64).toString('hex');
  const offlineSalt = crypto.randomBytes(16).toString('hex');
  const offlineHash = crypto.createHash('sha256').update(`${offlineSalt}:${pin}`).digest('hex');
  return {
    role,
    scryptSalt,
    scryptHash,
    offlineSalt,
    offlineHash,
    updatedAt: new Date().toISOString(),
  };
}

function verifyPinCredential(pin: string, cred: StoredPinCredential): boolean {
  const derived = crypto.scryptSync(pin, cred.scryptSalt, 64);
  const stored = Buffer.from(cred.scryptHash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function signToken(role: Role): {token: string; expiresAt: number} {
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({role, exp: expiresAt})).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return {token: `${payload}.${sig}`, expiresAt};
}

function verifyToken(token: string): AuthSession | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AuthSession;
    if ((parsed.role !== 'owner' && parsed.role !== 'cashier') || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function daysFromNowIso(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

function hoursAgoIso(hours: number): string {
  return new Date(Date.now() - hours * 3600 * 1000).toISOString();
}

function daysAgoIso(days: number, hour = 14): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, 22, 0, 0);
  return d.toISOString();
}

function buildInitialStore(): StoreData {
  const nowIso = new Date().toISOString();
  const products: Product[] = [
    {
      id: 'prod-rice-5kg',
      sku: 'GR-101',
      name: 'Jasmine Rice 5kg',
      category: 'Grains & Staples',
      price: 12.5,
      costPrice: 9.2,
      stock: 28,
      lowStockThreshold: 8,
      expiryDate: daysFromNowIso(240),
      updatedAt: nowIso,
    },
    {
      id: 'prod-oil-2l',
      sku: 'GR-102',
      name: 'Sunflower Oil 2L',
      category: 'Grains & Staples',
      price: 6.8,
      costPrice: 4.9,
      stock: 19,
      lowStockThreshold: 6,
      expiryDate: daysFromNowIso(180),
      updatedAt: nowIso,
    },
    {
      id: 'prod-milk-1l',
      sku: 'DY-201',
      name: 'Fresh Whole Milk 1L',
      category: 'Dairy & Bakery',
      price: 2.2,
      costPrice: 1.5,
      stock: 14,
      lowStockThreshold: 8,
      expiryDate: daysFromNowIso(4),
      updatedAt: nowIso,
    },
    {
      id: 'prod-bread-ww',
      sku: 'DY-202',
      name: 'Whole Wheat Bread',
      category: 'Dairy & Bakery',
      price: 1.9,
      costPrice: 1.15,
      stock: 5,
      lowStockThreshold: 6,
      expiryDate: daysFromNowIso(2),
      updatedAt: nowIso,
    },
    {
      id: 'prod-sugar-2kg',
      sku: 'GR-105',
      name: 'Pure Cane Sugar 2kg',
      category: 'Grains & Staples',
      price: 3.4,
      costPrice: 2.35,
      stock: 34,
      lowStockThreshold: 10,
      expiryDate: daysFromNowIso(365),
      updatedAt: nowIso,
    },
    {
      id: 'prod-water-500',
      sku: 'BV-301',
      name: 'Spring Water 500ml',
      category: 'Beverages',
      price: 0.75,
      costPrice: 0.35,
      stock: 72,
      lowStockThreshold: 24,
      expiryDate: daysFromNowIso(300),
      updatedAt: nowIso,
    },
    {
      id: 'prod-coffee-250',
      sku: 'BV-304',
      name: 'Roasted Coffee 250g',
      category: 'Beverages',
      price: 5.5,
      costPrice: 3.6,
      stock: 16,
      lowStockThreshold: 5,
      expiryDate: daysFromNowIso(160),
      updatedAt: nowIso,
    },
    {
      id: 'prod-juice-1l',
      sku: 'BV-308',
      name: 'Orange Juice 1L',
      category: 'Beverages',
      price: 3.1,
      costPrice: 2.0,
      stock: 11,
      lowStockThreshold: 6,
      expiryDate: daysFromNowIso(12),
      updatedAt: nowIso,
    },
    {
      id: 'prod-soap-pack',
      sku: 'HM-401',
      name: 'Bath Soap 3-Pack',
      category: 'Household',
      price: 3.8,
      costPrice: 2.4,
      stock: 22,
      lowStockThreshold: 8,
      expiryDate: null,
      updatedAt: nowIso,
    },
    {
      id: 'prod-detergent-1kg',
      sku: 'HM-402',
      name: 'Laundry Powder 1kg',
      category: 'Household',
      price: 4.5,
      costPrice: 2.9,
      stock: 15,
      lowStockThreshold: 6,
      expiryDate: null,
      updatedAt: nowIso,
    },
  ];

  const sampleSales: Sale[] = [
    {
      id: 'sale-seed-1',
      receiptNumber: 'SS-1001',
      createdAt: daysAgoIso(18, 11),
      cashierRole: 'cashier',
      cashierLabel: 'Cashier',
      items: [
        {productId: 'prod-rice-5kg', name: 'Jasmine Rice 5kg', sku: 'GR-101', quantity: 2, unitPrice: 12.5, costPrice: 9.2, lineTotal: 25.0},
        {productId: 'prod-oil-2l', name: 'Sunflower Oil 2L', sku: 'GR-102', quantity: 1, unitPrice: 6.8, costPrice: 4.9, lineTotal: 6.8},
      ],
      subtotal: 31.8,
      taxAmount: 0,
      discountAmount: 0,
      total: 31.8,
      amountPaid: 35.0,
      changeDue: 3.2,
      paymentMethod: 'cash',
      synced: true,
    },
    {
      id: 'sale-seed-2',
      receiptNumber: 'SS-1002',
      createdAt: daysAgoIso(5, 15),
      cashierRole: 'cashier',
      cashierLabel: 'Cashier',
      items: [
        {productId: 'prod-coffee-250', name: 'Roasted Coffee 250g', sku: 'BV-304', quantity: 2, unitPrice: 5.5, costPrice: 3.6, lineTotal: 11.0},
        {productId: 'prod-milk-1l', name: 'Fresh Whole Milk 1L', sku: 'DY-201', quantity: 3, unitPrice: 2.2, costPrice: 1.5, lineTotal: 6.6},
      ],
      subtotal: 17.6,
      taxAmount: 0,
      discountAmount: 0,
      total: 17.6,
      amountPaid: 0,
      changeDue: 0,
      paymentMethod: 'chikwereti',
      customerName: 'Tinashe M.',
      synced: true,
    },
    {
      id: 'sale-seed-3',
      receiptNumber: 'SS-1003',
      createdAt: daysAgoIso(2, 16),
      cashierRole: 'cashier',
      cashierLabel: 'Cashier',
      items: [
        {productId: 'prod-detergent-1kg', name: 'Laundry Powder 1kg', sku: 'HM-402', quantity: 2, unitPrice: 4.5, costPrice: 2.9, lineTotal: 9.0},
        {productId: 'prod-sugar-2kg', name: 'Pure Cane Sugar 2kg', sku: 'GR-105', quantity: 2, unitPrice: 3.4, costPrice: 2.35, lineTotal: 6.8},
        {productId: 'prod-water-500', name: 'Spring Water 500ml', sku: 'BV-301', quantity: 6, unitPrice: 0.75, costPrice: 0.35, lineTotal: 4.5},
      ],
      subtotal: 20.3,
      taxAmount: 0,
      discountAmount: 0,
      total: 20.3,
      amountPaid: 25.0,
      changeDue: 4.7,
      paymentMethod: 'cash',
      synced: true,
    },
    {
      id: 'sale-seed-4',
      receiptNumber: 'SS-1004',
      createdAt: hoursAgoIso(2),
      cashierRole: 'cashier',
      cashierLabel: 'Cashier',
      items: [
        {productId: 'prod-rice-5kg', name: 'Jasmine Rice 5kg', sku: 'GR-101', quantity: 1, unitPrice: 12.5, costPrice: 9.2, lineTotal: 12.5},
        {productId: 'prod-bread-ww', name: 'Whole Wheat Bread', sku: 'DY-202', quantity: 2, unitPrice: 1.9, costPrice: 1.15, lineTotal: 3.8},
        {productId: 'prod-juice-1l', name: 'Orange Juice 1L', sku: 'BV-308', quantity: 1, unitPrice: 3.1, costPrice: 2.0, lineTotal: 3.1},
      ],
      subtotal: 19.4,
      taxAmount: 0,
      discountAmount: 0,
      total: 19.4,
      amountPaid: 20.0,
      changeDue: 0.6,
      paymentMethod: 'cash',
      synced: true,
    },
  ];

  const sampleDamaged: DamagedExpiredEntry[] = [
    {
      id: 'dmg-seed-1',
      productId: 'prod-milk-1l',
      productName: 'Fresh Whole Milk 1L',
      sku: 'DY-201',
      quantity: 2,
      reason: 'expired',
      unitCost: 1.5,
      lossValue: 3.0,
      expiryDate: daysFromNowIso(-1),
      note: 'Morning shelf check — past sell-by date',
      loggedByRole: 'cashier',
      loggedByLabel: 'Cashier',
      createdAt: hoursAgoIso(3),
      deductedFromStock: true,
      synced: true,
    },
  ];

  const activityLog: ActivityLogEntry[] = [
    {
      id: 'act-seed-4',
      type: 'sale',
      actorRole: 'cashier',
      actorLabel: 'Cashier',
      summary: 'Sale SS-1004 completed',
      detail: '3 line items · Cash payment',
      amount: 19.4,
      refId: 'sale-seed-4',
      createdAt: hoursAgoIso(2),
    },
    {
      id: 'act-seed-dmg',
      type: 'damaged_expired',
      actorRole: 'cashier',
      actorLabel: 'Cashier',
      summary: 'Expired write-off: Fresh Whole Milk 1L (x2)',
      detail: 'Morning shelf check — past sell-by date',
      amount: 3.0,
      refId: 'dmg-seed-1',
      createdAt: hoursAgoIso(3),
    },
    {
      id: 'act-seed-3',
      type: 'sale',
      actorRole: 'cashier',
      actorLabel: 'Cashier',
      summary: 'Sale SS-1003 completed',
      detail: '3 line items · Cash payment',
      amount: 20.3,
      refId: 'sale-seed-3',
      createdAt: daysAgoIso(2, 16),
    },
  ];

  return {
    pins: {
      owner: createPinCredential('owner', '2004'),
      cashier: createPinCredential('cashier', '2002'),
    },
    settings: {
      shopName: 'SmartShop',
      currency: '$',
      taxRatePercent: 0,
      receiptFooter: 'Thank you for shopping with us!',
      updatedAt: nowIso,
    },
    products,
    sales: sampleSales,
    damagedExpired: sampleDamaged,
    activityLog,
    receiptCounter: 1004,
  };
}

function ensureStore(): StoreData {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, {recursive: true});
  }
  if (!fs.existsSync(STORE_FILE)) {
    const initial = buildInitialStore();
    fs.writeFileSync(STORE_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  const raw = fs.readFileSync(STORE_FILE, 'utf8');
  const parsed = JSON.parse(raw) as StoreData;
  let dirty = false;
  if (parsed.settings && parsed.settings.shopName === 'SmartShop Minimart') {
    parsed.settings.shopName = 'SmartShop';
    dirty = true;
  }
  for (const s of parsed.sales || []) {
    if ((s.paymentMethod as string) === 'mobile' || (s.paymentMethod as string) === 'card') {
      s.paymentMethod = 'chikwereti';
      dirty = true;
    }
  }
  if (dirty) saveStore(parsed);
  return parsed;
}

function saveStore(store: StoreData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, {recursive: true});
  }
  const tmpFile = `${STORE_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpFile, STORE_FILE);
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({error: 'Authentication required'});
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const session = verifyToken(token);
  if (!session) {
    res.status(401).json({error: 'Session expired or invalid'});
    return;
  }
  req.auth = session;
  next();
}

function requireOwner(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.role !== 'owner') {
    res.status(403).json({error: 'Owner authorization required for this action'});
    return;
  }
  next();
}

function getPinVerifiers(store: StoreData) {
  return [
    {
      role: 'owner' as const,
      salt: store.pins.owner.offlineSalt,
      hash: store.pins.owner.offlineHash,
    },
    {
      role: 'cashier' as const,
      salt: store.pins.cashier.offlineSalt,
      hash: store.pins.cashier.offlineHash,
    },
  ];
}

function buildBootstrapPayload(store: StoreData, role: Role) {
  return {
    role,
    products: store.products,
    sales: [...store.sales].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    damagedExpired: [...store.damagedExpired].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    activityLog: [...store.activityLog].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200),
    settings: store.settings,
    pinVerifiers: getPinVerifiers(store),
    serverTime: new Date().toISOString(),
  };
}

async function startServer() {
  ensureStore();
  const app = express();
  app.use(express.json({limit: '1mb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true, time: new Date().toISOString()});
  });

  app.post('/api/auth/pin', (req, res) => {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!/^\d{4,6}$/.test(pin)) {
      res.status(400).json({error: 'Enter a valid 4 to 6 digit PIN'});
      return;
    }

    const store = ensureStore();
    let matchedRole: Role | null = null;
    if (verifyPinCredential(pin, store.pins.owner)) {
      matchedRole = 'owner';
    } else if (verifyPinCredential(pin, store.pins.cashier)) {
      matchedRole = 'cashier';
    }

    if (!matchedRole) {
      res.status(401).json({error: 'Incorrect PIN. Please try again.'});
      return;
    }

    const {token, expiresAt} = signToken(matchedRole);
    res.json({
      token,
      expiresAt,
      bootstrap: buildBootstrapPayload(store, matchedRole),
    });
  });

  app.get('/api/bootstrap', requireAuth, (req: AuthenticatedRequest, res) => {
    const store = ensureStore();
    res.json(buildBootstrapPayload(store, req.auth!.role));
  });

  // Sync offline or live sales (Cashier or Owner)
  app.post('/api/sales/sync', requireAuth, (req: AuthenticatedRequest, res) => {
    const incomingSales = Array.isArray(req.body?.sales) ? (req.body.sales as Sale[]) : [];
    if (incomingSales.length === 0) {
      const store = ensureStore();
      res.json({syncedIds: [], bootstrap: buildBootstrapPayload(store, req.auth!.role)});
      return;
    }

    const store = ensureStore();
    const existingIds = new Set(store.sales.map((s) => s.id));
    const syncedIds: string[] = [];

    for (const rawSale of incomingSales) {
      if (!rawSale || typeof rawSale.id !== 'string' || !Array.isArray(rawSale.items) || rawSale.items.length === 0) {
        continue;
      }
      if (existingIds.has(rawSale.id)) {
        syncedIds.push(rawSale.id);
        continue;
      }

      const cleanItems: SaleItem[] = [];
      let computedSubtotal = 0;

      for (const item of rawSale.items) {
        const qty = Number(item.quantity);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const product = store.products.find((p) => p.id === item.productId);
        const unitPrice = product ? product.price : Number(item.unitPrice) || 0;
        const costPrice = product ? product.costPrice : Number(item.costPrice) || 0;
        const lineTotal = roundMoney(unitPrice * qty);
        computedSubtotal = roundMoney(computedSubtotal + lineTotal);

        if (product) {
          product.stock = Math.max(0, product.stock - qty);
          product.updatedAt = new Date().toISOString();
        }

        cleanItems.push({
          productId: String(item.productId),
          name: product ? product.name : String(item.name || 'Item'),
          sku: product ? product.sku : String(item.sku || ''),
          quantity: qty,
          unitPrice,
          costPrice,
          lineTotal,
        });
      }

      if (cleanItems.length === 0) continue;

      const discountAmount = Math.max(0, roundMoney(Number(rawSale.discountAmount) || 0));
      const taxAmount = Math.max(0, roundMoney(Number(rawSale.taxAmount) || 0));
      const total = Math.max(0, roundMoney(computedSubtotal - discountAmount + taxAmount));
      const paymentMethod: PaymentMethod =
        rawSale.paymentMethod === 'chikwereti' ? 'chikwereti' : 'cash';
      const customerName =
        typeof rawSale.customerName === 'string' && rawSale.customerName.trim()
          ? rawSale.customerName.trim().slice(0, 80)
          : undefined;
      const rawPaid = Number(rawSale.amountPaid);
      const amountPaid =
        paymentMethod === 'chikwereti'
          ? Math.min(total, Math.max(0, roundMoney(Number.isFinite(rawPaid) ? rawPaid : 0)))
          : Math.max(total, roundMoney(Number.isFinite(rawPaid) ? rawPaid : total));
      const changeDue =
        paymentMethod === 'chikwereti' ? 0 : roundMoney(Math.max(0, amountPaid - total));

      store.receiptCounter += 1;
      const receiptNumber =
        typeof rawSale.receiptNumber === 'string' && rawSale.receiptNumber.trim()
          ? rawSale.receiptNumber.trim().slice(0, 32)
          : `SS-${store.receiptCounter}`;

      const actorRole: Role = req.auth!.role;
      const actorLabel = actorRole === 'owner' ? 'Owner' : 'Cashier';
      const createdAt =
        typeof rawSale.createdAt === 'string' && !Number.isNaN(Date.parse(rawSale.createdAt))
          ? rawSale.createdAt
          : new Date().toISOString();

      const savedSale: Sale = {
        id: rawSale.id.slice(0, 80),
        receiptNumber,
        createdAt,
        cashierRole: actorRole,
        cashierLabel: actorLabel,
        items: cleanItems,
        subtotal: computedSubtotal,
        taxAmount,
        discountAmount,
        total,
        amountPaid,
        changeDue,
        paymentMethod,
        ...(customerName ? {customerName} : {}),
        synced: true,
      };

      store.sales.unshift(savedSale);
      existingIds.add(savedSale.id);
      syncedIds.push(savedSale.id);

      const totalQty = cleanItems.reduce((acc, i) => acc + i.quantity, 0);
      const paymentDesc =
        paymentMethod === 'chikwereti'
          ? `Chikwereti${customerName ? ` (${customerName})` : ''}`
          : 'Cash';
      store.activityLog.unshift({
        id: `act-${crypto.randomUUID()}`,
        type: 'sale',
        actorRole,
        actorLabel,
        summary: `Sale ${receiptNumber} completed`,
        detail: `${totalQty} item${totalQty === 1 ? '' : 's'} · ${paymentDesc}`,
        amount: total,
        refId: savedSale.id,
        createdAt,
      });
    }

    saveStore(store);
    res.json({syncedIds, bootstrap: buildBootstrapPayload(store, req.auth!.role)});
  });

  // Sync or log damaged/expired entries (Cashier can report shelf damage/expiry; Owner can audit/log)
  app.post('/api/damaged-expired', requireAuth, (req: AuthenticatedRequest, res) => {
    const incoming = Array.isArray(req.body?.entries)
      ? (req.body.entries as DamagedExpiredEntry[])
      : req.body?.entry
        ? [req.body.entry as DamagedExpiredEntry]
        : [];

    const store = ensureStore();
    const existingIds = new Set(store.damagedExpired.map((d) => d.id));
    const syncedIds: string[] = [];

    for (const raw of incoming) {
      if (!raw || typeof raw.id !== 'string' || typeof raw.productId !== 'string') continue;
      if (existingIds.has(raw.id)) {
        syncedIds.push(raw.id);
        continue;
      }

      const qty = Math.floor(Number(raw.quantity));
      if (!Number.isFinite(qty) || qty <= 0) continue;

      const reason: LossReason = raw.reason === 'expired' ? 'expired' : 'damaged';
      const product = store.products.find((p) => p.id === raw.productId);
      const unitCost = product ? product.costPrice : Math.max(0, Number(raw.unitCost) || 0);
      const lossValue = roundMoney(unitCost * qty);
      const deduct = raw.deductedFromStock !== false;

      if (product && deduct) {
        product.stock = Math.max(0, product.stock - qty);
        product.updatedAt = new Date().toISOString();
      }

      const actorRole = req.auth!.role;
      const actorLabel = actorRole === 'owner' ? 'Owner' : 'Cashier';
      const createdAt =
        typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt))
          ? raw.createdAt
          : new Date().toISOString();

      const entry: DamagedExpiredEntry = {
        id: raw.id.slice(0, 80),
        productId: raw.productId,
        productName: product ? product.name : String(raw.productName || 'Unknown Product').slice(0, 120),
        sku: product ? product.sku : String(raw.sku || '').slice(0, 32),
        quantity: qty,
        reason,
        unitCost,
        lossValue,
        expiryDate: product?.expiryDate ?? (typeof raw.expiryDate === 'string' ? raw.expiryDate : null),
        note: typeof raw.note === 'string' ? raw.note.trim().slice(0, 240) : '',
        loggedByRole: actorRole,
        loggedByLabel: actorLabel,
        createdAt,
        deductedFromStock: deduct,
        synced: true,
      };

      store.damagedExpired.unshift(entry);
      existingIds.add(entry.id);
      syncedIds.push(entry.id);

      store.activityLog.unshift({
        id: `act-${crypto.randomUUID()}`,
        type: 'damaged_expired',
        actorRole,
        actorLabel,
        summary: `${reason === 'expired' ? 'Expired' : 'Damaged'} write-off: ${entry.productName} (x${qty})`,
        detail: entry.note || (deduct ? 'Deducted from sellable stock' : 'Recorded without stock deduction'),
        amount: lossValue,
        refId: entry.id,
        createdAt,
      });
    }

    saveStore(store);
    res.json({syncedIds, bootstrap: buildBootstrapPayload(store, req.auth!.role)});
  });

  // OWNER-ONLY: Add new product (Cashier strictly forbidden)
  app.post('/api/products', requireAuth, requireOwner, (req: AuthenticatedRequest, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
    const sku = typeof req.body?.sku === 'string' ? req.body.sku.trim().slice(0, 32) : '';
    const category = typeof req.body?.category === 'string' ? req.body.category.trim().slice(0, 60) : 'General';
    const price = Number(req.body?.price);
    const costPrice = Number(req.body?.costPrice);
    const stock = Math.floor(Number(req.body?.stock));
    const lowStockThreshold = Math.max(0, Math.floor(Number(req.body?.lowStockThreshold ?? 5)));
    const expiryDate =
      typeof req.body?.expiryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.expiryDate)
        ? req.body.expiryDate
        : null;

    if (!name || !Number.isFinite(price) || price < 0 || !Number.isFinite(costPrice) || costPrice < 0 || !Number.isFinite(stock) || stock < 0) {
      res.status(400).json({error: 'Provide valid product name, price, cost price, and stock quantity.'});
      return;
    }

    const store = ensureStore();
    const nowIso = new Date().toISOString();
    const product: Product = {
      id: `prod-${crypto.randomUUID().slice(0, 8)}`,
      sku: sku || `SKU-${Math.floor(100 + Math.random() * 900)}`,
      name,
      category: category || 'General',
      price: roundMoney(price),
      costPrice: roundMoney(costPrice),
      stock,
      lowStockThreshold,
      expiryDate,
      updatedAt: nowIso,
    };

    store.products.unshift(product);
    store.activityLog.unshift({
      id: `act-${crypto.randomUUID()}`,
      type: 'stock_added',
      actorRole: 'owner',
      actorLabel: 'Owner',
      summary: `Added stock item: ${product.name}`,
      detail: `Initial stock: ${product.stock} units · Unit price ${store.settings.currency}${product.price.toFixed(2)}`,
      refId: product.id,
      createdAt: nowIso,
    });

    saveStore(store);
    res.status(201).json({product, bootstrap: buildBootstrapPayload(store, 'owner')});
  });

  // OWNER-ONLY: Update or restock product
  app.put('/api/products/:id', requireAuth, requireOwner, (req: AuthenticatedRequest, res) => {
    const store = ensureStore();
    const product = store.products.find((p) => p.id === req.params.id);
    if (!product) {
      res.status(404).json({error: 'Product not found'});
      return;
    }

    const nowIso = new Date().toISOString();
    const restockDelta = Number(req.body?.restockDelta);

    if (Number.isFinite(restockDelta) && restockDelta !== 0) {
      const added = Math.floor(restockDelta);
      product.stock = Math.max(0, product.stock + added);
      product.updatedAt = nowIso;
      store.activityLog.unshift({
        id: `act-${crypto.randomUUID()}`,
        type: 'stock_restocked',
        actorRole: 'owner',
        actorLabel: 'Owner',
        summary: `Restocked ${product.name} (${added > 0 ? `+${added}` : added})`,
        detail: `Updated stock level: ${product.stock} units`,
        refId: product.id,
        createdAt: nowIso,
      });
      saveStore(store);
      res.json({product, bootstrap: buildBootstrapPayload(store, 'owner')});
      return;
    }

    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      product.name = req.body.name.trim().slice(0, 120);
    }
    if (typeof req.body?.sku === 'string' && req.body.sku.trim()) {
      product.sku = req.body.sku.trim().slice(0, 32);
    }
    if (typeof req.body?.category === 'string' && req.body.category.trim()) {
      product.category = req.body.category.trim().slice(0, 60);
    }
    if (req.body?.price !== undefined && Number.isFinite(Number(req.body.price)) && Number(req.body.price) >= 0) {
      product.price = roundMoney(Number(req.body.price));
    }
    if (req.body?.costPrice !== undefined && Number.isFinite(Number(req.body.costPrice)) && Number(req.body.costPrice) >= 0) {
      product.costPrice = roundMoney(Number(req.body.costPrice));
    }
    if (req.body?.stock !== undefined && Number.isFinite(Number(req.body.stock)) && Number(req.body.stock) >= 0) {
      product.stock = Math.floor(Number(req.body.stock));
    }
    if (req.body?.lowStockThreshold !== undefined && Number.isFinite(Number(req.body.lowStockThreshold))) {
      product.lowStockThreshold = Math.max(0, Math.floor(Number(req.body.lowStockThreshold)));
    }
    if (req.body?.expiryDate === null || req.body?.expiryDate === '') {
      product.expiryDate = null;
    } else if (typeof req.body?.expiryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.expiryDate)) {
      product.expiryDate = req.body.expiryDate;
    }

    product.updatedAt = nowIso;
    store.activityLog.unshift({
      id: `act-${crypto.randomUUID()}`,
      type: 'stock_updated',
      actorRole: 'owner',
      actorLabel: 'Owner',
      summary: `Updated inventory item: ${product.name}`,
      detail: `Stock: ${product.stock} units · Price: ${store.settings.currency}${product.price.toFixed(2)}`,
      refId: product.id,
      createdAt: nowIso,
    });

    saveStore(store);
    res.json({product, bootstrap: buildBootstrapPayload(store, 'owner')});
  });

  // OWNER-ONLY: Delete product
  app.delete('/api/products/:id', requireAuth, requireOwner, (req: AuthenticatedRequest, res) => {
    const store = ensureStore();
    const idx = store.products.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Product not found'});
      return;
    }
    const [removed] = store.products.splice(idx, 1);
    const nowIso = new Date().toISOString();
    store.activityLog.unshift({
      id: `act-${crypto.randomUUID()}`,
      type: 'stock_updated',
      actorRole: 'owner',
      actorLabel: 'Owner',
      summary: `Removed product: ${removed.name}`,
      detail: `SKU ${removed.sku} removed from active catalog`,
      createdAt: nowIso,
    });
    saveStore(store);
    res.json({bootstrap: buildBootstrapPayload(store, 'owner')});
  });

  // OWNER-ONLY: Update Shop Settings
  app.put('/api/settings', requireAuth, requireOwner, (req: AuthenticatedRequest, res) => {
    const store = ensureStore();
    const nowIso = new Date().toISOString();

    if (typeof req.body?.shopName === 'string' && req.body.shopName.trim()) {
      store.settings.shopName = req.body.shopName.trim().slice(0, 80);
    }
    if (typeof req.body?.currency === 'string' && req.body.currency.trim()) {
      store.settings.currency = req.body.currency.trim().slice(0, 8);
    }
    if (req.body?.taxRatePercent !== undefined) {
      const rate = Number(req.body.taxRatePercent);
      if (Number.isFinite(rate) && rate >= 0 && rate <= 50) {
        store.settings.taxRatePercent = roundMoney(rate);
      }
    }
    if (typeof req.body?.receiptFooter === 'string') {
      store.settings.receiptFooter = req.body.receiptFooter.trim().slice(0, 140);
    }
    store.settings.updatedAt = nowIso;

    store.activityLog.unshift({
      id: `act-${crypto.randomUUID()}`,
      type: 'settings_updated',
      actorRole: 'owner',
      actorLabel: 'Owner',
      summary: 'Updated shop settings',
      detail: `${store.settings.shopName} · Currency ${store.settings.currency} · Tax ${store.settings.taxRatePercent}%`,
      createdAt: nowIso,
    });

    saveStore(store);
    res.json({bootstrap: buildBootstrapPayload(store, 'owner')});
  });

  // OWNER-ONLY: Change Owner or Cashier PIN
  app.put('/api/auth/pins', requireAuth, requireOwner, (req: AuthenticatedRequest, res) => {
    const currentOwnerPin = typeof req.body?.currentOwnerPin === 'string' ? req.body.currentOwnerPin.trim() : '';
    const newOwnerPin = typeof req.body?.newOwnerPin === 'string' ? req.body.newOwnerPin.trim() : '';
    const newCashierPin = typeof req.body?.newCashierPin === 'string' ? req.body.newCashierPin.trim() : '';

    const store = ensureStore();
    if (!verifyPinCredential(currentOwnerPin, store.pins.owner)) {
      res.status(401).json({error: 'Current Owner PIN is incorrect.'});
      return;
    }

    if (!newOwnerPin && !newCashierPin) {
      res.status(400).json({error: 'Provide a new Owner PIN or Cashier PIN.'});
      return;
    }

    if (newOwnerPin && !/^\d{4,6}$/.test(newOwnerPin)) {
      res.status(400).json({error: 'New Owner PIN must be 4 to 6 digits.'});
      return;
    }
    if (newCashierPin && !/^\d{4,6}$/.test(newCashierPin)) {
      res.status(400).json({error: 'New Cashier PIN must be 4 to 6 digits.'});
      return;
    }

    const effectiveOwnerPin = newOwnerPin || currentOwnerPin;
    // Prevent Owner and Cashier from sharing identical PINs
    if (newCashierPin && newCashierPin === effectiveOwnerPin) {
      res.status(400).json({error: 'Owner and Cashier PINs must be different.'});
      return;
    }
    if (newOwnerPin && !newCashierPin && verifyPinCredential(newOwnerPin, store.pins.cashier)) {
      res.status(400).json({error: 'Owner PIN cannot match the current Cashier PIN.'});
      return;
    }

    const changed: string[] = [];
    if (newOwnerPin) {
      store.pins.owner = createPinCredential('owner', newOwnerPin);
      changed.push('Owner PIN');
    }
    if (newCashierPin) {
      store.pins.cashier = createPinCredential('cashier', newCashierPin);
      changed.push('Cashier PIN');
    }

    const nowIso = new Date().toISOString();
    store.activityLog.unshift({
      id: `act-${crypto.randomUUID()}`,
      type: 'pin_changed',
      actorRole: 'owner',
      actorLabel: 'Owner',
      summary: `Updated ${changed.join(' and ')}`,
      detail: 'Security credentials rotated by Owner',
      createdAt: nowIso,
    });

    saveStore(store);
    res.json({
      message: `${changed.join(' and ')} updated successfully.`,
      bootstrap: buildBootstrapPayload(store, 'owner'),
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SmartShop server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SmartShop server:', err);
  process.exit(1);
});
