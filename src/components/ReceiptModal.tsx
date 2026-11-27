import React from 'react';
import {Download, Printer, X} from 'lucide-react';
import type {Sale, ShopSettings} from '../types';
import {formatMoney} from '../lib/reports';

interface ReceiptModalProps {
  sale: Sale;
  settings: ShopSettings;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({sale, settings, onClose}) => {
  const currency = settings.currency || '$';
  const isChikwereti = sale.paymentMethod !== 'cash';
  const paymentLabel = isChikwereti ? 'Chikwereti (Credit)' : 'Cash';
  const balanceOwed = Math.max(0, sale.total - sale.amountPaid);

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadTxt = () => {
    const line = '----------------------------------------';
    const rows = sale.items.map((item) => {
      const qtyLine = `${item.quantity} x ${formatMoney(item.unitPrice, currency)}`;
      const totalStr = formatMoney(item.lineTotal, currency);
      return `${item.name}\n  ${qtyLine.padEnd(24, ' ')} ${totalStr.padStart(12, ' ')}`;
    });

    const content = [
      (settings.shopName || 'SmartShop').toUpperCase(),
      `Receipt #: ${sale.receiptNumber}`,
      `Date: ${new Date(sale.createdAt).toLocaleString()}`,
      `Served by: ${sale.cashierLabel}`,
      `Payment: ${paymentLabel}`,
      ...(sale.customerName ? [`Customer: ${sale.customerName}`] : []),
      line,
      ...rows,
      line,
      `Subtotal:${formatMoney(sale.subtotal, currency).padStart(31, ' ')}`,
      ...(sale.discountAmount > 0
        ? [`Discount:${('-' + formatMoney(sale.discountAmount, currency)).padStart(31, ' ')}`]
        : []),
      ...(sale.taxAmount > 0
        ? [`Tax:${formatMoney(sale.taxAmount, currency).padStart(36, ' ')}`]
        : []),
      `TOTAL:${formatMoney(sale.total, currency).padStart(34, ' ')}`,
      `Paid:${formatMoney(sale.amountPaid, currency).padStart(35, ' ')}`,
      ...(isChikwereti
        ? [`Chikwereti Owed:${formatMoney(balanceOwed, currency).padStart(24, ' ')}`]
        : [`Change:${formatMoney(sale.changeDue, currency).padStart(33, ' ')}`]),
      line,
      settings.receiptFooter || 'Thank you for shopping with us!',
      'SmartShop · Signed by EngiNancy',
      '',
    ].join('\n');

    const blob = new Blob([content], {type: 'text/plain;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `receipt-${sale.receiptNumber}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="no-print flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5 bg-slate-50">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Receipt {sale.receiptNumber}
            </h2>
            <p className="text-xs text-slate-500">
              {paymentLabel} · {sale.synced ? 'Synced to shop ledger' : 'Saved offline · pending sync'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-900 transition-colors cursor-pointer"
            aria-label="Close receipt"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Thermal Receipt Body */}
        <div className="overflow-y-auto p-5 sm:p-6 bg-slate-100/70">
          <div className="print-receipt mx-auto w-full max-w-[340px] rounded-xl border border-slate-200 bg-white p-5 font-mono text-xs text-slate-900 shadow-sm tabular-nums">
            <div className="text-center border-b border-dashed border-slate-300 pb-4">
              <p className="font-display text-base font-bold tracking-tight text-slate-900">
                {settings.shopName || 'SmartShop'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Official Sales Receipt</p>
              <p className="mt-2 text-[11px] text-slate-700">
                Receipt #{sale.receiptNumber}
              </p>
              <p className="text-[11px] text-slate-500">
                {new Date(sale.createdAt).toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] font-semibold text-slate-700">
                Served by: {sale.cashierLabel} · {paymentLabel}
              </p>
              {sale.customerName && (
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Customer: {sale.customerName}
                </p>
              )}
            </div>

            <div className="py-3 border-b border-dashed border-slate-300 space-y-2.5">
              <div className="flex justify-between text-[11px] font-semibold text-slate-500">
                <span>ITEM</span>
                <span>AMOUNT</span>
              </div>
              {sale.items.map((item, idx) => (
                <div key={`${item.productId}-${idx}`} className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">{item.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {item.quantity} × {formatMoney(item.unitPrice, currency)}
                    </p>
                  </div>
                  <span className="font-semibold text-slate-900 shrink-0">
                    {formatMoney(item.lineTotal, currency)}
                  </span>
                </div>
              ))}
            </div>

            <div className="py-3 border-b border-dashed border-slate-300 space-y-1.5">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span>{formatMoney(sale.subtotal, currency)}</span>
              </div>
              {sale.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount</span>
                  <span>-{formatMoney(sale.discountAmount, currency)}</span>
                </div>
              )}
              {sale.taxAmount > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Tax ({settings.taxRatePercent}%)</span>
                  <span>{formatMoney(sale.taxAmount, currency)}</span>
                </div>
              )}
              <div className="flex justify-between pt-1.5 text-sm font-bold text-slate-900">
                <span>TOTAL</span>
                <span>{formatMoney(sale.total, currency)}</span>
              </div>
              <div className="flex justify-between text-slate-600 pt-1">
                <span>Amount Paid</span>
                <span>{formatMoney(sale.amountPaid, currency)}</span>
              </div>
              {isChikwereti ? (
                <div className="flex justify-between text-amber-700 font-semibold">
                  <span>Chikwereti Owed</span>
                  <span>{formatMoney(balanceOwed, currency)}</span>
                </div>
              ) : (
                <div className="flex justify-between text-slate-700 font-medium">
                  <span>Change Due</span>
                  <span>{formatMoney(sale.changeDue, currency)}</span>
                </div>
              )}
            </div>

            <div className="pt-4 text-center space-y-1.5">
              <p className="text-[11px] text-slate-600">
                {settings.receiptFooter || 'Thank you for shopping with us!'}
              </p>
              <p className="text-[11px] font-semibold text-slate-700">
                SmartShop · EngiNancy
              </p>
            </div>
          </div>
        </div>

        {/* Actions Footer */}
        <div className="no-print flex items-center gap-3 border-t border-slate-200 px-5 py-3.5 bg-white">
          <button
            type="button"
            onClick={handlePrint}
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>Print Receipt</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadTxt}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Save .txt</span>
          </button>
        </div>
      </div>
    </div>
  );
};
