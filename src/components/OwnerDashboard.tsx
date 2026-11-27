import React, {useMemo, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CupSoda,
  Download,
  Edit3,
  KeyRound,
  Lock,
  Package,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  Store,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  DamagedExpiredEntry,
  LossReason,
  Product,
  ReportPeriod,
  Sale,
  ShopSettings,
} from '../types';
import {buildPeriodReport, exportReportCsv, formatMoney} from '../lib/reports';
import {downloadLockedPdfReport} from '../lib/pdfReport';
import {DamagedExpiredView} from './DamagedExpiredView';
import {PWAInstallButton} from './PWAInstallButton';

type OwnerTab = 'activity' | 'reports' | 'stock' | 'damaged' | 'receipts' | 'settings';

interface OwnerDashboardProps {
  products: Product[];
  sales: Sale[];
  damagedExpired: DamagedExpiredEntry[];
  activityLog: ActivityLogEntry[];
  settings: ShopSettings;
  isOnline: boolean;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  pendingCount: number;
  onRefresh: () => Promise<void>;
  onViewReceipt: (sale: Sale) => void;
  onAddProduct: (input: {
    name: string;
    sku: string;
    category: string;
    price: number;
    costPrice: number;
    stock: number;
    lowStockThreshold: number;
    expiryDate: string | null;
  }) => Promise<{ok: boolean; error?: string}>;
  onUpdateProduct: (
    id: string,
    patch: Partial<Product> & {restockDelta?: number}
  ) => Promise<{ok: boolean; error?: string}>;
  onDeleteProduct: (id: string) => Promise<{ok: boolean; error?: string}>;
  onLogDamagedExpired: (input: {
    productId: string;
    quantity: number;
    reason: LossReason;
    note: string;
    deductedFromStock: boolean;
  }) => Promise<{ok: boolean; error?: string}>;
  onUpdateSettings: (patch: Partial<ShopSettings>) => Promise<{ok: boolean; error?: string}>;
  onChangePins: (input: {
    currentOwnerPin: string;
    newOwnerPin: string;
    newCashierPin: string;
  }) => Promise<{ok: boolean; message?: string; error?: string}>;
  onLock: () => void;
}

function isBeverageProduct(p: Product): boolean {
  return p.category.toLowerCase().includes('beverage');
}

