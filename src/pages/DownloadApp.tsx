import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Gift,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trophy,
  Zap,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useBranding } from '../context/BrandingContext';
import { useOfficialApkRelease, formatApkSizeMb } from '../hooks/useOfficialApkRelease';
import SafeImage from '../components/SafeImage';
import { formatBalanceNumber } from '../utils/formatBalance';
import AppCurrencyBadge from '../components/AppCurrencyBadge';

function readStoredReferral(): string {
  if (typeof window === 'undefined') return '';
  try {
    const fromStorage = localStorage.getItem('sheru_esports_ref')?.trim();
    if (fromStorage) return fromStorage;
    const fromCookie = document.cookie
      .split('; ')
      .find((row) => row.startsWith('sheru_ref='))
      ?.split('=')[1];
    return fromCookie ? decodeURIComponent(fromCookie).trim() : '';
  } catch {
    return '';
  }
}

export default function DownloadAppPage() {
  const { refCode: paramRefCode } = useParams<{ refCode?: string }>();
  const [searchParams] = useSearchParams();
  const { appName, logoUrl } = useBranding();
  const { release, triggerApkDownload } = useOfficialApkRelease();

  const queryRef = (searchParams.get('ref') || searchParams.get('invite') || '').trim();
  const initialRef = (paramRefCode || queryRef || readStoredReferral()).trim();
  const [activeRef, setActiveRef] = useState<string>(initialRef);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedPageUrl, setCopiedPageUrl] = useState(false);
  const [downloadTriggered, setDownloadTriggered] = useState(false);
  const [newUserReward, setNewUserReward] = useState<number>(0);

  useEffect(() => {
    const incoming = (paramRefCode || queryRef || '').trim();
    if (incoming) {
      setActiveRef(incoming);
      try {
        localStorage.setItem('sheru_esports_ref', incoming);
        document.cookie = `sheru_ref=${encodeURIComponent(incoming)}; max-age=604800; path=/; SameSite=Lax`;
      } catch {
        // ignore storage errors
      }
    } else {
      const existing = readStoredReferral();
      if (existing) setActiveRef(existing);
    }
  }, [paramRefCode, queryRef]);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'appSettings', 'referral_support'),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as Record<string, any>;
        setNewUserReward(Number(data?.referral?.newUserReward || 0));
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, 'appSettings/referral_support');
      }
    );
    return () => unsub();
  }, []);

  const sizeLabel = formatApkSizeMb(release.apkSizeBytes);
  const appTitle = release.appName || appName || 'Sheru Esports';
  const appIconSrc = release.iconUrl || logoUrl || '/app-icon-512.png';
  const signupTarget = activeRef ? `/signup?ref=${encodeURIComponent(activeRef)}` : '/signup';
  const loginTarget = activeRef ? `/login?ref=${encodeURIComponent(activeRef)}` : '/login';

  const handleDownloadClick = () => {
    const started = triggerApkDownload();
    if (started) {
      setDownloadTriggered(true);
    }
  };

  const handleCopyCode = async () => {
    if (!activeRef) return;
    try {
      await navigator.clipboard.writeText(activeRef);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyShareUrl = async () => {
    if (typeof window === 'undefined') return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedPageUrl(true);
      setTimeout(() => setCopiedPageUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#07080d] text-zinc-100 selection:bg-amber-500/30">
      {/* Sticky Single-Row Top Header */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#07080d]/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-5 h-16 flex items-center justify-between gap-6">
          <Link to="/" className="flex items-center gap-3 shrink-0">
            <div className="w-9 h-9 rounded-xl overflow-hidden bg-zinc-900 border border-white/15 shrink-0">
              <SafeImage
                src={appIconSrc}
                alt={appTitle}
                className="w-full h-full object-cover"
              />
            </div>
            <span className="font-display text-lg font-black uppercase tracking-tight text-white whitespace-nowrap">
              {appTitle}
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-8 text-sm font-semibold text-zinc-400">
            <a
              href="#install-steps"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Install Guide
            </a>
            <a
              href="#app-features"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              App Features
            </a>
            <Link
              to={signupTarget}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Web Sign Up
            </Link>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <Link
              to={loginTarget}
              className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-bold uppercase tracking-wider text-white flex items-center justify-center whitespace-nowrap shrink-0 transition-colors"
            >
              Login
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-5 py-10 lg:py-16 space-y-16">
        {/* Hero Grid */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-6">
            {activeRef && (
              <div className="p-4 rounded-2xl bg-[#111522] border border-amber-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                    <Gift size={18} />
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-xs font-black uppercase tracking-wider text-amber-400">
                      Squad Invite Bonus Applied
                    </p>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      Invite Code{' '}
                      <span className="font-mono font-black text-white select-all">{activeRef}</span>
                      {newUserReward > 0 ? (
                        <span className="inline-flex items-center gap-1 ml-1.5 text-emerald-300 font-bold">
                          · Welcome Bonus <AppCurrencyBadge size={13} />
                          <span className="tabular-nums">{formatBalanceNumber(newUserReward)}</span>
                        </span>
                      ) : (
                        ' will apply automatically when you sign up.'
                      )}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="min-h-[40px] px-3.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                >
                  {copiedCode ? <CheckCircle2 size={14} /> : <Copy size={14} />}
                  <span>{copiedCode ? 'Copied Code' : 'Copy Code'}</span>
                </button>
              </div>
            )}

            <div className="space-y-4">
              <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-400">
                Official Android App Release
              </p>
              <h1 className="font-display text-4xl sm:text-5xl lg:text-[54px] font-black uppercase tracking-tight leading-[1.03] text-white">
                Play {appTitle} <br className="hidden sm:block" />
                <span className="text-amber-400">Full-Screen Native</span>
              </h1>
              <p className="text-xs sm:text-sm font-semibold text-zinc-400 tabular-nums">
                Version {release.versionName} (Build {release.versionCode})
                {sizeLabel ? ` · ${sizeLabel}` : ''} · Android 8.0+ · Signed Package
              </p>
              <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-xl">
                {release.releaseNotes ||
                  'Join daily custom esports tournaments, receive instant Room ID & password notifications, and withdraw winnings securely from the official native Android app — zero browser address bars.'}
              </p>
            </div>

            {downloadTriggered && (
              <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-start gap-2.5 text-xs text-emerald-200 max-w-xl">
                <CheckCircle2 size={17} className="text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Download started ({release.apkFileName}). Tap the completed{' '}
                  <span className="font-bold text-white">.apk</span> notification on your phone to install and open {appTitle}.
                </span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              {release.available ? (
                <button
                  type="button"
                  onClick={handleDownloadClick}
                  className="min-h-[54px] px-7 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-110 text-black font-display text-sm sm:text-base font-black uppercase tracking-wider flex items-center justify-center gap-2.5 shadow-xl shadow-amber-500/20 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <Download size={19} />
                  <span>
                    Download Official APK{sizeLabel ? ` (${sizeLabel})` : ''}
                  </span>
                </button>
              ) : (
                <Link
                  to={signupTarget}
                  className="min-h-[54px] px-7 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-110 text-black font-display text-sm sm:text-base font-black uppercase tracking-wider flex items-center justify-center gap-2.5 shadow-xl shadow-amber-500/20 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <Sparkles size={18} />
                  <span>Open Arena &amp; Claim Invite</span>
                </Link>
              )}

              <Link
                to={signupTarget}
                className="min-h-[54px] px-6 rounded-2xl bg-[#131826] hover:bg-[#1a2135] border border-white/15 text-white text-xs sm:text-sm font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <span>{activeRef ? 'Sign Up with Invite Code' : 'Continue on Web'}</span>
                <ExternalLink size={15} />
              </Link>
            </div>

            {!release.available && (
              <p className="text-xs text-zinc-400">
                Official Android APK build is updating right now — tap &ldquo;Open Arena &amp; Claim Invite&rdquo; to register immediately, and install the APK once pushed live.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-5 pt-2 text-xs text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={15} className="text-emerald-400" /> Verified Play-Ready Shell
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Zap size={15} className="text-amber-400" /> Instant Room Alerts
              </span>
              <button
                type="button"
                onClick={handleCopyShareUrl}
                className="inline-flex items-center gap-1.5 text-zinc-300 hover:text-amber-400 transition-colors"
              >
                {copiedPageUrl ? <CheckCircle2 size={14} className="text-emerald-400" /> : <Copy size={14} />}
                <span>{copiedPageUrl ? 'Download Link Copied' : 'Copy Download Page Link'}</span>
              </button>
            </div>
          </div>

          {/* Right Showcase Card */}
          <div className="lg:col-span-5">
            <div className="rounded-3xl bg-[#0e1320] border border-white/10 overflow-hidden shadow-2xl">
              <div className="aspect-[4/3] sm:aspect-[16/11] w-full bg-[#090d16] relative overflow-hidden">
                <SafeImage
                  src="/assets/sheru/sheru_mobile_showcase.jpg"
                  alt={`${appTitle} Official Android App`}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-5 flex items-center justify-between gap-4 border-t border-white/10">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-12 rounded-2xl overflow-hidden bg-zinc-900 border border-white/15 shrink-0">
                    <SafeImage
                      src={appIconSrc}
                      alt={appTitle}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="font-display text-base font-black text-white truncate">{appTitle}</p>
                    <p className="text-xs text-zinc-400 truncate tabular-nums">
                      {release.packageId} · v{release.versionName}
                    </p>
                  </div>
                </div>
                {release.available ? (
                  <button
                    type="button"
                    onClick={handleDownloadClick}
                    className="min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-black uppercase tracking-wider shrink-0"
                  >
                    Get APK
                  </button>
                ) : (
                  <Link
                    to={signupTarget}
                    className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold uppercase tracking-wider flex items-center shrink-0"
                  >
                    Join Web
                  </Link>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* 3-Step Install Instructions */}
        <section id="install-steps" className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-400">
                Quick Setup
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-black uppercase tracking-tight text-white mt-1">
                Install in Under 30 Seconds
              </h2>
            </div>
            <p className="text-xs text-zinc-400">
              Works on Android 8.0 and above · Chrome Custom Tabs native shell
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="p-6 rounded-2xl bg-[#0e1320] border border-white/10 space-y-2.5">
              <p className="text-xs font-black uppercase tracking-wider text-amber-400">Step 1</p>
              <h3 className="font-display text-lg font-extrabold text-white">
                Download Official APK
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Tap the Download Official APK button above to save the signed package directly to your Android phone.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-[#0e1320] border border-white/10 space-y-2.5">
              <p className="text-xs font-black uppercase tracking-wider text-amber-400">Step 2</p>
              <h3 className="font-display text-lg font-extrabold text-white">
                Allow Install Permission
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Tap the downloaded file in notifications and enable &ldquo;Install unknown apps&rdquo; for Chrome if prompted once.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-[#0e1320] border border-white/10 space-y-2.5">
              <p className="text-xs font-black uppercase tracking-wider text-amber-400">Step 3</p>
              <h3 className="font-display text-lg font-extrabold text-white">
                Launch &amp; Claim Bonus
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Open {appTitle} full-screen from your home screen.{activeRef ? ` Your invite code ${activeRef} stays active automatically.` : ' Sign in or create your squad profile in seconds.'}
              </p>
            </div>
          </div>
        </section>

        {/* Features Grid */}
        <section id="app-features" className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="p-6 rounded-2xl bg-[#0b0f19] border border-white/10 space-y-3">
            <Smartphone size={22} className="text-amber-400" />
            <h3 className="font-display text-base font-extrabold text-white">
              Real Full-Screen Android App
            </h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Verified Digital Asset Links open {appTitle} cleanly edge-to-edge without any Chrome URL bar or browser controls.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-[#0b0f19] border border-white/10 space-y-3">
            <Trophy size={22} className="text-emerald-400" />
            <h3 className="font-display text-base font-extrabold text-white">
              Daily Tournaments &amp; Room Alerts
            </h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Join BR, Clash Squad, and Lone Wolf custom rooms with instant Room ID &amp; password notifications before match start.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-[#0b0f19] border border-white/10 space-y-3">
            <ShieldCheck size={22} className="text-sky-400" />
            <h3 className="font-display text-base font-extrabold text-white">
              Protected Account &amp; Wallet
            </h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Single-tap Google login support, transparent entry fees, match winnings ledger, and fast wallet withdrawals.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 py-8 px-5 text-center text-xs text-zinc-500">
        <p>
          {appTitle} · Official Android Distribution Portal ·{' '}
          <Link to={loginTarget} className="text-zinc-300 hover:text-amber-400 transition-colors">
            Sign In
          </Link>
        </p>
      </footer>
    </div>
  );
}
