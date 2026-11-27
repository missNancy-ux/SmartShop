import React, {useCallback, useEffect, useState} from 'react';
import {Delete, Lock, ShieldCheck, Store, WifiOff} from 'lucide-react';
import {PWAInstallButton} from './PWAInstallButton';

interface PinLockScreenProps {
  shopName: string;
  isOnline: boolean;
  onUnlock: (pin: string) => Promise<{ok: boolean; error?: string}>;
}

export const PinLockScreen: React.FC<PinLockScreenProps> = ({
  shopName,
  isOnline,
  onUnlock,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submitPin = useCallback(
    async (value: string) => {
      if (value.length < 4 || submitting) return;
      setSubmitting(true);
      setError(null);
      try {
        const res = await onUnlock(value);
        if (!res.ok) {
          setError(res.error || 'Incorrect PIN');
          setPin('');
        }
      } finally {
        setSubmitting(false);
      }
    },
    [onUnlock, submitting]
  );

  const appendDigit = useCallback(
    (digit: string) => {
      if (submitting) return;
      setError(null);
      setPin((prev) => {
        if (prev.length >= 6) return prev;
        const next = prev + digit;
        if (next.length === 4) {
          void submitPin(next);
        }
        return next;
      });
    },
    [submitting, submitPin]
  );

  const handleBackspace = useCallback(() => {
    if (submitting) return;
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  }, [submitting]);

  const handleClear = useCallback(() => {
    if (submitting) return;
    setError(null);
    setPin('');
  }, [submitting]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleClear();
      } else if (e.key === 'Enter' && pin.length >= 4) {
        e.preventDefault();
        void submitPin(pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appendDigit, handleBackspace, handleClear, pin, submitPin]);

  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div className="min-h-screen bg-gradient-to-br from-emerald-50 via-slate-50 to-sky-50 flex flex-col justify-between px-4 py-6 sm:py-10">
      {/* Top minimal bar */}
      <div className="mx-auto w-full max-w-5xl flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-sm">
            <Store className="w-5 h-5" />
          </div>
          <span className="font-display text-xl font-bold tracking-tight text-slate-900">
            SmartShop
          </span>
        </div>

        <div className="flex items-center gap-3">
          {!isOnline && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
              <WifiOff className="w-3.5 h-3.5" />
              <span>Offline Mode</span>
            </span>
          )}
          <PWAInstallButton compact />
        </div>
      </div>

      {/* Centered PIN Terminal Card */}
      <main className="mx-auto my-6 w-full max-w-md">
        <div className="rounded-2xl border border-emerald-200/80 bg-white overflow-hidden shadow-md">
          <div className="bg-gradient-to-r from-emerald-600 via-teal-600 to-sky-600 px-6 py-6 text-center text-white">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-white/15 backdrop-blur-sm border border-white/25">
              <Lock className="w-5 h-5 text-white" />
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white">
              {shopName || 'SmartShop'}
            </h1>
            <p className="mt-1 text-sm text-emerald-50">
              Enter your Owner or Cashier PIN to open the shop
            </p>
          </div>

          <div className="p-6 sm:p-8">
            {/* PIN Dots Display */}
            <div className="flex items-center justify-center gap-3.5 py-2" aria-label="PIN entry">
              {[0, 1, 2, 3, 4, 5].map((index) => {
                const filled = index < pin.length;
                if (index >= 4 && pin.length <= 4) return null;
                return (
                  <div
                    key={index}
                    className={`h-4 w-4 rounded-full border transition-all duration-150 ${
                      filled
                        ? 'bg-emerald-600 border-emerald-600 scale-110 shadow-sm'
                        : 'bg-slate-100 border-slate-300'
                    }`}
                  />
                );
              })}
            </div>

            {error ? (
              <p className="mt-2 min-h-[20px] text-center text-xs font-semibold text-rose-600" role="alert">
                {error}
              </p>
            ) : (
              <p className="mt-2 min-h-[20px] text-center text-xs text-slate-500">
                {submitting ? 'Verifying PIN…' : 'Use keypad or keyboard digits'}
              </p>
            )}

            {/* Numeric Keypad */}
            <div className="mt-5 grid grid-cols-3 gap-3">
              {digits.map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={submitting}
                  onClick={() => appendDigit(d)}
                  className="min-h-[56px] rounded-xl border border-slate-200 bg-slate-50 font-mono text-xl font-semibold text-slate-900 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-900 active:scale-[0.97] transition-all cursor-pointer tabular-nums disabled:opacity-50"
                >
                  {d}
                </button>
              ))}

              <button
                type="button"
                disabled={submitting}
                onClick={handleClear}
                className="min-h-[56px] rounded-xl border border-rose-200 bg-rose-50/70 text-xs font-semibold text-rose-700 hover:bg-rose-100 active:scale-[0.97] transition-all cursor-pointer disabled:opacity-50"
              >
                Clear
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => appendDigit('0')}
                className="min-h-[56px] rounded-xl border border-slate-200 bg-slate-50 font-mono text-xl font-semibold text-slate-900 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-900 active:scale-[0.97] transition-all cursor-pointer tabular-nums disabled:opacity-50"
              >
                0
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={handleBackspace}
                aria-label="Backspace"
                className="min-h-[56px] rounded-xl border border-amber-200 bg-amber-50/70 flex items-center justify-center text-amber-800 hover:bg-amber-100 active:scale-[0.97] transition-all cursor-pointer disabled:opacity-50"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>

            {pin.length >= 4 && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitPin(pin)}
                className="mt-4 w-full min-h-[48px] rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-sm font-semibold text-white hover:from-emerald-700 hover:to-teal-700 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50 shadow-sm"
              >
                Unlock SmartShop
              </button>
            )}

            <div className="mt-6 pt-5 border-t border-slate-100 flex items-center justify-center gap-2 text-xs text-slate-600">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Owner Console · Cashier Selling Terminal</span>
            </div>
          </div>
        </div>
      </main>

      {/* Footer with EngiNancy Signature */}
      <footer className="mx-auto w-full max-w-5xl flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-600">
        <span>SmartShop Offline-Ready Point of Sale</span>
        <span className="font-semibold text-emerald-800">Crafted by EngiNancy</span>
      </footer>
    </div>
  );
};
