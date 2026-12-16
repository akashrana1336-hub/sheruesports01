import React, { useState } from 'react';
import {
  KeyRound,
  Mail,
  Lock,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
} from 'lucide-react';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signInWithEmailAndPassword,
  updateEmail,
  updatePassword,
} from 'firebase/auth';
import { doc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';

export default function AdminCredentialsCard() {
  const [, setRefreshTick] = useState(0);
  const currentUser = auth.currentUser;
  const currentEmail = currentUser?.email || '';
  const hasPasswordProvider = Boolean(
    currentUser?.providerData?.some((p) => p?.providerId === 'password')
  );

  // Password Change State
  const [currentPasswordForPw, setCurrentPasswordForPw] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [pwLoading, setPwLoading] = useState(false);
  const [pwFeedback, setPwFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Email Change State
  const [newEmail, setNewEmail] = useState('');
  const [currentPasswordForEmail, setCurrentPasswordForEmail] = useState('');
  const [showEmailPassword, setShowEmailPassword] = useState(false);
  const [emailLoading, setEmailLoading] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const mapCredentialError = (err: any) => {
    const code = err?.code || '';
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      return 'Current password is incorrect.';
    }
    if (code === 'auth/weak-password') {
      return 'New password must be at least 6 characters long.';
    }
    if (code === 'auth/email-already-in-use') {
      return 'This email address is already linked to another account.';
    }
    if (code === 'auth/invalid-email') {
      return 'Enter a valid email address.';
    }
    if (code === 'auth/requires-recent-login') {
      return 'For security, please log out and sign back in, then retry.';
    }
    return err?.message || 'Security update failed.';
  };

  const reauthenticateCurrentAdmin = async (passwordInput: string) => {
    const user = auth.currentUser;
    if (!user) throw new Error('No active Admin session found.');

    const hasPw = user.providerData?.some((p) => p?.providerId === 'password');
    if (hasPw) {
      if (!user.email) throw new Error('Current Admin email is missing.');
      if (!passwordInput) throw new Error('Enter your current password to confirm this change.');
      const credential = EmailAuthProvider.credential(user.email, passwordInput);
      await reauthenticateWithCredential(user, credential);
      return;
    }

    const googleProvider = new GoogleAuthProvider();
    await reauthenticateWithPopup(user, googleProvider);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwFeedback(null);

    const user = auth.currentUser;
    if (!user) {
      setPwFeedback({ type: 'error', text: 'Admin login session missing. Please sign in again.' });
      return;
    }

    if (newPassword.length < 6) {
      setPwFeedback({ type: 'error', text: 'New password must be at least 6 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwFeedback({ type: 'error', text: 'New password and confirm password do not match.' });
      return;
    }

    setPwLoading(true);
    try {
      if (hasPasswordProvider) {
        await reauthenticateCurrentAdmin(currentPasswordForPw);
        await updatePassword(user, newPassword);
        setPwFeedback({ type: 'success', text: 'Admin password updated successfully!' });
      } else {
        if (!user.email) {
          throw new Error('Cannot set a password without an email on this account.');
        }
        try {
          const emailCred = EmailAuthProvider.credential(user.email, newPassword);
          await linkWithCredential(user, emailCred);
        } catch (linkErr: any) {
          if (linkErr?.code === 'auth/requires-recent-login') {
            await reauthenticateWithPopup(user, new GoogleAuthProvider());
            const emailCred = EmailAuthProvider.credential(user.email, newPassword);
            await linkWithCredential(user, emailCred);
          } else {
            throw linkErr;
          }
        }
        await user.reload().catch(() => {});
        setRefreshTick((t) => t + 1);
        setPwFeedback({
          type: 'success',
          text: 'Password linked to Admin account! You can now sign in with Email + Password.',
        });
      }
      setCurrentPasswordForPw('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      setPwFeedback({ type: 'error', text: mapCredentialError(err) });
    } finally {
      setPwLoading(false);
    }
  };

  const handleChangeEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailFeedback(null);

    const user = auth.currentUser;
    if (!user) {
      setEmailFeedback({ type: 'error', text: 'Admin login session missing. Please sign in again.' });
      return;
    }

    const cleanNextEmail = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNextEmail)) {
      setEmailFeedback({ type: 'error', text: 'Enter a valid new email address.' });
      return;
    }
    if (cleanNextEmail === (user.email || '').toLowerCase()) {
      setEmailFeedback({ type: 'error', text: 'New email matches your current Admin email.' });
      return;
    }
    if (hasPasswordProvider && !currentPasswordForEmail) {
      setEmailFeedback({ type: 'error', text: 'Enter your current password to confirm the email change.' });
      return;
    }

    setEmailLoading(true);
    try {
      await reauthenticateCurrentAdmin(currentPasswordForEmail);

      let updatedDirect = false;
      try {
        await updateEmail(user, cleanNextEmail);
        updatedDirect = true;
      } catch (directErr: any) {
        if (
          directErr?.code === 'auth/operation-not-allowed' ||
          directErr?.code === 'auth/unsupported-first-factor'
        ) {
          const token = await user.getIdToken(true);
          const serverRes = await fetch('/api/admin/update-credentials', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              action: 'update_email',
              newEmail: cleanNextEmail,
              currentPassword: currentPasswordForEmail,
            }),
          });
          const serverJson = await serverRes.json().catch(() => ({}));
          if (!serverRes.ok || !serverJson?.success) {
            throw {
              code: serverJson?.code || 'auth/operation-not-allowed',
              message:
                serverJson?.error ||
                'Direct email update is blocked by Firebase Console email protection. Disable Email enumeration protection in Firebase Auth Settings -> User actions to allow instant email changes.',
            };
          }
          if (hasPasswordProvider && currentPasswordForEmail) {
            await signInWithEmailAndPassword(auth, cleanNextEmail, currentPasswordForEmail).catch(
              () => {}
            );
          }
          updatedDirect = true;
        } else {
          throw directErr;
        }
      }

      if (updatedDirect) {
        const activeUid = auth.currentUser?.uid || user.uid;
        await updateDoc(doc(db, 'users', activeUid), { email: cleanNextEmail }).catch(() => {});
        await auth.currentUser?.reload().catch(() => {});
        setRefreshTick((t) => t + 1);
        setEmailFeedback({
          type: 'success',
          text: `Admin login email updated immediately to ${cleanNextEmail}!`,
        });
        setNewEmail('');
        setCurrentPasswordForEmail('');
      }
    } catch (err: any) {
      setEmailFeedback({ type: 'error', text: mapCredentialError(err) });
    } finally {
      setEmailLoading(false);
    }
  };

  return (
    <div className="p-6 bg-neutral-900 border border-neutral-800 rounded-3xl space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black italic uppercase tracking-tight text-white">
            Admin Account &amp; Credentials
          </h3>
          <p className="text-[10px] text-neutral-500 font-semibold mt-0.5">
            Change Primary Admin email or password directly with password confirmation
          </p>
        </div>
        <KeyRound size={18} className="text-red-400 shrink-0" />
      </div>

      <div className="p-3.5 rounded-2xl bg-black/70 border border-neutral-800 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-widest text-neutral-500">Current Email</span>
          <span className="text-[10px] font-bold text-emerald-400 flex items-center gap-1">
            <ShieldCheck size={12} />
            Owner UID Protected
          </span>
        </div>
        <p className="text-xs font-bold text-white truncate">{currentEmail || 'Not available'}</p>
        <p className="text-[10px] text-neutral-500 leading-relaxed">
          Your Owner UID stays Admin automatically even after updating your email or password.
        </p>
      </div>

      {/* Change Admin Email Directly (No Link Required) */}
      <form onSubmit={handleChangeEmail} className="p-4 rounded-2xl bg-black/60 border border-neutral-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-1.5">
            <Mail size={14} className="text-sky-400" />
            Change Admin Email
          </span>
          <span className="text-[10px] font-semibold text-sky-400">Instant Update</span>
        </div>

        <input
          type="email"
          value={newEmail}
          onChange={(e) => setNewEmail(e.target.value)}
          placeholder="New Admin Email Address"
          autoComplete="email"
          className="w-full h-11 bg-neutral-900 border border-neutral-800 focus:border-sky-500 rounded-xl px-3.5 text-xs font-semibold text-white outline-none"
        />

        {hasPasswordProvider && (
          <div className="relative">
            <input
              type={showEmailPassword ? 'text' : 'password'}
              value={currentPasswordForEmail}
              onChange={(e) => setCurrentPasswordForEmail(e.target.value)}
              placeholder="Enter Current Password to Confirm"
              autoComplete="current-password"
              className="w-full h-11 bg-neutral-900 border border-neutral-800 focus:border-sky-500 rounded-xl pl-3.5 pr-11 text-xs font-semibold text-white outline-none"
            />
            <button
              type="button"
              onClick={() => setShowEmailPassword((prev) => !prev)}
              aria-label={showEmailPassword ? 'Hide password' : 'Show password'}
              className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-neutral-400 hover:text-white"
            >
              {showEmailPassword ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
        )}

        {emailFeedback && (
          <div
            className={`p-3 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
              emailFeedback.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                : 'bg-red-500/10 border-red-500/30 text-red-400'
            }`}
          >
            {emailFeedback.type === 'success' ? (
              <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
            ) : (
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed">{emailFeedback.text}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={emailLoading}
          className="w-full min-h-[44px] bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {emailLoading ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />}
          Confirm &amp; Update Email
        </button>
      </form>

      {/* Change Admin Password */}
      <form onSubmit={handleChangePassword} className="p-4 rounded-2xl bg-black/60 border border-neutral-800 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-1.5">
            <Lock size={14} className="text-amber-400" />
            {hasPasswordProvider ? 'Change Admin Password' : 'Set Admin Password'}
          </span>
          <button
            type="button"
            onClick={() => setShowPasswords((prev) => !prev)}
            className="text-[10px] font-bold text-neutral-400 hover:text-white flex items-center gap-1"
          >
            {showPasswords ? <EyeOff size={13} /> : <Eye size={13} />}
            {showPasswords ? 'Hide' : 'Show'}
          </button>
        </div>

        {hasPasswordProvider && (
          <input
            type={showPasswords ? 'text' : 'password'}
            value={currentPasswordForPw}
            onChange={(e) => setCurrentPasswordForPw(e.target.value)}
            placeholder="Current Password"
            autoComplete="current-password"
            className="w-full h-11 bg-neutral-900 border border-neutral-800 focus:border-amber-500 rounded-xl px-3.5 text-xs font-semibold text-white outline-none"
          />
        )}

        <input
          type={showPasswords ? 'text' : 'password'}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder="New Password (min 6 characters)"
          autoComplete="new-password"
          className="w-full h-11 bg-neutral-900 border border-neutral-800 focus:border-amber-500 rounded-xl px-3.5 text-xs font-semibold text-white outline-none"
        />

        <input
          type={showPasswords ? 'text' : 'password'}
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder="Confirm New Password"
          autoComplete="new-password"
          className="w-full h-11 bg-neutral-900 border border-neutral-800 focus:border-amber-500 rounded-xl px-3.5 text-xs font-semibold text-white outline-none"
        />

        {pwFeedback && (
          <div
            className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              pwFeedback.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                : 'bg-red-500/10 border-red-500/30 text-red-400'
            }`}
          >
            {pwFeedback.type === 'success' ? (
              <CheckCircle2 size={15} className="shrink-0" />
            ) : (
              <AlertCircle size={15} className="shrink-0" />
            )}
            <span>{pwFeedback.text}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={pwLoading}
          className="w-full min-h-[44px] bg-amber-500 hover:bg-amber-400 text-black rounded-xl text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {pwLoading ? <Loader2 size={15} className="animate-spin" /> : <Lock size={15} />}
          {hasPasswordProvider ? 'Confirm & Update Password' : 'Set Account Password'}
        </button>
      </form>
    </div>
  );
}