export const OwnerDashboard: React.FC<OwnerDashboardProps> = ({
  products,
  sales,
  damagedExpired,
  activityLog,
  settings,
  isOnline,
  isSyncing,
  lastSyncedAt,
  pendingCount,
  onRefresh,
  onViewReceipt,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  onLogDamagedExpired,
  onUpdateSettings,
  onChangePins,
  onLock,
}) => {
  const [activeTab, setActiveTab] = useState<OwnerTab>('activity');
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('daily');
  const [reportOffset, setReportOffset] = useState<number>(0);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [pdfPassword, setPdfPassword] = useState('');

  // Inventory filters & modals
  const [stockSearch, setStockSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'expiry'>('all');
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [restockTarget, setRestockTarget] = useState<Product | null>(null);
  const [restockAmount, setRestockAmount] = useState('10');

  // Product form state
  const [prodSection, setProdSection] = useState<'stock' | 'beverages'>('stock');
  const [prodName, setProdName] = useState('');
  const [prodSku, setProdSku] = useState('');
  const [prodCategory, setProdCategory] = useState('Grains & Staples');
  const [prodPrice, setProdPrice] = useState('');
  const [prodCost, setProdCost] = useState('');
  const [prodStock, setProdStock] = useState('');
  const [prodLowThreshold, setProdLowThreshold] = useState('5');
  const [prodExpiry, setProdExpiry] = useState('');
  const [prodError, setProdError] = useState<string | null>(null);
  const [prodBusy, setProdBusy] = useState(false);

  // Receipts search
  const [receiptQuery, setReceiptQuery] = useState('');

  // Settings & PIN forms
  const [shopNameInput, setShopNameInput] = useState(settings.shopName || 'SmartShop');
  const [currencyInput, setCurrencyInput] = useState(settings.currency);
  const [taxInput, setTaxInput] = useState(String(settings.taxRatePercent));
  const [footerInput, setFooterInput] = useState(settings.receiptFooter);
  const [settingsMsg, setSettingsMsg] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const [currentOwnerPin, setCurrentOwnerPin] = useState('');
  const [newOwnerPin, setNewOwnerPin] = useState('');
  const [newCashierPin, setNewCashierPin] = useState('');
  const [pinMsg, setPinMsg] = useState<{type: 'ok' | 'err'; text: string} | null>(null);
  const [pinBusy, setPinBusy] = useState(false);

  const currency = settings.currency || '$';
  const todayStr = new Date().toISOString().slice(0, 10);
  const soonDate = new Date(Date.now() + 7 * 86400 * 1000).toISOString().slice(0, 10);

  const todayReport = useMemo(
    () => buildPeriodReport('daily', 0, sales, damagedExpired),
    [sales, damagedExpired]
  );

  const activeReport = useMemo(
    () => buildPeriodReport(reportPeriod, reportOffset, sales, damagedExpired),
    [reportPeriod, reportOffset, sales, damagedExpired]
  );

  const inventoryAlerts = useMemo(() => {
    let lowCount = 0;
    let expiryCount = 0;
    for (const p of products) {
      if (p.stock <= p.lowStockThreshold) lowCount += 1;
      if (p.expiryDate && p.expiryDate <= soonDate && p.stock > 0) expiryCount += 1;
    }
    return {lowCount, expiryCount, total: lowCount + expiryCount};
  }, [products, soonDate]);

  const {generalStock, beverageStock} = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    const filtered = products.filter((p) => {
      if (stockFilter === 'low' && p.stock > p.lowStockThreshold) return false;
      if (stockFilter === 'expiry' && (!p.expiryDate || p.expiryDate > soonDate)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
    return {
      generalStock: filtered.filter((p) => !isBeverageProduct(p)),
      beverageStock: filtered.filter((p) => isBeverageProduct(p)),
    };
  }, [products, stockSearch, stockFilter, soonDate]);

  const filteredReceipts = useMemo(() => {
    const q = receiptQuery.trim().toLowerCase();
    if (!q) return sales;
    return sales.filter(
      (s) =>
        s.receiptNumber.toLowerCase().includes(q) ||
        s.items.some((i) => i.name.toLowerCase().includes(q))
    );
  }, [sales, receiptQuery]);

  const openAddProduct = (section: 'stock' | 'beverages' = 'stock') => {
    setEditingProduct(null);
    setProdSection(section);
    setProdName('');
    setProdSku('');
    setProdCategory(section === 'beverages' ? 'Beverages' : 'Grains & Staples');
    setProdPrice('');
    setProdCost('');
    setProdStock('10');
    setProdLowThreshold('5');
    setProdExpiry('');
    setProdError(null);
    setProductModalOpen(true);
  };

  const openEditProduct = (p: Product) => {
    const isBev = isBeverageProduct(p);
    setEditingProduct(p);
    setProdSection(isBev ? 'beverages' : 'stock');
    setProdName(p.name);
    setProdSku(p.sku);
    setProdCategory(p.category);
    setProdPrice(String(p.price));
    setProdCost(String(p.costPrice));
    setProdStock(String(p.stock));
    setProdLowThreshold(String(p.lowStockThreshold));
    setProdExpiry(p.expiryDate || '');
    setProdError(null);
    setProductModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (prodBusy) return;
    const price = Number(prodPrice);
    const cost = Number(prodCost);
    const stock = Math.floor(Number(prodStock));
    const threshold = Math.max(0, Math.floor(Number(prodLowThreshold) || 5));
    const finalCategory =
      prodSection === 'beverages'
        ? 'Beverages'
        : prodCategory.trim().toLowerCase().includes('beverage')
          ? 'General'
          : prodCategory.trim() || 'General';

    if (
      !prodName.trim() ||
      !Number.isFinite(price) ||
      price < 0 ||
      !Number.isFinite(cost) ||
      cost < 0 ||
      !Number.isFinite(stock) ||
      stock < 0
    ) {
      setProdError('Enter valid name, selling price, cost price, and stock.');
      return;
    }

    setProdBusy(true);
    setProdError(null);
    const res = editingProduct
      ? await onUpdateProduct(editingProduct.id, {
          name: prodName.trim(),
          sku: prodSku.trim() || editingProduct.sku,
          category: finalCategory,
          price,
          costPrice: cost,
          stock,
          lowStockThreshold: threshold,
          expiryDate: prodExpiry.trim() ? prodExpiry.trim() : null,
        })
      : await onAddProduct({
          name: prodName.trim(),
          sku: prodSku.trim(),
          category: finalCategory,
          price,
          costPrice: cost,
          stock,
          lowStockThreshold: threshold,
          expiryDate: prodExpiry.trim() ? prodExpiry.trim() : null,
        });
    setProdBusy(false);

    if (res.ok) {
      setProductModalOpen(false);
    } else {
      setProdError(res.error || 'Could not save product.');
    }
  };

  const handleConfirmRestock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockTarget) return;
    const delta = Math.floor(Number(restockAmount));
    if (!Number.isFinite(delta) || delta === 0) return;
    await onUpdateProduct(restockTarget.id, {restockDelta: delta});
    setRestockTarget(null);
    setRestockAmount('10');
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsMsg(null);
    const res = await onUpdateSettings({
      shopName: shopNameInput.trim() || 'SmartShop',
      currency: currencyInput.trim() || '$',
      taxRatePercent: Math.max(0, Math.min(50, Number(taxInput) || 0)),
      receiptFooter: footerInput.trim(),
    });
    if (res.ok) {
      setSettingsMsg({type: 'ok', text: 'Shop settings updated.'});
    } else {
      setSettingsMsg({type: 'err', text: res.error || 'Failed to update settings.'});
    }
  };

  const handleSavePins = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinMsg(null);
    if (!currentOwnerPin.trim()) {
      setPinMsg({type: 'err', text: 'Enter your current Owner PIN to authorize changes.'});
      return;
    }
    if (!newOwnerPin.trim() && !newCashierPin.trim()) {
      setPinMsg({type: 'err', text: 'Enter a new Owner PIN and/or Cashier PIN.'});
      return;
    }
    setPinBusy(true);
    const res = await onChangePins({
      currentOwnerPin: currentOwnerPin.trim(),
      newOwnerPin: newOwnerPin.trim(),
      newCashierPin: newCashierPin.trim(),
    });
    setPinBusy(false);
    if (res.ok) {
      setCurrentOwnerPin('');
      setNewOwnerPin('');
      setNewCashierPin('');
      setPinMsg({type: 'ok', text: res.message || 'PINs updated successfully.'});
    } else {
      setPinMsg({type: 'err', text: res.error || 'Could not update PINs.'});
    }
  };

  const navItems: Array<{id: OwnerTab; label: string; shortLabel: string; icon: React.ReactNode}> = [
    {id: 'activity', label: 'Shop Activity', shortLabel: 'Activity', icon: <Activity className="w-4 h-4" />},
    {id: 'reports', label: 'Sales Reports', shortLabel: 'Reports', icon: <BarChart3 className="w-4 h-4" />},
    {id: 'stock', label: 'Stock & Beverages', shortLabel: 'Stock', icon: <Package className="w-4 h-4" />},
    {id: 'damaged', label: 'Damaged & Expired', shortLabel: 'Damaged', icon: <AlertTriangle className="w-4 h-4" />},
    {id: 'receipts', label: 'Receipts Archive', shortLabel: 'Receipts', icon: <Receipt className="w-4 h-4" />},
    {id: 'settings', label: 'PINs & Settings', shortLabel: 'Settings', icon: <Settings className="w-4 h-4" />},
  ];

  const maxBucketRev = Math.max(1, ...activeReport.buckets.map((b) => b.revenue));

  const renderStockRows = (list: Product[], accent: 'emerald' | 'sky') => {
    if (list.length === 0) {
      return (
        <div className="p-8 text-center text-sm text-slate-500">
          No items match this filter.
        </div>
      );
    }

    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50/90 text-xs font-medium text-slate-500 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3">Product</th>
              <th className="px-3 py-3 text-right">Cost</th>
              <th className="px-3 py-3 text-right">Sell</th>
              <th className="px-3 py-3 text-right">Stock</th>
              <th className="px-3 py-3">Expiry</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.map((p) => {
              const isExpired = Boolean(p.expiryDate && p.expiryDate < todayStr);
              const isSoon = Boolean(
                p.expiryDate && p.expiryDate >= todayStr && p.expiryDate <= soonDate
              );
              const isLow = p.stock <= p.lowStockThreshold;

              return (
                <tr key={p.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">{p.name}</p>
                    <p className="text-xs text-slate-500">
                      {p.sku} · {p.category}
                    </p>
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-600 tabular-nums">
                    {formatMoney(p.costPrice, currency)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                    {formatMoney(p.price, currency)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums">
                    <span
                      className={`font-semibold ${
                        p.stock <= 0
                          ? 'text-rose-700'
                          : isLow
                            ? 'text-amber-700'
                            : accent === 'sky'
                              ? 'text-sky-700'
                              : 'text-emerald-700'
                      }`}
                    >
                      {p.stock}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-xs">
                    {p.expiryDate ? (
                      <span
                        className={
                          isExpired
                            ? 'font-semibold text-rose-700'
                            : isSoon
                              ? 'font-semibold text-amber-700'
                              : 'text-slate-600'
                        }
                      >
                        {isExpired ? `Expired (${p.expiryDate})` : p.expiryDate}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => {
                          setRestockTarget(p);
                          setRestockAmount('10');
                        }}
                        className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                          accent === 'sky'
                            ? 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        }`}
                      >
                        + Restock
                      </button>
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => openEditProduct(p)}
                        className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-40"
                        aria-label={`Edit ${p.name}`}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => void onDeleteProduct(p.id)}
                        className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer disabled:opacity-40"
                        aria-label={`Delete ${p.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50/35 via-slate-50 to-sky-50/40 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-16 px-5 bg-gradient-to-r from-emerald-600 to-teal-700 flex items-center gap-2.5 text-white">
          <Store className="w-5 h-5 text-emerald-100 shrink-0" />
          <span className="font-display text-lg font-bold tracking-tight truncate">
            {settings.shopName || 'SmartShop'}
          </span>
        </div>

        <div className="px-5 py-3 border-b border-slate-100 text-xs font-medium text-emerald-800 bg-emerald-50/50">
          Owner Console · Full Access
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[42px] flex items-center gap-3 px-3 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-semibold shadow-sm'
                    : 'text-slate-600 hover:bg-emerald-50/60 hover:text-slate-900'
                }`}
              >
                <span className={active ? 'text-white' : 'text-emerald-600/80'}>{item.icon}</span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <PWAInstallButton />
          <button
            type="button"
            onClick={onLock}
            className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5 text-emerald-400" />
            <span>Lock & Switch Role</span>
          </button>
          <p className="text-center text-[11px] text-slate-500">
            Crafted by <span className="font-semibold text-emerald-700">EngiNancy</span>
          </p>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Sticky Header */}
        <header className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-emerald-200/70 px-4 sm:px-6">
          <div className="h-14 flex items-center justify-between gap-4">
            <div className="min-w-0 flex items-center gap-2.5">
              <Store className="w-5 h-5 text-emerald-600 lg:hidden shrink-0" />
              <h1 className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                <span className="lg:hidden">{settings.shopName || 'SmartShop'} · </span>
                {navItems.find((n) => n.id === activeTab)?.label}
              </h1>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {!isOnline && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                  <WifiOff className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Offline</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => void onRefresh()}
                disabled={!isOnline || isSyncing}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{isSyncing ? 'Syncing…' : 'Sync'}</span>
              </button>
              <button
                type="button"
                onClick={onLock}
                className="lg:hidden min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5 text-emerald-400" />
                <span>Lock</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-4 sm:px-6 py-5 sm:py-6 pb-24 lg:pb-10 max-w-6xl w-full mx-auto space-y-6">
          {/* TAB 1: SHOP ACTIVITY */}
          {activeTab === 'activity' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  Live shop summary ·{' '}
                  {lastSyncedAt
                    ? `Updated ${new Date(lastSyncedAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}`
                    : 'Offline snapshot'}
                  {pendingCount > 0 ? ` · ${pendingCount} pending sync` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('receipts')}
                  className="font-semibold text-indigo-700 hover:underline cursor-pointer"
                >
                  Open All Receipts
                </button>
              </div>

              {/* Colourful 4 KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 sm:p-5">
                  <p className="text-xs font-semibold text-emerald-800">Today&apos;s Revenue</p>
                  <p className="mt-2 font-mono text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
                    {formatMoney(todayReport.totalRevenue, currency)}
                  </p>
                  <p className="mt-1 text-xs text-emerald-700 tabular-nums">
                    Est. profit {formatMoney(todayReport.estimatedProfit, currency)}
                  </p>
                </div>

                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 sm:p-5">
                  <p className="text-xs font-semibold text-indigo-800">Today&apos;s Sales</p>
                  <p className="mt-2 font-mono text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
                    {todayReport.transactionCount}
                  </p>
                  <p className="mt-1 text-xs text-indigo-700 tabular-nums">
                    {todayReport.itemsSoldCount} items sold
                  </p>
                </div>

                <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 sm:p-5">
                  <p className="text-xs font-semibold text-rose-800">Today&apos;s Write-Offs</p>
                  <p className="mt-2 font-mono text-xl sm:text-2xl font-bold text-rose-700 tabular-nums">
                    {formatMoney(todayReport.totalShrinkageLoss, currency)}
                  </p>
                  <p className="mt-1 text-xs text-rose-700 tabular-nums">
                    {todayReport.damagedCount + todayReport.expiredCount} damaged/expired
                  </p>
                </div>

                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 sm:p-5">
                  <p className="text-xs font-semibold text-amber-900">Inventory Alerts</p>
                  <p className="mt-2 font-mono text-xl sm:text-2xl font-bold text-amber-800 tabular-nums">
                    {inventoryAlerts.total}
                  </p>
                  <p className="mt-1 text-xs text-amber-800 tabular-nums">
                    {inventoryAlerts.lowCount} low · {inventoryAlerts.expiryCount} expiring
                  </p>
                </div>
              </div>

              {/* Chronological Shop Feed */}
              <section className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm">
                <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-slate-50 to-emerald-50/40 flex items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      What Happened in SmartShop
                    </h2>
                    <p className="text-xs text-slate-500">
                      Real-time timeline of cashier sales, stock edits, and damaged/expired alerts
                    </p>
                  </div>
                </div>

                {activityLog.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500">
                    No shop activity recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {activityLog.map((act) => {
                      const linkedSale =
                        act.type === 'sale' && act.refId
                          ? sales.find((s) => s.id === act.refId)
                          : undefined;

                      return (
                        <div
                          key={act.id}
                          className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 hover:bg-slate-50/80"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900">
                                {act.summary}
                              </span>
                              <span className="text-xs text-slate-400">·</span>
                              <span
                                className={`text-xs font-semibold ${
                                  act.actorRole === 'owner' ? 'text-indigo-700' : 'text-emerald-700'
                                }`}
                              >
                                {act.actorLabel}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-500">
                              {act.detail} ·{' '}
                              {new Date(act.createdAt).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </p>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                            {typeof act.amount === 'number' && (
                              <span
                                className={`font-mono text-sm font-semibold tabular-nums ${
                                  act.type === 'damaged_expired'
                                    ? 'text-rose-700'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {act.type === 'damaged_expired' ? '-' : '+'}
                                {formatMoney(act.amount, currency)}
                              </span>
                            )}
                            {linkedSale && (
                              <button
                                type="button"
                                onClick={() => onViewReceipt(linkedSale)}
                                className="min-h-[34px] px-3 rounded-lg border border-indigo-200 bg-indigo-50 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 cursor-pointer whitespace-nowrap"
                              >
                                View Receipt
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}

          {/* TAB 2: DAILY / WEEKLY / MONTHLY REPORTS */}
          {activeTab === 'reports' && (
            <div className="space-y-6">
              <div className="no-print flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 self-start">
                  {(['daily', 'weekly', 'monthly'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        setReportPeriod(p);
                        setReportOffset(0);
                      }}
                      className={`min-h-[36px] px-4 rounded-md text-xs font-semibold capitalize transition-colors cursor-pointer ${
                        reportPeriod === p
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setReportOffset((o) => o - 1)}
                    className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                    aria-label="Previous period"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="min-w-[170px] text-center text-xs sm:text-sm font-semibold text-slate-900">
                    {activeReport.periodLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReportOffset((o) => Math.min(0, o + 1))}
                    disabled={reportOffset === 0}
                    className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-40"
                    aria-label="Next period"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPdfPassword('');
                      setPdfModalOpen(true);
                    }}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3.5 text-xs font-semibold text-white hover:from-emerald-700 hover:to-teal-700 cursor-pointer whitespace-nowrap shadow-sm"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Locked PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportReportCsv(activeReport, products, settings.shopName || 'SmartShop', currency)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-800 hover:bg-sky-100 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print</span>
                  </button>
                </div>
              </div>

              {/* Report Summary KPIs */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-5">
                  <p className="text-xs font-semibold text-emerald-800">Gross Revenue</p>
                  <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatMoney(activeReport.totalRevenue, currency)}
                  </p>
                  <p className="mt-1 text-xs text-emerald-700 tabular-nums">
                    {activeReport.transactionCount} receipts
                  </p>
                </div>

                <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-5">
                  <p className="text-xs font-semibold text-teal-800">Est. Gross Profit</p>
                  <p className="mt-2 font-mono text-2xl font-bold text-teal-800 tabular-nums">
                    {formatMoney(activeReport.estimatedProfit, currency)}
                  </p>
                  <p className="mt-1 text-xs text-teal-700 tabular-nums">
                    Cost {formatMoney(activeReport.totalCost, currency)}
                  </p>
                </div>

                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-5">
                  <p className="text-xs font-semibold text-indigo-800">Average Sale</p>
                  <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatMoney(activeReport.averageTicket, currency)}
                  </p>
                  <p className="mt-1 text-xs text-indigo-700 tabular-nums">
                    {activeReport.itemsSoldCount} items sold
                  </p>
                </div>

                <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-5">
                  <p className="text-xs font-semibold text-rose-800">Damaged & Expired</p>
                  <p className="mt-2 font-mono text-2xl font-bold text-rose-700 tabular-nums">
                    -{formatMoney(activeReport.totalShrinkageLoss, currency)}
                  </p>
                  <p className="mt-1 text-xs text-rose-700 tabular-nums">
                    {activeReport.damagedCount} dmg · {activeReport.expiredCount} exp
                  </p>
                </div>
              </div>

              {/* Chart + Payment Methods */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
                  <div className="flex items-center justify-between mb-5">
                    <div>
                      <h2 className="font-display text-base font-semibold text-slate-900">
                        Revenue Distribution ({reportPeriod})
                      </h2>
                      <p className="text-xs text-slate-500">{activeReport.periodLabel}</p>
                    </div>
                  </div>

                  <div className="h-52 flex items-end gap-3 pt-6">
                    {activeReport.buckets.map((b, idx) => {
                      const pct = Math.max(4, Math.round((b.revenue / maxBucketRev) * 100));
                      const barColors = [
                        'bg-gradient-to-t from-emerald-600 to-teal-500',
                        'bg-gradient-to-t from-sky-600 to-cyan-500',
                        'bg-gradient-to-t from-indigo-600 to-blue-500',
                      ];
                      return (
                        <div key={b.label} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                          <span className="font-mono text-[11px] font-medium text-slate-600 tabular-nums">
                            {b.revenue > 0 ? formatMoney(b.revenue, currency) : '—'}
                          </span>
                          <div className="w-full max-w-[44px] flex-1 flex items-end">
                            <div
                              style={{height: `${b.revenue > 0 ? pct : 3}%`}}
                              className={`w-full rounded-t-lg transition-all ${
                                b.revenue > 0 ? barColors[idx % barColors.length] : 'bg-slate-200'
                              }`}
                            />
                          </div>
                          <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                            {b.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Payment Methods
                  </h2>
                  <div className="divide-y divide-slate-100">
                    {(
                      [
                        {key: 'cash', label: 'Cash', color: 'text-emerald-700'},
                        {key: 'chikwereti', label: 'Chikwereti (Credit)', color: 'text-amber-700'},
                      ] as const
                    ).map((pm) => {
                      const row = activeReport.paymentBreakdown[pm.key];
                      return (
                        <div key={pm.key} className="py-3 flex items-center justify-between text-sm">
                          <div>
                            <p className={`font-semibold ${pm.color}`}>{pm.label}</p>
                            <p className="text-xs text-slate-500 tabular-nums">
                              {row.count} transaction{row.count === 1 ? '' : 's'}
                            </p>
                          </div>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatMoney(row.total, currency)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Top Products Table */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Top Selling Products
                  </h2>
                </div>
                {activeReport.topProducts.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    No sales recorded in this {reportPeriod} period.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 text-xs font-medium text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="px-5 py-3">Product</th>
                          <th className="px-5 py-3 text-right">Units Sold</th>
                          <th className="px-5 py-3 text-right">Revenue</th>
                          <th className="px-5 py-3 text-right">Est. Profit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {activeReport.topProducts.map((tp) => (
                          <tr key={tp.productId} className="hover:bg-slate-50/70">
                            <td className="px-5 py-3">
                              <p className="font-medium text-slate-900">{tp.name}</p>
                              <p className="text-xs text-slate-500">{tp.sku}</p>
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-700">
                              {tp.quantity}
                            </td>
                            <td className="px-5 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                              {formatMoney(tp.revenue, currency)}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-emerald-700">
                              {formatMoney(tp.profit, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: STOCK & BEVERAGES (ALL STOCK IN ONE PLACE + BEVERAGES ON OWN SIDE) */}
          {activeTab === 'stock' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Owner Stock Control
                  </h2>
                  <p className="text-xs text-slate-500">
                    All general stock together in one place, with Beverages separated on its own side.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={() => openAddProduct('stock')}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add General Stock</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={() => openAddProduct('beverages')}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 text-xs font-semibold text-white hover:bg-sky-700 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <CupSoda className="w-4 h-4" />
                    <span>Add Beverage</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={stockSearch}
                    onChange={(e) => setStockSearch(e.target.value)}
                    placeholder="Filter stock or beverages by name, SKU…"
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/80 self-start">
                  {(
                    [
                      {id: 'all', label: 'All Items'},
                      {id: 'low', label: `Low Stock (${inventoryAlerts.lowCount})`},
                      {id: 'expiry', label: `Expiring (${inventoryAlerts.expiryCount})`},
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStockFilter(f.id)}
                      className={`min-h-[34px] px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        stockFilter === f.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Two Clear Sides: All Stock (Left/Primary) & Beverages (Own Side) */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                {/* ALL STOCK IN ONE PLACE */}
                <section className="xl:col-span-7 rounded-2xl border border-emerald-200 bg-white overflow-hidden shadow-sm">
                  <div className="bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-3.5 flex items-center justify-between text-white">
                    <div className="flex items-center gap-2">
                      <Package className="w-4 h-4 text-emerald-100" />
                      <h3 className="font-display text-sm font-bold">
                        All Stock ({generalStock.length})
                      </h3>
                    </div>
                    <span className="text-xs text-emerald-50">
                      Grains · Dairy · Household · General
                    </span>
                  </div>
                  {renderStockRows(generalStock, 'emerald')}
                </section>

                {/* BEVERAGES ON OWN SIDE */}
                <section className="xl:col-span-5 rounded-2xl border border-sky-200 bg-white overflow-hidden shadow-sm">
                  <div className="bg-gradient-to-r from-sky-600 to-cyan-600 px-5 py-3.5 flex items-center justify-between text-white">
                    <div className="flex items-center gap-2">
                      <CupSoda className="w-4 h-4 text-sky-100" />
                      <h3 className="font-display text-sm font-bold">
                        Beverages ({beverageStock.length})
                      </h3>
                    </div>
                    <span className="text-xs text-sky-100">
                      Drinks & Cold Bar
                    </span>
                  </div>
                  {renderStockRows(beverageStock, 'sky')}
                </section>
              </div>
            </div>
          )}

          {/* TAB 4: DAMAGED & EXPIRED */}
          {activeTab === 'damaged' && (
            <DamagedExpiredView
              role="owner"
              products={products}
              entries={damagedExpired}
              currency={currency}
              onLogEntry={onLogDamagedExpired}
            />
          )}

          {/* TAB 5: RECEIPTS ARCHIVE */}
          {activeTab === 'receipts' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    All Shop Receipts
                  </h2>
                  <p className="text-xs text-slate-500">
                    Inspect and reprint any receipt issued at the register.
                  </p>
                </div>
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={receiptQuery}
                    onChange={(e) => setReceiptQuery(e.target.value)}
                    placeholder="Search receipt # or product…"
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                {filteredReceipts.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500">
                    No receipts match your search.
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
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs text-slate-500">
                            {new Date(s.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-500 truncate">
                          {s.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatMoney(s.total, currency)}
                        </p>
                        <span className="text-xs font-semibold text-emerald-700">Open Receipt</span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 6: PINS & SHOP SETTINGS */}
          {activeTab === 'settings' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
              {/* PIN Management Card */}
              <form
                onSubmit={handleSavePins}
                className="rounded-xl border border-indigo-200/80 bg-white p-5 sm:p-6 space-y-4"
              >
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Access PIN Security
                    </h2>
                    <p className="text-xs text-slate-500">
                      Update the Owner PIN or Cashier PIN (4–6 digits).
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Current Owner PIN (Required)
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={currentOwnerPin}
                    onChange={(e) => setCurrentOwnerPin(e.target.value.replace(/\D/g, ''))}
                    placeholder="Enter current Owner PIN"
                    className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      New Owner PIN (Optional)
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={newOwnerPin}
                      onChange={(e) => setNewOwnerPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="4–6 digits"
                      className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      New Cashier PIN (Optional)
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={newCashierPin}
                      onChange={(e) => setNewCashierPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="4–6 digits"
                      className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                    />
                  </div>
                </div>

                {pinMsg && (
                  <div
                    className={`flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-medium ${
                      pinMsg.type === 'ok'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    {pinMsg.type === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{pinMsg.text}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!isOnline || pinBusy}
                  className="w-full min-h-[44px] rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {pinBusy ? 'Updating PINs…' : 'Update Access PINs'}
                </button>
              </form>

              {/* Shop Preferences Card */}
              <form
                onSubmit={handleSaveSettings}
                className="rounded-xl border border-emerald-200/80 bg-white p-5 sm:p-6 space-y-4"
              >
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Shop & Receipt Preferences
                  </h2>
                  <p className="text-xs text-slate-500">
                    Appears on printed receipts, reports, and the POS lock screen.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Shop Name
                  </label>
                  <input
                    type="text"
                    value={shopNameInput}
                    onChange={(e) => setShopNameInput(e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Currency Symbol
                    </label>
                    <input
                      type="text"
                      maxLength={6}
                      value={currencyInput}
                      onChange={(e) => setCurrencyInput(e.target.value)}
                      className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Tax Rate (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step="0.1"
                      value={taxInput}
                      onChange={(e) => setTaxInput(e.target.value)}
                      className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Receipt Footer Message
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={footerInput}
                    onChange={(e) => setFooterInput(e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                {settingsMsg && (
                  <div
                    className={`flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-medium ${
                      settingsMsg.type === 'ok'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    <span>{settingsMsg.text}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!isOnline}
                  className="w-full min-h-[44px] rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Save Shop Settings
                </button>
              </form>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5">
        {navItems
          .filter((item) => item.id !== 'receipts')
          .map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center text-[10px] font-medium cursor-pointer ${
                  active ? 'text-emerald-700 font-semibold' : 'text-slate-500'
                }`}
              >
                {item.icon}
                <span className="mt-0.5">{item.shortLabel}</span>
              </button>
            );
          })}
      </nav>

      {/* Add / Edit Product Modal (Owner Only) */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSaveProduct}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {editingProduct ? `Edit ${editingProduct.name}` : 'Add Item to SmartShop'}
              </h3>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Section Selector: All Stock vs Beverages */}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Shop Section
              </label>
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setProdSection('stock');
                    if (prodCategory === 'Beverages') setProdCategory('Grains & Staples');
                  }}
                  className={`min-h-[40px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    prodSection === 'stock'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>All Stock</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProdSection('beverages');
                    setProdCategory('Beverages');
                  }}
                  className={`min-h-[40px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    prodSection === 'beverages'
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <CupSoda className="w-3.5 h-3.5" />
                  <span>Beverages Side</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Product Name</label>
                <input
                  type="text"
                  required
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">SKU Code</label>
                <input
                  type="text"
                  value={prodSku}
                  onChange={(e) => setProdSku(e.target.value)}
                  placeholder="Auto-generated if blank"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <input
                  type="text"
                  disabled={prodSection === 'beverages'}
                  value={prodSection === 'beverages' ? 'Beverages' : prodCategory}
                  onChange={(e) => setProdCategory(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:border-emerald-600 focus:outline-none disabled:bg-sky-50 disabled:text-sky-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Cost Price ({currency})
                </label>
                <input
                  type="number"
                  required
                  min={0}
                  step="0.01"
                  value={prodCost}
                  onChange={(e) => setProdCost(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 font-mono text-sm focus:border-emerald-600 focus:outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Selling Price ({currency})
                </label>
                <input
                  type="number"
                  required
                  min={0}
                  step="0.01"
                  value={prodPrice}
                  onChange={(e) => setProdPrice(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 font-mono text-sm focus:border-emerald-600 focus:outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Stock Quantity</label>
                <input
                  type="number"
                  required
                  min={0}
                  step={1}
                  value={prodStock}
                  onChange={(e) => setProdStock(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 font-mono text-sm focus:border-emerald-600 focus:outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Low Stock Alert</label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={prodLowThreshold}
                  onChange={(e) => setProdLowThreshold(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 font-mono text-sm focus:border-emerald-600 focus:outline-none tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Expiry Date (Optional)
                </label>
                <input
                  type="date"
                  value={prodExpiry}
                  onChange={(e) => setProdExpiry(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>

            {prodError && <p className="text-xs font-medium text-rose-600">{prodError}</p>}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={prodBusy}
                className={`min-h-[42px] px-5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-50 ${
                  prodSection === 'beverages'
                    ? 'bg-sky-600 hover:bg-sky-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {prodBusy
                  ? 'Saving…'
                  : editingProduct
                    ? 'Save Changes'
                    : prodSection === 'beverages'
                      ? 'Add Beverage'
                      : 'Add to Stock'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Restock Modal */}
      {restockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleConfirmRestock}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <h3 className="font-display text-base font-bold text-slate-900">
              Restock {restockTarget.name}
            </h3>
            <p className="text-xs text-slate-500">
              Current stock: <span className="font-mono font-semibold">{restockTarget.stock}</span> units
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Units to Add
              </label>
              <input
                type="number"
                min={1}
                step={1}
                value={restockAmount}
                onChange={(e) => setRestockAmount(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 font-mono text-sm focus:border-emerald-600 focus:outline-none tabular-nums"
              />
            </div>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setRestockTarget(null)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
              >
                Confirm Restock
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Download Locked PDF Report Modal */}
      {pdfModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              downloadLockedPdfReport({
                report: activeReport,
                products,
                settings,
                lockPassword: pdfPassword,
              });
              setPdfModalOpen(false);
            }}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-5 h-5 text-emerald-600" />
                <h3 className="font-display text-base font-bold text-slate-900">
                  Download Locked {reportPeriod.charAt(0).toUpperCase() + reportPeriod.slice(1)} PDF
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPdfModalOpen(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Includes <strong>what sold</strong> (Cash vs Chikwereti),{' '}
              <strong>what&apos;s left on stock</strong> (All Stock &amp; Beverages), and{' '}
              <strong>damaged &amp; expired</strong> items for <strong>{activeReport.periodLabel}</strong>.
              Editing and copying are locked in the PDF.
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                PDF Open Password (Optional)
              </label>
              <input
                type="password"
                value={pdfPassword}
                onChange={(e) => setPdfPassword(e.target.value)}
                placeholder="Leave blank to lock editing only, or enter password"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                If you set a password here, anyone opening the PDF must enter it first.
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setPdfModalOpen(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[42px] inline-flex items-center gap-2 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-sm font-semibold text-white hover:from-emerald-700 hover:to-teal-700 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Download Locked PDF</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
