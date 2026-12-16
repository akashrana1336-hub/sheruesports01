import React, { useEffect, useState } from 'react';
import { ShieldCheck, Copy, Check, Loader2, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { auth } from '../lib/firebase';

export default function AdminFirestoreRulesCard() {
  const [rulesText, setRulesText] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  useEffect(() => {
    let active = true;
    const loadRules = async () => {
      setLoading(true);
      setError(null);
      try {
        const token = await auth.currentUser?.getIdToken(true);
        if (!token) throw new Error('Admin login required.');
        const res = await fetch('/api/admin/firestore-rules', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json();
        if (!res.ok || !data?.rules) {
          throw new Error(data?.error || 'Could not load updated Firestore rules.');
        }
        if (active) setRulesText(String(data.rules));
      } catch (err: any) {
        if (active) setError(err?.message || 'Failed to load Firestore rules.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadRules();
    return () => {
      active = false;
    };
  }, []);

  const handleCopyRules = async () => {
    if (!rulesText) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(rulesText);
      ok = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = rulesText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }

    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } else {
      setShowPreview(true);
      setError('Auto-copy blocked by browser. Use Select All inside the preview box below.');
    }
  };

  return (
    <div className="p-6 bg-neutral-900 border border-neutral-800 rounded-3xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black italic uppercase tracking-tight text-white">
            Firebase Firestore Rules
          </h3>
          <p className="text-[10px] text-neutral-500 font-semibold mt-0.5">
            One-tap copy latest security rules for Firebase Console
          </p>
        </div>
        <ShieldCheck size={18} className="text-emerald-400 shrink-0" />
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs font-semibold text-red-400 flex items-center gap-2">
          <AlertCircle size={15} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void handleCopyRules()}
          disabled={loading || !rulesText}
          className="flex-1 min-h-[46px] px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {loading ? (
            <Loader2 size={15} className="animate-spin" />
          ) : copied ? (
            <Check size={15} />
          ) : (
            <Copy size={15} />
          )}
          {loading ? 'Loading Rules...' : copied ? 'Copied! Paste in Firebase Console' : 'Copy Updated Rules'}
        </button>

        <button
          type="button"
          onClick={() => setShowPreview((prev) => !prev)}
          disabled={loading || !rulesText}
          className="min-h-[46px] px-3.5 rounded-2xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-200 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          {showPreview ? <EyeOff size={15} /> : <Eye size={15} />}
          {showPreview ? 'Hide' : 'View'}
        </button>
      </div>

      {showPreview && rulesText && (
        <textarea
          readOnly
          value={rulesText}
          onFocus={(e) => e.currentTarget.select()}
          rows={12}
          className="w-full bg-black border border-neutral-800 rounded-2xl p-3.5 text-[11px] font-mono text-emerald-300 outline-none leading-relaxed"
        />
      )}
    </div>
  );
}
