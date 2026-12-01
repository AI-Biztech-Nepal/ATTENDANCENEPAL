'use client';

import { useEffect, useState } from 'react';

/** Asks why, before something that is recorded with a reason: rejecting, removing, approving a request sent without one.
 * `onConfirm` gets the trimmed reason; the caller closes the dialog. */
export default function ReasonDialog({
  title,
  detail,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  /** Whose and which, e.g. "Maya Rai, 09:05 on 1 Dec 2026". */
  detail: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) setError('Type a reason.');
    else onConfirm(reason.trim());
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 print:hidden" onClick={onClose}>
      <form role="dialog" aria-modal="true" aria-labelledby="reason-title" onSubmit={submit} onClick={e => e.stopPropagation()} className="w-full max-w-md rounded-xl bg-white p-6 shadow-lg">
        <h3 id="reason-title" className="text-lg font-semibold text-ink">
          {title}
        </h3>
        <p className="mt-1 text-sm text-slate-600">{detail}</p>
        <label htmlFor="reason-box" className="mb-1 mt-4 block text-xs font-medium text-slate-600">
          Reason
        </label>
        <textarea
          id="reason-box"
          autoFocus
          rows={3}
          value={reason}
          onChange={e => {
            setReason(e.target.value);
            setError('');
          }}
          className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
        />
        {error && (
          <p role="alert" className="mt-2 text-sm text-critical">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="min-h-[44px] rounded-lg px-4 text-sm font-medium text-slate-600 hover:bg-slate-100">
            Cancel
          </button>
          <button type="submit" className={`min-h-[44px] rounded-lg px-4 text-sm font-semibold text-white ${danger ? 'bg-critical hover:bg-critical/90' : 'bg-accent hover:bg-accent/90'}`}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
