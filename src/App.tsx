import React, {useCallback, useEffect, useRef, useState} from 'react';
import {CashierPOS} from './components/CashierPOS';
import {OwnerDashboard} from './components/OwnerDashboard';
import {PinLockScreen} from './components/PinLockScreen';
import {ReceiptModal} from './components/ReceiptModal';
import {useOnlineStatus} from './hooks/useOnlineStatus';
import {
  createEmptyOfflineFallback,
  loadOfflineCache,
  mergeBootstrapIntoCache,
  queueOfflineDamaged,
  queueOfflineSale,
  verifyPinOffline,
  type OfflineCache,
} from './lib/offlineStore';
import type {
  BootstrapPayload,
  DamagedExpiredEntry,
  LossReason,
  Product,
  Role,
  Sale,
  ShopSettings,
} from './types';

export default function App() {
  const isOnline = useOnlineStatus();
  const [role, setRole] = useState<Role | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [cache, setCache] = useState<OfflineCache>(
    () => loadOfflineCache() ?? createEmptyOfflineFallback()
  );
  const [activeReceipt, setActiveReceipt] = useState<Sale | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [reconnectPrompt, setReconnectPrompt] = useState(false);
  const [reconnectPin, setReconnectPin] = useState('');
  const [reconnectError, setReconnectError] = useState<string | null>(null);

  const cacheRef = useRef(cache);
  cacheRef.current = cache;

  const syncWithServer = useCallback(
    async (authToken: string) => {
      if (!navigator.onLine) return;
      setIsSyncing(true);
      try {
        let currentCache = cacheRef.current;

        if (currentCache.pendingSales.length > 0) {
          const saleRes = await fetch('/api/sales/sync', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`,
            },
            body: JSON.stringify({sales: currentCache.pendingSales}),
          });
          if (saleRes.ok) {
            const data = (await saleRes.json()) as {
              syncedIds: string[];
              bootstrap: BootstrapPayload;
            };
            const syncedSet = new Set(data.syncedIds);
            currentCache = mergeBootstrapIntoCache(data.bootstrap, {
              ...currentCache,
              pendingSales: currentCache.pendingSales.filter((s) => !syncedSet.has(s.id)),
            });
            setCache(currentCache);
          }
        }

        if (currentCache.pendingDamaged.length > 0) {
          const dmgRes = await fetch('/api/damaged-expired', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`,
            },
            body: JSON.stringify({entries: currentCache.pendingDamaged}),
          });
          if (dmgRes.ok) {
            const data = (await dmgRes.json()) as {
              syncedIds: string[];
              bootstrap: BootstrapPayload;
            };
            const syncedSet = new Set(data.syncedIds);
            currentCache = mergeBootstrapIntoCache(data.bootstrap, {
              ...currentCache,
              pendingDamaged: currentCache.pendingDamaged.filter((d) => !syncedSet.has(d.id)),
            });
            setCache(currentCache);
          }
        }

        const bootRes = await fetch('/api/bootstrap', {
          headers: {Authorization: `Bearer ${authToken}`},
        });
        if (bootRes.ok) {
          const payload = (await bootRes.json()) as BootstrapPayload;
          const next = mergeBootstrapIntoCache(payload, currentCache);
          setCache(next);
        } else if (bootRes.status === 401) {
          setToken(null);
        }
      } catch {
        // Offline or transient network error — keep local cache intact
      } finally {
        setIsSyncing(false);
      }
    },
    []
  );

  // Periodic live sync so Owner on phone sees Cashier updates automatically
  useEffect(() => {
    if (!role || !token || !isOnline) return;
    void syncWithServer(token);
    const interval = window.setInterval(() => {
      void syncWithServer(token);
    }, 10000);
    return () => window.clearInterval(interval);
  }, [role, token, isOnline, syncWithServer]);

  const handleUnlock = useCallback(
    async (pin: string): Promise<{ok: boolean; error?: string}> => {
      if (navigator.onLine) {
        try {
          const res = await fetch('/api/auth/pin', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({pin}),
          });
          const data = (await res.json()) as {
            token?: string;
            bootstrap?: BootstrapPayload;
            error?: string;
          };
          if (res.ok && data.token && data.bootstrap) {
            const merged = mergeBootstrapIntoCache(data.bootstrap, cacheRef.current);
            setCache(merged);
            setToken(data.token);
            setRole(data.bootstrap.role);
            if (merged.pendingSales.length > 0 || merged.pendingDamaged.length > 0) {
              void syncWithServer(data.token);
            }
            return {ok: true};
          }
          if (res.status === 401 || res.status === 400) {
            return {ok: false, error: data.error || 'Incorrect PIN'};
          }
        } catch {
          // Network request failed — fall back to offline verifier below
        }
      }

      const offlineRole = await verifyPinOffline(pin, cacheRef.current);
      if (offlineRole) {
        setToken(null);
        setRole(offlineRole);
        return {ok: true};
      }
      return {ok: false, error: 'Incorrect PIN. Try again.'};
    },
    [syncWithServer]
  );

  const handleSyncNow = async () => {
    if (!isOnline) return;
    if (!token) {
      setReconnectPin('');
      setReconnectError(null);
      setReconnectPrompt(true);
      return;
    }
    await syncWithServer(token);
  };

  const handleReconnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await handleUnlock(reconnectPin.trim());
    if (res.ok) {
      setReconnectPrompt(false);
      setReconnectPin('');
    } else {
      setReconnectError(res.error || 'Incorrect PIN');
    }
  };

  const handleCompleteSale = async (sale: Sale) => {
    if (isOnline && token) {
      try {
        const res = await fetch('/api/sales/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({sales: [sale]}),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            syncedIds: string[];
            bootstrap: BootstrapPayload;
          };
          const next = mergeBootstrapIntoCache(data.bootstrap, cacheRef.current);
          setCache(next);
          return;
        }
      } catch {
        // Fall through to offline queue
      }
    }

    const updated = queueOfflineSale(cacheRef.current, {...sale, synced: false});
    setCache(updated);
  };

  const handleLogDamagedExpired = async (input: {
    productId: string;
    quantity: number;
    reason: LossReason;
    note: string;
    deductedFromStock: boolean;
  }): Promise<{ok: boolean; error?: string}> => {
    const product = cacheRef.current.products.find((p) => p.id === input.productId);
    if (!product) return {ok: false, error: 'Product not found.'};

    const entry: DamagedExpiredEntry = {
      id: `dmg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      quantity: input.quantity,
      reason: input.reason,
      unitCost: product.costPrice,
      lossValue: Math.round((product.costPrice * input.quantity + Number.EPSILON) * 100) / 100,
      expiryDate: product.expiryDate,
      note: input.note,
      loggedByRole: role ?? 'cashier',
      loggedByLabel: role === 'owner' ? 'Owner' : 'Cashier',
      createdAt: new Date().toISOString(),
      deductedFromStock: input.deductedFromStock,
      synced: false,
    };

    if (isOnline && token) {
      try {
        const res = await fetch('/api/damaged-expired', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({entry}),
        });
        if (res.ok) {
          const data = (await res.json()) as {bootstrap: BootstrapPayload};
          setCache(mergeBootstrapIntoCache(data.bootstrap, cacheRef.current));
          return {ok: true};
        }
        const errData = (await res.json()) as {error?: string};
        return {ok: false, error: errData.error || 'Failed to save entry.'};
      } catch {
        // Fall back to offline queue
      }
    }

    setCache(queueOfflineDamaged(cacheRef.current, entry));
    return {ok: true};
  };

  const handleAddProduct = async (input: {
    name: string;
    sku: string;
    category: string;
    price: number;
    costPrice: number;
    stock: number;
    lowStockThreshold: number;
    expiryDate: string | null;
  }): Promise<{ok: boolean; error?: string}> => {
    if (!token) return {ok: false, error: 'Owner session required online.'};
    try {
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as {bootstrap?: BootstrapPayload; error?: string};
      if (res.ok && data.bootstrap) {
        setCache(mergeBootstrapIntoCache(data.bootstrap, cacheRef.current));
        return {ok: true};
      }
      return {ok: false, error: data.error || 'Could not add product.'};
    } catch {
      return {ok: false, error: 'Network error while saving product.'};
    }
  };

  const handleUpdateProduct = async (
    id: string,
    patch: Partial<Product> & {restockDelta?: number}
  ): Promise<{ok: boolean; error?: string}> => {
    if (!token) return {ok: false, error: 'Owner session required online.'};
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as {bootstrap?: BootstrapPayload; error?: string};
      if (res.ok && data.bootstrap) {
        setCache(mergeBootstrapIntoCache(data.bootstrap, cacheRef.current));
        return {ok: true};
      }
      return {ok: false, error: data.error || 'Could not update product.'};
    } catch {
      return {ok: false, error: 'Network error while updating product.'};
    }
  };

  const handleDeleteProduct = async (id: string): Promise<{ok: boolean; error?: string}> => {
    if (!token) return {ok: false, error: 'Owner session required online.'};
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: {Authorization: `Bearer ${token}`},
      });
      const data = (await res.json()) as {bootstrap?: BootstrapPayload; error?: string};
      if (res.ok && data.bootstrap) {
        setCache(mergeBootstrapIntoCache(data.bootstrap, cacheRef.current));
        return {ok: true};
      }
      return {ok: false, error: data.error || 'Could not delete product.'};
    } catch {
      return {ok: false, error: 'Network error while deleting product.'};
    }
  };

  const handleUpdateSettings = async (
    patch: Partial<ShopSettings>
  ): Promise<{ok: boolean; error?: string}> => {
    if (!token) return {ok: false, error: 'Owner session required online.'};
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as {bootstrap?: BootstrapPayload; error?: string};
      if (res.ok && data.bootstrap) {
        setCache(mergeBootstrapIntoCache(data.bootstrap, cacheRef.current));
        return {ok: true};
      }
      return {ok: false, error: data.error || 'Failed to update settings.'};
    } catch {
      return {ok: false, error: 'Network error while updating settings.'};
    }
  };

  const handleChangePins = async (input: {
    currentOwnerPin: string;
    newOwnerPin: string;
    newCashierPin: string;
  }): Promise<{ok: boolean; message?: string; error?: string}> => {
    if (!token) return {ok: false, error: 'Owner session required online.'};
    try {
      const res = await fetch('/api/auth/pins', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as {
        message?: string;
        bootstrap?: BootstrapPayload;
        error?: string;
      };
      if (res.ok && data.bootstrap) {
        setCache(mergeBootstrapIntoCache(data.bootstrap, cacheRef.current));
        return {ok: true, message: data.message};
      }
      return {ok: false, error: data.error || 'Could not update PINs.'};
    } catch {
      return {ok: false, error: 'Network error while updating PINs.'};
    }
  };

  const handleLock = () => {
    setRole(null);
    setToken(null);
    setActiveReceipt(null);
  };

  const pendingCount = cache.pendingSales.length + cache.pendingDamaged.length;

  return (
    <>
      {!role && (
        <PinLockScreen
          shopName={cache.settings.shopName}
          isOnline={isOnline}
          onUnlock={handleUnlock}
        />
      )}

      {role === 'cashier' && (
        <CashierPOS
          products={cache.products}
          sales={cache.sales}
          damagedExpired={cache.damagedExpired}
          settings={cache.settings}
          isOnline={isOnline}
          pendingCount={pendingCount}
          isSyncing={isSyncing}
          hasServerSession={!!token}
          onSyncNow={() => void handleSyncNow()}
          onCompleteSale={handleCompleteSale}
          onLogDamagedExpired={handleLogDamagedExpired}
          onViewReceipt={(sale) => setActiveReceipt(sale)}
          onLock={handleLock}
        />
      )}

      {role === 'owner' && (
        <OwnerDashboard
          products={cache.products}
          sales={cache.sales}
          damagedExpired={cache.damagedExpired}
          activityLog={cache.activityLog}
          settings={cache.settings}
          isOnline={isOnline}
          isSyncing={isSyncing}
          lastSyncedAt={cache.lastSyncedAt}
          pendingCount={pendingCount}
          onRefresh={handleSyncNow}
          onViewReceipt={(sale) => setActiveReceipt(sale)}
          onAddProduct={handleAddProduct}
          onUpdateProduct={handleUpdateProduct}
          onDeleteProduct={handleDeleteProduct}
          onLogDamagedExpired={handleLogDamagedExpired}
          onUpdateSettings={handleUpdateSettings}
          onChangePins={handleChangePins}
          onLock={handleLock}
        />
      )}

      {activeReceipt && (
        <ReceiptModal
          sale={activeReceipt}
          settings={cache.settings}
          onClose={() => setActiveReceipt(null)}
        />
      )}

      {reconnectPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleReconnectSubmit}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <h3 className="font-display text-base font-bold text-slate-900">
              Confirm PIN to Sync Offline Records
            </h3>
            <p className="text-xs text-slate-500">
              You unlocked while offline. Enter your PIN to authenticate and upload {pendingCount}{' '}
              queued record{pendingCount === 1 ? '' : 's'}.
            </p>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              autoFocus
              value={reconnectPin}
              onChange={(e) => setReconnectPin(e.target.value.replace(/\D/g, ''))}
              placeholder="Enter PIN"
              className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3 font-mono text-sm focus:border-emerald-600 focus:outline-none"
            />
            {reconnectError && <p className="text-xs font-medium text-red-600">{reconnectError}</p>}
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setReconnectPrompt(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
              >
                Verify & Sync
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
