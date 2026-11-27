import type {
  ActivityLogEntry,
  BootstrapPayload,
  DamagedExpiredEntry,
  OfflinePinVerifier,
  Product,
  Role,
  Sale,
  ShopSettings,
} from '../types';

const CACHE_KEY = 'smartshop_offline_cache_v1';

export interface OfflineCache {
  products: Product[];
  sales: Sale[];
  damagedExpired: DamagedExpiredEntry[];
  activityLog: ActivityLogEntry[];
  settings: ShopSettings;
  pinVerifiers: OfflinePinVerifier[];
  pendingSales: Sale[];
  pendingDamaged: DamagedExpiredEntry[];
  lastSyncedAt: string | null;
}

const DEFAULT_SETTINGS: ShopSettings = {
  shopName: 'SmartShop',
  currency: '$',
  taxRatePercent: 0,
  receiptFooter: 'Thank you for shopping with us!',
  updatedAt: new Date().toISOString(),
};

// Used only if the app is opened offline before its very first online sync
async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function loadOfflineCache(): OfflineCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineCache;
    if (parsed.settings?.shopName === 'SmartShop Minimart') {
      parsed.settings.shopName = 'SmartShop';
    }
    for (const s of parsed.sales || []) {
      if ((s.paymentMethod as string) === 'mobile' || (s.paymentMethod as string) === 'card') {
        s.paymentMethod = 'chikwereti';
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveOfflineCache(cache: OfflineCache): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Storage quota fallback: keep critical queues intact
  }
}

export function mergeBootstrapIntoCache(
  payload: BootstrapPayload,
  existing: OfflineCache | null
): OfflineCache {
  const pendingSales = existing?.pendingSales ?? [];
  const pendingDamaged = existing?.pendingDamaged ?? [];

  const serverSaleIds = new Set(payload.sales.map((s) => s.id));
  const stillPendingSales = pendingSales.filter((s) => !serverSaleIds.has(s.id));

  const serverDmgIds = new Set(payload.damagedExpired.map((d) => d.id));
  const stillPendingDmg = pendingDamaged.filter((d) => !serverDmgIds.has(d.id));

  const merged: OfflineCache = {
    products: payload.products,
    sales: [...stillPendingSales, ...payload.sales],
    damagedExpired: [...stillPendingDmg, ...payload.damagedExpired],
    activityLog: payload.activityLog,
    settings: payload.settings,
    pinVerifiers: payload.pinVerifiers,
    pendingSales: stillPendingSales,
    pendingDamaged: stillPendingDmg,
    lastSyncedAt: payload.serverTime,
  };

  saveOfflineCache(merged);
  return merged;
}

export function queueOfflineSale(cache: OfflineCache, sale: Sale): OfflineCache {
  const updatedProducts = cache.products.map((p) => {
    const soldItem = sale.items.find((i) => i.productId === p.id);
    if (!soldItem) return p;
    return {
      ...p,
      stock: Math.max(0, p.stock - soldItem.quantity),
      updatedAt: sale.createdAt,
    };
  });

  const totalQty = sale.items.reduce((sum, i) => sum + i.quantity, 0);
  const activityEntry: ActivityLogEntry = {
    id: `act-local-${sale.id}`,
    type: 'sale',
    actorRole: sale.cashierRole,
    actorLabel: sale.cashierLabel,
    summary: `Sale ${sale.receiptNumber} completed (Offline)`,
    detail: `${totalQty} item${totalQty === 1 ? '' : 's'} · ${
      sale.paymentMethod === 'chikwereti'
        ? `Chikwereti${sale.customerName ? ` (${sale.customerName})` : ''}`
        : 'Cash'
    }`,
    amount: sale.total,
    refId: sale.id,
    createdAt: sale.createdAt,
  };

  const next: OfflineCache = {
    ...cache,
    products: updatedProducts,
    sales: [sale, ...cache.sales],
    pendingSales: [...cache.pendingSales, sale],
    activityLog: [activityEntry, ...cache.activityLog].slice(0, 200),
  };
  saveOfflineCache(next);
  return next;
}

export function queueOfflineDamaged(
  cache: OfflineCache,
  entry: DamagedExpiredEntry
): OfflineCache {
  const updatedProducts = entry.deductedFromStock
    ? cache.products.map((p) =>
        p.id === entry.productId
          ? {...p, stock: Math.max(0, p.stock - entry.quantity), updatedAt: entry.createdAt}
          : p
      )
    : cache.products;

  const activityEntry: ActivityLogEntry = {
    id: `act-local-${entry.id}`,
    type: 'damaged_expired',
    actorRole: entry.loggedByRole,
    actorLabel: entry.loggedByLabel,
    summary: `${entry.reason === 'expired' ? 'Expired' : 'Damaged'} write-off: ${entry.productName} (x${entry.quantity})`,
    detail: entry.note || 'Queued offline',
    amount: entry.lossValue,
    refId: entry.id,
    createdAt: entry.createdAt,
  };

  const next: OfflineCache = {
    ...cache,
    products: updatedProducts,
    damagedExpired: [entry, ...cache.damagedExpired],
    pendingDamaged: [...cache.pendingDamaged, entry],
    activityLog: [activityEntry, ...cache.activityLog].slice(0, 200),
  };
  saveOfflineCache(next);
  return next;
}

export async function verifyPinOffline(
  pin: string,
  cache: OfflineCache | null
): Promise<Role | null> {
  if (cache && cache.pinVerifiers.length > 0) {
    for (const verifier of cache.pinVerifiers) {
      const digest = await sha256Hex(`${verifier.salt}:${pin}`);
      if (digest === verifier.hash) {
        return verifier.role;
      }
    }
    return null;
  }

  // Fallback only when completely offline on first-ever launch before any server sync
  const fallbackOwnerHash = await sha256Hex('smartshop-init-owner:2004');
  const fallbackCashierHash = await sha256Hex('smartshop-init-cashier:2002');
  const enteredOwner = await sha256Hex(`smartshop-init-owner:${pin}`);
  const enteredCashier = await sha256Hex(`smartshop-init-cashier:${pin}`);
  if (enteredOwner === fallbackOwnerHash) return 'owner';
  if (enteredCashier === fallbackCashierHash) return 'cashier';
  return null;
}

export function createEmptyOfflineFallback(): OfflineCache {
  return {
    products: [],
    sales: [],
    damagedExpired: [],
    activityLog: [],
    settings: DEFAULT_SETTINGS,
    pinVerifiers: [],
    pendingSales: [],
    pendingDamaged: [],
    lastSyncedAt: null,
  };
}
