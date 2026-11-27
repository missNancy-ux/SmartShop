import React, {useMemo, useState} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CupSoda,
  Lock,
  Minus,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShoppingBag,
  Store,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  DamagedExpiredEntry,
  LossReason,
  PaymentMethod,
  Product,
  Sale,
  SaleItem,
  ShopSettings,
} from '../types';
import {formatMoney} from '../lib/reports';
import {DamagedExpiredView} from './DamagedExpiredView';
import {PWAInstallButton} from './PWAInstallButton';

interface CashierPOSProps {
  products: Product[];
  sales: Sale[];
  damagedExpired: DamagedExpiredEntry[];
  settings: ShopSettings;
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  hasServerSession: boolean;
  onSyncNow: () => void;
  onCompleteSale: (sale: Sale) => Promise<void>;
  onLogDamagedExpired: (input: {
    productId: string;
    quantity: number;
    reason: LossReason;
    note: string;
    deductedFromStock: boolean;
  }) => Promise<{ok: boolean; error?: string}>;
  onViewReceipt: (sale: Sale) => void;
  onLock: () => void;
}

type CashierTab = 'register' | 'receipts' | 'damaged';
type CatalogView = 'split' | 'stock' | 'beverages';

interface CartLine {
  product: Product;
  quantity: number;
}

function isBeverageProduct(p: Product): boolean {
  return p.category.toLowerCase().includes('beverage');
}

