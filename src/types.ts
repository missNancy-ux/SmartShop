export type Role = 'owner' | 'cashier';

export type PaymentMethod = 'cash' | 'chikwereti';

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  price: number;
  costPrice: number;
  stock: number;
  lowStockThreshold: number;
  expiryDate: string | null; // ISO date YYYY-MM-DD
  updatedAt: string;
}

export interface SaleItem {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  costPrice: number;
  lineTotal: number;
}

export interface Sale {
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

export type LossReason = 'damaged' | 'expired';

export interface DamagedExpiredEntry {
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

export type ActivityType =
  | 'sale'
  | 'stock_added'
  | 'stock_restocked'
  | 'stock_updated'
  | 'damaged_expired'
  | 'pin_changed'
  | 'settings_updated';

export interface ActivityLogEntry {
  id: string;
  type: ActivityType;
  actorRole: Role;
  actorLabel: string;
  summary: string;
  detail: string;
  amount?: number;
  refId?: string;
  createdAt: string;
}

export interface ShopSettings {
  shopName: string;
  currency: string;
  taxRatePercent: number;
  receiptFooter: string;
  updatedAt: string;
}

export interface OfflinePinVerifier {
  role: Role;
  salt: string;
  hash: string; // PBKDF2/SHA-256 hex digest for offline verification
}

export interface BootstrapPayload {
  role: Role;
  products: Product[];
  sales: Sale[];
  damagedExpired: DamagedExpiredEntry[];
  activityLog: ActivityLogEntry[];
  settings: ShopSettings;
  pinVerifiers: OfflinePinVerifier[];
  serverTime: string;
}

export type ReportPeriod = 'daily' | 'weekly' | 'monthly';
