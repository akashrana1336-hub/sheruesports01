import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  unlink,
  updateEmail,
  updatePassword,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { useBranding } from '../context/BrandingContext';

export default function AdminCredentialsCard() {
  const navigate = useNavigate();
  const { adminAccess, updateLocalAdminAccess } = useBranding();
  const [, setRefreshTick] = useState(0);
  const currentUser = auth.currentUser;
  const currentEmail = (currentUser?.email || adminAccess.primaryAdminEmail || '').toLowerCase();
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

    const oldEmail = (user.email || '').trim().toLowerCase();
    const cleanNextEmail = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNextEmail)) {
      setEmailFeedback({ type: 'error', text: 'Enter a valid new email address.' });
      return;
    }
    if (cleanNextEmail === oldEmail) {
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

      // Inspect existing user documents before changing admin_access
      const usersSnap = await getDocs(collection(db, 'users'));
      const targetUserDoc = usersSnap.docs.find(
        (d) => d.id !== user.uid && String(d.data()?.email || '').trim().toLowerCase() === cleanNextEmail
      );
      const staleAdminDocs = usersSnap.docs.filter((d) => d.data()?.isAdmin === true);

      let updatedSameUid = false;
      let shouldTransferOwnership = Boolean(targetUserDoc);

      if (!shouldTransferOwnership) {
        try {
          await updateEmail(user, cleanNextEmail);
          updatedSameUid = true;
        } catch (directErr: any) {
          const code = directErr?.code || '';
          if (
            code === 'auth/email-already-in-use' ||
            code === 'auth/operation-not-allowed' ||
            code === 'auth/unsupported-first-factor'
          ) {
            if (code === 'auth/email-already-in-use') {
              shouldTransferOwnership = true;
            } else {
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
              if (serverRes.ok && serverJson?.success) {
                if (hasPasswordProvider && currentPasswordForEmail) {
                  await signInWithEmailAndPassword(auth, cleanNextEmail, currentPasswordForEmail).catch(
                    () => {}
                  );
                }
                updatedSameUid = true;
              } else if (
                serverJson?.code === 'auth/email-already-in-use' ||
                serverJson?.code === 'ADMIN_IAM_UNAVAILABLE' ||
                serverJson?.code === 'auth/operation-not-allowed'
              ) {
                shouldTransferOwnership = true;
              } else {
                throw {
                  code: serverJson?.code || 'auth/operation-not-allowed',
                  message: serverJson?.error || 'Could not update Admin email.',
                };
              }
            }
          } else {
            throw directErr;
          }
        }
      }

      if (updatedSameUid) {
        const liveUser = auth.currentUser || user;
        const hasPw = liveUser.providerData?.some((p) => p?.providerId === 'password');
        const linkedGoogle = liveUser.providerData?.find((p) => p?.providerId === 'google.com');
        if (
          hasPw &&
          linkedGoogle &&
          (linkedGoogle.email || '').trim().toLowerCase() !== cleanNextEmail
        ) {
          await unlink(liveUser, 'google.com').catch(() => {});
        }
        const activeUid = auth.currentUser?.uid || user.uid;
        const nowMs = Date.now();
        const batch = writeBatch(db);
        for (const staleDoc of staleAdminDocs) {
          if (staleDoc.id !== activeUid) {
            batch.update(staleDoc.ref, { isAdmin: false });
          }
        }
        batch.set(
          doc(db, 'users', activeUid),
          { email: cleanNextEmail, isAdmin: true },
          { merge: true }
        );
        batch.set(
          doc(db, 'admins', cleanNextEmail),
          { role: 'super_admin', uid: activeUid, updatedAt: serverTimestamp() },
          { merge: true }
        );
        batch.set(
          doc(db, 'appSettings', 'admin_access'),
          {
            isCustomConfigured: true,
            primaryAdminEmail: cleanNextEmail,
            primaryAdminUid: activeUid,
            previousAdminEmail: oldEmail,
            previousAdminUid: user.uid,
            updatedAtMs: nowMs,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        await batch.commit();

        updateLocalAdminAccess({
          isCustomConfigured: true,
          primaryAdminEmail: cleanNextEmail,
          primaryAdminUid: activeUid,
          previousAdminEmail: oldEmail,
          previousAdminUid: user.uid,
          updatedAtMs: nowMs,
        });

        await auth.currentUser?.reload().catch(() => {});
        setRefreshTick((t) => t + 1);
        setEmailFeedback({
          type: 'success',
          text: `Primary Admin email updated to ${cleanNextEmail}! Admin access is now bound exclusively to ${cleanNextEmail}.`,
        });
        setNewEmail('');
        setCurrentPasswordForEmail('');
      } else if (shouldTransferOwnership) {
        const targetUid = targetUserDoc?.id || '';
        const token = await user.getIdToken(true).catch(() => '');
        if (token) {
          await fetch('/api/admin/update-credentials', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              action: 'transfer_admin',
              newEmail: cleanNextEmail,
              targetUid,
            }),
          }).catch(() => {});
        }

        const nowMs = Date.now();
        const batch = writeBatch(db);
        for (const staleDoc of staleAdminDocs) {
          if (staleDoc.id !== targetUid) {
            batch.update(staleDoc.ref, { isAdmin: false });
          }
        }
        batch.set(doc(db, 'users', user.uid), { isAdmin: false }, { merge: true });
        if (targetUid) {
          batch.set(doc(db, 'users', targetUid), { isAdmin: true }, { merge: true });
        }
        batch.set(
          doc(db, 'admins', cleanNextEmail),
          {
            role: 'super_admin',
            ...(targetUid ? { uid: targetUid } : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        batch.set(doc(db, 'appSettings', 'admin_access'), {
          isCustomConfigured: true,
          primaryAdminEmail: cleanNextEmail,
          primaryAdminUid: targetUid,
          previousAdminEmail: oldEmail,
          previousAdminUid: user.uid,
          updatedAtMs: nowMs,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();

        setEmailFeedback({
          type: 'success',
          text: `Admin access transferred to ${cleanNextEmail} and removed from ${oldEmail}. Signing out now so you can log in with ${cleanNextEmail}...`,
        });
        setNewEmail('');
        setCurrentPasswordForEmail('');

        setTimeout(async () => {
          try {
            sessionStorage.setItem('sheru_manual_logout', '1');
            sessionStorage.setItem('sheru_post_logout_step', 'login');
            sessionStorage.removeItem('sheru_google_redirect_pending');
            sessionStorage.removeItem('sheru_explicit_auth_submit');
          } catch {
            // ignore storage errors
          }
          updateLocalAdminAccess({
            isCustomConfigured: true,
            primaryAdminEmail: cleanNextEmail,
            primaryAdminUid: targetUid,
            previousAdminEmail: oldEmail,
            previousAdminUid: user.uid,
            updatedAtMs: nowMs,
          });
          try {
            await (navigator as any).credentials?.preventSilentAccess?.();
          } catch {
            // ignore browser credential API unavailability
          }
          await auth.signOut().catch(() => {});
          navigate('/login', { replace: true });
        }, 1200);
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
            Change or transfer Primary Admin email &amp; revoke old email access immediately
          </p>
        </div>
        <KeyRound size={18} className="text-red-400 shrink-0" />
      </div>

      <div className="p-3.5 rounded-2xl bg-black/70 border border-neutral-800 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-widest text-neutral-500">
            Active Primary Admin Email
          </span>
          <span className="text-[10px] font-bold text-emerald-400 flex items-center gap-1">
            <ShieldCheck size={12} />
            Single Owner Enforced
          </span>
        </div>
        <p className="text-xs font-bold text-white truncate">{currentEmail || 'Not available'}</p>
        <p className="text-[10px] text-neutral-500 leading-relaxed">
          Updating or transferring to a new email immediately removes the Admin Panel from your old email and enables full Admin access for the new email.
        </p>
      </div>

      {/* Change or Transfer Primary Admin Email */}
      <form onSubmit={handleChangeEmail} className="p-4 rounded-2xl bg-black/60 border border-neutral-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-1.5">
            <Mail size={14} className="text-sky-400" />
            Change / Transfer Admin Email
          </span>
          <span className="text-[10px] font-semibold text-sky-400">Revokes Old Email</span>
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
          Confirm &amp; Update Admin Email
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