export const CashierPOS: React.FC<CashierPOSProps> = ({
  products,
  sales,
  damagedExpired,
  settings,
  isOnline,
  pendingCount,
  isSyncing,
  hasServerSession,
  onSyncNow,
  onCompleteSale,
  onLogDamagedExpired,
  onViewReceipt,
  onLock,
}) => {
  const [activeTab, setActiveTab] = useState<CashierTab>('register');
  const [catalogView, setCatalogView] = useState<CatalogView>('split');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [amountPaidInput, setAmountPaidInput] = useState<string>('');
  const [customerNameInput, setCustomerNameInput] = useState<string>('');
  const [discountInput, setDiscountInput] = useState<string>('0');
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [receiptSearch, setReceiptSearch] = useState('');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const currency = settings.currency || '$';
  const todayStr = new Date().toISOString().slice(0, 10);

  const {generalStock, beverages} = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matches = products.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });

    return {
      generalStock: matches.filter((p) => !isBeverageProduct(p)),
      beverages: matches.filter((p) => isBeverageProduct(p)),
    };
  }, [products, search]);

  const cartSummary = useMemo(() => {
    const subtotal = cart.reduce((sum, line) => sum + line.product.price * line.quantity, 0);
    const discount = Math.min(subtotal, Math.max(0, Number(discountInput) || 0));
    const taxable = Math.max(0, subtotal - discount);
    const taxAmount = taxable * ((settings.taxRatePercent || 0) / 100);
    const total = Math.round((taxable + taxAmount + Number.EPSILON) * 100) / 100;
    const paid =
      paymentMethod === 'cash'
        ? amountPaidInput.trim() === ''
          ? total
          : Math.max(0, Number(amountPaidInput) || 0)
        : 0;
    const changeDue =
      paymentMethod === 'cash'
        ? Math.max(0, Math.round((paid - total + Number.EPSILON) * 100) / 100)
        : 0;
    const itemCount = cart.reduce((sum, l) => sum + l.quantity, 0);
    return {subtotal, discount, taxAmount, total, paid, changeDue, itemCount};
  }, [cart, discountInput, settings.taxRatePercent, paymentMethod, amountPaidInput]);

  const addToCart = (product: Product) => {
    if (product.stock <= 0) {
      setToast(`${product.name} is out of stock.`);
      setTimeout(() => setToast(null), 2500);
      return;
    }
    if (product.expiryDate && product.expiryDate < todayStr) {
      setToast(`${product.name} is expired (${product.expiryDate}). Log it under Damaged & Expired.`);
      setTimeout(() => setToast(null), 3200);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((l) => l.product.id === product.id);
      if (existing) {
        if (existing.quantity >= product.stock) {
          setToast(`Only ${product.stock} units available in stock.`);
          setTimeout(() => setToast(null), 2200);
          return prev;
        }
        return prev.map((l) =>
          l.product.id === product.id ? {...l, quantity: l.quantity + 1} : l
        );
      }
      return [...prev, {product, quantity: 1}];
    });
  };

  const updateCartQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => {
          if (l.product.id !== productId) return l;
          const nextQty = Math.min(l.product.stock, l.quantity + delta);
          return nextQty > 0 ? {...l, quantity: nextQty} : null;
        })
        .filter((l): l is CartLine => l !== null)
    );
  };

  const handleCheckout = async () => {
    if (cart.length === 0 || checkoutBusy) return;
    if (paymentMethod === 'cash' && cartSummary.paid < cartSummary.total) {
      setToast('Amount tendered is less than the total.');
      setTimeout(() => setToast(null), 2500);
      return;
    }

    setCheckoutBusy(true);
    try {
      const items: SaleItem[] = cart.map((l) => ({
        productId: l.product.id,
        name: l.product.name,
        sku: l.product.sku,
        quantity: l.quantity,
        unitPrice: l.product.price,
        costPrice: l.product.costPrice,
        lineTotal: Math.round((l.product.price * l.quantity + Number.EPSILON) * 100) / 100,
      }));

      const randomCode = Math.floor(1000 + Math.random() * 9000);
      const sale: Sale = {
        id: `sale-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        receiptNumber: `SS-${String(Date.now()).slice(-4)}${String(randomCode).slice(0, 2)}`,
        createdAt: new Date().toISOString(),
        cashierRole: 'cashier',
        cashierLabel: 'Cashier',
        items,
        subtotal: Math.round((cartSummary.subtotal + Number.EPSILON) * 100) / 100,
        taxAmount: Math.round((cartSummary.taxAmount + Number.EPSILON) * 100) / 100,
        discountAmount: Math.round((cartSummary.discount + Number.EPSILON) * 100) / 100,
        total: cartSummary.total,
        amountPaid: cartSummary.paid,
        changeDue: cartSummary.changeDue,
        paymentMethod,
        ...(paymentMethod === 'chikwereti' && customerNameInput.trim()
          ? {customerName: customerNameInput.trim()}
          : {}),
        synced: isOnline && hasServerSession,
      };

      await onCompleteSale(sale);
      setCart([]);
      setAmountPaidInput('');
      setCustomerNameInput('');
      setDiscountInput('0');
      setMobileCartOpen(false);
      onViewReceipt(sale);
    } finally {
      setCheckoutBusy(false);
    }
  };

  const filteredReceipts = useMemo(() => {
    const q = receiptSearch.trim().toLowerCase();
    if (!q) return sales.slice(0, 60);
    return sales.filter(
      (s) =>
        s.receiptNumber.toLowerCase().includes(q) ||
        s.items.some((i) => i.name.toLowerCase().includes(q))
    );
  }, [sales, receiptSearch]);

  const renderProductCard = (p: Product, accent: 'emerald' | 'sky') => {
    const isExpired = Boolean(p.expiryDate && p.expiryDate < todayStr);
    const outOfStock = p.stock <= 0;
    const inCartQty = cart.find((c) => c.product.id === p.id)?.quantity ?? 0;
    const disabled = outOfStock || isExpired;

    const selectedClass =
      accent === 'sky'
        ? 'border-sky-600 bg-sky-50/80 shadow-sm'
        : 'border-emerald-600 bg-emerald-50/70 shadow-sm';
    const hoverClass =
      accent === 'sky'
        ? 'border-sky-200/80 bg-white hover:border-sky-400 hover:bg-sky-50/30 hover:shadow-sm active:scale-[0.99]'
        : 'border-slate-200 bg-white hover:border-emerald-400 hover:bg-emerald-50/20 hover:shadow-sm active:scale-[0.99]';

    return (
      <button
        key={p.id}
        type="button"
        onClick={() => addToCart(p)}
        className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer flex flex-col justify-between min-h-[104px] ${
          disabled ? 'border-slate-200 bg-slate-100/80 opacity-65' : inCartQty > 0 ? selectedClass : hoverClass
        }`}
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 leading-snug">
              {p.name}
            </h3>
            {inCartQty > 0 && (
              <span
                className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                  accent === 'sky' ? 'text-sky-700' : 'text-emerald-700'
                }`}
              >
                ×{inCartQty}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {p.sku} · {p.category}
          </p>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
            {formatMoney(p.price, currency)}
          </span>
          <span
            className={`text-xs font-medium tabular-nums ${
              isExpired
                ? 'text-rose-700'
                : outOfStock
                  ? 'text-rose-600'
                  : p.stock <= p.lowStockThreshold
                    ? 'text-amber-700'
                    : accent === 'sky'
                      ? 'text-sky-700'
                      : 'text-emerald-700'
            }`}
          >
            {isExpired ? 'Expired' : outOfStock ? 'Out of stock' : `${p.stock} left`}
          </span>
        </div>
      </button>
    );
  };

  const renderCartPanel = () => (
    <div className="flex flex-col h-full bg-white rounded-2xl border border-emerald-200/80 overflow-hidden shadow-sm">
      <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-4 text-white">
        <div>
          <h2 className="font-display text-base font-semibold text-white">
            Current Sale
          </h2>
          <p className="text-xs text-emerald-50 tabular-nums">
            {cartSummary.itemCount} item{cartSummary.itemCount === 1 ? '' : 's'} in cart
          </p>
        </div>
        {cart.length > 0 && (
          <button
            type="button"
            onClick={() => setCart([])}
            className="text-xs font-semibold text-white/90 hover:text-white underline cursor-pointer"
          >
            Clear Cart
          </button>
        )}
      </div>

      {/* Cart Lines */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-5">
        {cart.length === 0 ? (
          <div className="py-12 text-center">
            <ShoppingBag className="mx-auto w-8 h-8 text-emerald-300" />
            <p className="mt-2 text-sm font-medium text-slate-700">Cart is empty</p>
            <p className="mt-1 text-xs text-slate-500">
              Tap an item from All Stock or Beverages to add it.
            </p>
          </div>
        ) : (
          cart.map((line) => (
            <div key={line.product.id} className="py-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {line.product.name}
                </p>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  {formatMoney(line.product.price, currency)} each
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => updateCartQty(line.product.id, -1)}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  aria-label={`Decrease ${line.product.name}`}
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-8 text-center font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {line.quantity}
                </span>
                <button
                  type="button"
                  onClick={() => updateCartQty(line.product.id, 1)}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  aria-label={`Increase ${line.product.name}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateCartQty(line.product.id, -line.quantity)}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                  aria-label={`Remove ${line.product.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="w-18 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                {formatMoney(line.product.price * line.quantity, currency)}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Checkout Controls */}
      <div className="border-t border-slate-200 bg-slate-50/80 p-5 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Discount ({currency})
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={discountInput}
              onChange={(e) => setDiscountInput(e.target.value)}
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Payment Method
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-200/80">
              <button
                type="button"
                onClick={() => setPaymentMethod('cash')}
                className={`min-h-[32px] rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                  paymentMethod === 'cash'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Cash
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('chikwereti')}
                className={`min-h-[32px] rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                  paymentMethod === 'chikwereti'
                    ? 'bg-amber-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Chikwereti
              </button>
            </div>
          </div>
        </div>

        {paymentMethod === 'cash' ? (
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Cash Tendered ({currency})
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              placeholder={cartSummary.total.toFixed(2)}
              value={amountPaidInput}
              onChange={(e) => setAmountPaidInput(e.target.value)}
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none"
            />
          </div>
        ) : (
          <div>
            <label className="block text-[11px] font-medium text-amber-800 mb-1">
              Customer Name for Chikwereti (Optional)
            </label>
            <input
              type="text"
              maxLength={80}
              placeholder="e.g., Mai Chipo"
              value={customerNameInput}
              onChange={(e) => setCustomerNameInput(e.target.value)}
              className="w-full min-h-[40px] rounded-lg border border-amber-300 bg-amber-50/40 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
            />
          </div>
        )}

        <div className="space-y-1.5 text-sm border-t border-slate-200 pt-3">
          <div className="flex justify-between text-slate-600">
            <span>Subtotal</span>
            <span className="font-mono tabular-nums">{formatMoney(cartSummary.subtotal, currency)}</span>
          </div>
          {cartSummary.taxAmount > 0 && (
            <div className="flex justify-between text-slate-600">
              <span>Tax ({settings.taxRatePercent}%)</span>
              <span className="font-mono tabular-nums">{formatMoney(cartSummary.taxAmount, currency)}</span>
            </div>
          )}
          <div className="flex justify-between text-base font-bold text-slate-900 pt-1">
            <span>{paymentMethod === 'chikwereti' ? 'Chikwereti Total' : 'Total Due'}</span>
            <span
              className={`font-mono tabular-nums ${
                paymentMethod === 'chikwereti' ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {formatMoney(cartSummary.total, currency)}
            </span>
          </div>
          {paymentMethod === 'cash' && cartSummary.changeDue > 0 && (
            <div className="flex justify-between text-xs font-semibold text-teal-700">
              <span>Change Due</span>
              <span className="font-mono tabular-nums">{formatMoney(cartSummary.changeDue, currency)}</span>
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={cart.length === 0 || checkoutBusy}
          onClick={handleCheckout}
          className="w-full min-h-[48px] rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 text-sm font-semibold text-white hover:from-emerald-700 hover:to-teal-700 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50 shadow-sm"
        >
          {checkoutBusy ? 'Processing Sale…' : 'Complete Sale & Print Receipt'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50/40 via-slate-50 to-sky-50/40 flex flex-col">
      {/* Top Bar Contract: 3 clean zones */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-emerald-200/70 px-4 sm:px-6">
        <div className="mx-auto max-w-7xl h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 flex items-center gap-2">
            <Store className="w-5 h-5 text-emerald-600" />
            <span>{settings.shopName || 'SmartShop'}</span>
          </span>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('register')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'register'
                  ? 'text-emerald-700 font-semibold border-b-2 border-emerald-600'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              POS Register
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('receipts')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'receipts'
                  ? 'text-indigo-700 font-semibold border-b-2 border-indigo-600'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Receipts
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('damaged')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'damaged'
                  ? 'text-rose-700 font-semibold border-b-2 border-rose-600'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Damaged & Expired
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={onLock}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-emerald-400" />
              <span>Lock Cashier</span>
            </button>
          </div>
        </div>
      </header>

      {/* Connectivity / Pending Sync Alert Banner */}
      {(!isOnline || pendingCount > 0) && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2">
          <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {!isOnline
                  ? `Offline Mode active — sales and receipts are saved locally${
                      pendingCount > 0 ? ` (${pendingCount} queued for sync)` : ''
                    }.`
                  : `${pendingCount} offline record${pendingCount === 1 ? '' : 's'} ready to sync to the Owner ledger.`}
              </span>
            </div>
            {isOnline && pendingCount > 0 && (
              <button
                type="button"
                onClick={onSyncNow}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-800 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{isSyncing ? 'Syncing…' : 'Sync Now'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {toast && (
        <div className="mx-auto max-w-7xl w-full px-4 sm:px-6 pt-3">
          <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>{toast}</span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 py-5 pb-28 md:pb-8">
        {activeTab === 'register' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Product Catalog: All Stock in one place + Beverages on its own side */}
            <div className="lg:col-span-7 xl:col-span-8 space-y-4">
              {/* Search & Side Filter Bar */}
              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search all stock or beverages…"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/80 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCatalogView('split')}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      catalogView === 'split'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Both Sides
                  </button>
                  <button
                    type="button"
                    onClick={() => setCatalogView('stock')}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      catalogView === 'stock'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All Stock ({generalStock.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCatalogView('beverages')}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      catalogView === 'beverages'
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Beverages ({beverages.length})
                  </button>
                </div>
              </div>

              {/* Split Panels: Left = All Stock in one place | Right = Beverages on own side */}
              <div
                className={`grid grid-cols-1 gap-5 items-start ${
                  catalogView === 'split' ? 'md:grid-cols-12' : ''
                }`}
              >
                {/* ALL STOCK SECTION */}
                {(catalogView === 'split' || catalogView === 'stock') && (
                  <section
                    className={`${
                      catalogView === 'split' ? 'md:col-span-7' : ''
                    } rounded-2xl border border-emerald-200/80 bg-white overflow-hidden shadow-sm`}
                  >
                    <div className="bg-gradient-to-r from-emerald-50 to-teal-50 border-b border-emerald-200/70 px-4 py-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Package className="w-4 h-4 text-emerald-700" />
                        <h2 className="font-display text-sm font-bold text-slate-900">
                          All Stock
                        </h2>
                      </div>
                      <span className="text-xs font-medium text-emerald-800 tabular-nums">
                        {generalStock.length} item{generalStock.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    <div className="p-3.5">
                      {generalStock.length === 0 ? (
                        <p className="py-8 text-center text-xs text-slate-500">
                          No general stock items match your search.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {generalStock.map((p) => renderProductCard(p, 'emerald'))}
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {/* BEVERAGES OWN SIDE */}
                {(catalogView === 'split' || catalogView === 'beverages') && (
                  <section
                    className={`${
                      catalogView === 'split' ? 'md:col-span-5' : ''
                    } rounded-2xl border border-sky-200 bg-sky-50/40 overflow-hidden shadow-sm`}
                  >
                    <div className="bg-gradient-to-r from-sky-600 to-cyan-600 px-4 py-3 flex items-center justify-between gap-2 text-white">
                      <div className="flex items-center gap-2">
                        <CupSoda className="w-4 h-4 text-sky-100" />
                        <h2 className="font-display text-sm font-bold text-white">
                          Beverages
                        </h2>
                      </div>
                      <span className="text-xs font-medium text-sky-100 tabular-nums">
                        {beverages.length} drink{beverages.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    <div className="p-3.5">
                      {beverages.length === 0 ? (
                        <p className="py-8 text-center text-xs text-slate-500">
                          No beverages match your search.
                        </p>
                      ) : (
                        <div
                          className={`grid grid-cols-1 gap-3 ${
                            catalogView === 'beverages' ? 'sm:grid-cols-2 xl:grid-cols-3' : ''
                          }`}
                        >
                          {beverages.map((p) => renderProductCard(p, 'sky'))}
                        </div>
                      )}
                    </div>
                  </section>
                )}
              </div>
            </div>

            {/* Desktop Cart Panel (Right) */}
            <div className="hidden lg:block lg:col-span-5 xl:col-span-4 lg:sticky lg:top-20">
              {renderCartPanel()}
            </div>
          </div>
        )}

        {activeTab === 'receipts' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-xl font-bold text-slate-900">
                  Sales & Receipts
                </h1>
                <p className="text-xs text-slate-500">
                  Open any transaction to view, print, or save its receipt.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={receiptSearch}
                  onChange={(e) => setReceiptSearch(e.target.value)}
                  placeholder="Search receipt # or item…"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
              {filteredReceipts.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No receipts recorded yet.
                </div>
              ) : (
                filteredReceipts.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onViewReceipt(s)}
                    className="w-full text-left px-5 py-4 flex items-center justify-between gap-4 hover:bg-indigo-50/40 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-slate-900">
                          {s.receiptNumber}
                        </span>
                        <span className="text-xs text-slate-400">·</span>
                        <span
                          className={`text-xs font-semibold ${
                            s.paymentMethod === 'cash' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {s.paymentMethod === 'cash'
                            ? 'Cash'
                            : `Chikwereti${s.customerName ? ` (${s.customerName})` : ''}`}
                        </span>
                        {!s.synced && (
                          <>
                            <span className="text-xs text-slate-400">·</span>
                            <span className="text-xs font-medium text-amber-700">Offline queued</span>
                          </>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 truncate">
                        {s.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {new Date(s.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {formatMoney(s.total, currency)}
                      </p>
                      <span className="text-xs font-semibold text-emerald-700">
                        View Receipt
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === 'damaged' && (
          <DamagedExpiredView
            role="cashier"
            products={products}
            entries={damagedExpired}
            currency={currency}
            onLogEntry={onLogDamagedExpired}
          />
        )}
      </main>

      {/* Mobile Floating Cart Trigger */}
      {activeTab === 'register' && cart.length > 0 && (
        <div className="lg:hidden fixed bottom-16 left-0 right-0 z-30 px-4 pb-2 pointer-events-none">
          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="pointer-events-auto w-full min-h-[48px] rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 text-sm font-semibold text-white shadow-lg flex items-center justify-between cursor-pointer"
          >
            <span className="tabular-nums">
              {cartSummary.itemCount} item{cartSummary.itemCount === 1 ? '' : 's'} in cart
            </span>
            <span className="font-mono tabular-nums">
              Checkout · {formatMoney(cartSummary.total, currency)}
            </span>
          </button>
        </div>
      )}

      {/* Mobile Cart Sheet */}
      {mobileCartOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-end">
          <div className="w-full max-h-[88vh] rounded-t-3xl bg-white overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200">
              <span className="font-display text-sm font-semibold text-slate-900">Checkout</span>
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-500"
                aria-label="Close checkout"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="overflow-y-auto flex-1">{renderCartPanel()}</div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Nav Bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-3">
        <button
          type="button"
          onClick={() => setActiveTab('register')}
          className={`flex flex-col items-center justify-center text-[11px] font-medium cursor-pointer ${
            activeTab === 'register' ? 'text-emerald-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <ShoppingBag className="w-5 h-5" />
          <span className="mt-0.5">Register</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('receipts')}
          className={`flex flex-col items-center justify-center text-[11px] font-medium cursor-pointer ${
            activeTab === 'receipts' ? 'text-indigo-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <Receipt className="w-5 h-5" />
          <span className="mt-0.5">Receipts</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('damaged')}
          className={`flex flex-col items-center justify-center text-[11px] font-medium cursor-pointer ${
            activeTab === 'damaged' ? 'text-rose-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <CheckCircle2 className="w-5 h-5" />
          <span className="mt-0.5">Damaged</span>
        </button>
      </nav>

      {/* Desktop Footer */}
      <footer className="hidden md:block border-t border-slate-200 bg-white px-6 py-3">
        <div className="mx-auto max-w-7xl flex items-center justify-between text-xs text-slate-500">
          <span>SmartShop Cashier Terminal · All Stock & Beverages separated</span>
          <span className="font-semibold text-emerald-700">Crafted by EngiNancy</span>
        </div>
      </footer>
    </div>
  );
};
