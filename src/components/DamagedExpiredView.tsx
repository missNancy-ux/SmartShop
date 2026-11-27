import React, {useMemo, useState} from 'react';
import {AlertTriangle, CalendarX2, CheckCircle2} from 'lucide-react';
import type {DamagedExpiredEntry, LossReason, Product, Role} from '../types';
import {formatMoney} from '../lib/reports';

interface DamagedExpiredViewProps {
  role: Role;
  products: Product[];
  entries: DamagedExpiredEntry[];
  currency: string;
  onLogEntry: (input: {
    productId: string;
    quantity: number;
    reason: LossReason;
    note: string;
    deductedFromStock: boolean;
  }) => Promise<{ok: boolean; error?: string}>;
}

export const DamagedExpiredView: React.FC<DamagedExpiredViewProps> = ({
  role,
  products,
  entries,
  currency,
  onLogEntry,
}) => {
  const [filter, setFilter] = useState<'all' | LossReason>('all');
  const [productId, setProductId] = useState<string>(products[0]?.id ?? '');
  const [reason, setReason] = useState<LossReason>('damaged');
  const [quantity, setQuantity] = useState<string>('1');
  const [note, setNote] = useState<string>('');
  const [deductFromStock, setDeductFromStock] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === productId) ?? products[0],
    [products, productId]
  );

  const stats = useMemo(() => {
    let damagedQty = 0;
    let damagedVal = 0;
    let expiredQty = 0;
    let expiredVal = 0;
    for (const e of entries) {
      if (e.reason === 'damaged') {
        damagedQty += e.quantity;
        damagedVal += e.lossValue;
      } else {
        expiredQty += e.quantity;
        expiredVal += e.lossValue;
      }
    }
    return {
      damagedQty,
      damagedVal,
      expiredQty,
      expiredVal,
      totalLoss: damagedVal + expiredVal,
    };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    if (filter === 'all') return entries;
    return entries.filter((e) => e.reason === filter);
  }, [entries, filter]);

  const expiredOrSoonProducts = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const soonDate = new Date(Date.now() + 7 * 86400 * 1000).toISOString().slice(0, 10);
    return products.filter((p) => p.expiryDate && p.expiryDate <= soonDate && p.stock > 0).map((p) => ({
      ...p,
      isExpired: p.expiryDate! < today,
    }));
  }, [products]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = selectedProduct?.id;
    const qtyNum = Math.floor(Number(quantity));
    if (!targetId) {
      setFeedback({type: 'err', text: 'Select a product first.'});
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setFeedback({type: 'err', text: 'Enter a valid quantity of at least 1.'});
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    const res = await onLogEntry({
      productId: targetId,
      quantity: qtyNum,
      reason,
      note: note.trim(),
      deductedFromStock: deductFromStock,
    });
    setSubmitting(false);

    if (res.ok) {
      setQuantity('1');
      setNote('');
      setFeedback({
        type: 'ok',
        text: `Logged ${qtyNum} ${reason} unit${qtyNum > 1 ? 's' : ''} of ${selectedProduct?.name}.`,
      });
    } else {
      setFeedback({type: 'err', text: res.error || 'Could not record entry.'});
    }
  };

  return (
    <div className="space-y-6">
      {/* Top KPI Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Damaged Goods</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {formatMoney(stats.damagedVal, currency)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.damagedQty} units written off
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Expired Goods</p>
          <p className="mt-2 font-mono text-2xl font-bold text-red-700 tabular-nums">
            {formatMoney(stats.expiredVal, currency)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.expiredQty} units expired
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total Shrinkage Loss</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {formatMoney(stats.totalLoss, currency)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            At inventory cost value
          </p>
        </div>
      </div>

      {/* Expiry Watchlist Alert (if any products are expired or expiring within 7 days) */}
      {expiredOrSoonProducts.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
          <div className="flex items-start gap-3">
            <CalendarX2 className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-slate-900">
                Shelf Expiry Watchlist ({expiredOrSoonProducts.length} product{expiredOrSoonProducts.length === 1 ? '' : 's'})
              </h3>
              <div className="mt-2 divide-y divide-amber-200/70">
                {expiredOrSoonProducts.map((p) => (
                  <div
                    key={p.id}
                    className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-medium text-slate-800">
                      {p.name} · <span className="text-slate-500">{p.stock} in stock</span>
                    </span>
                    <span className={p.isExpired ? 'font-semibold text-red-700' : 'font-medium text-amber-800'}>
                      {p.isExpired ? `Expired on ${p.expiryDate}` : `Expires ${p.expiryDate}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Split: Log Form + History Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form Card */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
        >
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Record Damaged or Expired Product
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {role === 'cashier'
                ? 'Report damaged or expired shelf stock directly to the Owner ledger.'
                : 'Log damaged or expired stock write-offs and adjust sellable inventory.'}
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Product
            </label>
            <select
              value={selectedProduct?.id ?? ''}
              onChange={(e) => setProductId(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.stock} in stock)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Classification
            </label>
            <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-slate-100">
              <button
                type="button"
                onClick={() => setReason('damaged')}
                className={`min-h-[40px] rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  reason === 'damaged'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Damaged Item
              </button>
              <button
                type="button"
                onClick={() => setReason('expired')}
                className={`min-h-[40px] rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  reason === 'expired'
                    ? 'bg-white text-red-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Expired Product
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Quantity
              </label>
              <input
                type="number"
                min={1}
                step={1}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Est. Cost Loss
              </label>
              <div className="min-h-[44px] flex items-center rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-sm font-semibold text-slate-700 tabular-nums">
                {formatMoney(
                  (selectedProduct?.costPrice ?? 0) * Math.max(0, Math.floor(Number(quantity) || 0)),
                  currency
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Reason / Note
            </label>
            <input
              type="text"
              maxLength={200}
              placeholder={
                reason === 'expired'
                  ? 'e.g., Past expiry date on shelf'
                  : 'e.g., Torn packaging / broken bottle'
              }
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none py-1">
            <input
              type="checkbox"
              checked={deductFromStock}
              onChange={(e) => setDeductFromStock(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
            <span>Remove these units from sellable shop stock</span>
          </label>

          {feedback && (
            <div
              className={`flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-red-50 text-red-700 border border-red-200'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || products.length === 0}
            className="w-full min-h-[44px] rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Saving Write-Off…' : 'Record Write-Off'}
          </button>
        </form>

        {/* Write-off Log Table */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Damaged & Expired Log
            </h2>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100">
              {(['all', 'damaged', 'expired'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                    filter === tab
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab === 'all' ? 'All Entries' : tab}
                </button>
              ))}
            </div>
          </div>

          {filteredEntries.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-700">No damaged or expired records yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Logged write-offs appear here with their stock impact and cost value.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredEntries.map((entry) => (
                <div key={entry.id} className="px-5 py-3.5 flex items-start justify-between gap-4 hover:bg-slate-50/70">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {entry.productName}
                      </p>
                      <span
                        className={`text-xs font-semibold ${
                          entry.reason === 'expired' ? 'text-red-700' : 'text-amber-700'
                        }`}
                      >
                        {entry.reason === 'expired' ? 'Expired' : 'Damaged'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {entry.sku} · Qty {entry.quantity} · Logged by {entry.loggedByLabel} ·{' '}
                      {new Date(entry.createdAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {!entry.synced && ' · Pending sync'}
                    </p>
                    {entry.note && (
                      <p className="mt-1 text-xs text-slate-600">{entry.note}</p>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      -{formatMoney(entry.lossValue, currency)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {entry.deductedFromStock ? 'Stock deducted' : 'Audit only'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
