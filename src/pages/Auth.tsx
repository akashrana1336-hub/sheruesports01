import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  ShieldAlert,
  Send,
  Globe,
  ChevronDown,
} from 'lucide-react';
import SafeImage from '../components/SafeImage';
import { useBranding } from '../context/BrandingContext';
import { auth, db } from '../lib/firebase';
import {
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
} from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { getUserReferralCode } from '../utils/formatBalance';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  DEFAULT_ADMIN_ACCESS,
  isOwnerAdminIdentity,
  sanitizeAdminAccess,
} from '../lib/adminAccess';

interface AuthProps {
  onLogin: () => void;
  externalError?: string | null;
}

type AuthStep = 'language' | 'welcome' | 'login' | 'signup';
type AppLang = 'en' | 'hi';

const DEFAULT_USER_DATA = {
  wallet: {
    deposit: 0,
    winnings: 0,
    bonus: 0,
  },
  isKycVerified: false,
  isAdmin: false,
  stats: {
    matchesPlayed: 0,
    totalWins: 0,
    totalKills: 0,
    totalWinnings: 0,
  },
};

const COUNTRY_CODES = [
  { code: '+91', label: 'IN (+91)', digits: 10 },
  { code: '+977', label: 'NP (+977)', digits: 10 },
  { code: '+880', label: 'BD (+880)', digits: 10 },
  { code: '+971', label: 'AE (+971)', digits: 9 },
  { code: '+1', label: 'US (+1)', digits: 10 },
];

const WELCOME_SLIDES = [
  {
    image: '/assets/onboarding/slide-1.jpg',
    enTagline: 'Play Free Fire Tournaments, Win Big Rewards.',
    hiTagline: 'टूर्नामेंट खेलें और बड़े नकद इनाम जीतें।',
  },
  {
    image: '/assets/onboarding/slide-2.jpg',
    enTagline: 'Daily Custom Rooms, Live Standings & Fair Play.',
    hiTagline: 'रोज़ाना कस्टम रूम, लाइव रैंक और फेयर प्ले मैच।',
  },
  {
    image: '/assets/onboarding/slide-3.jpg',
    enTagline: 'Instant UPI Withdrawals & Referral Cash Bonus.',
    hiTagline: 'तुरंत UPI निकासी और रेफरल कैश बोनस पाएं।',
  },
];

const COPY = {
  en: {
    chooseLanguage: 'Choose Language',
    chooseLangSub: 'Select your preferred language to continue',
    continueBtn: 'CONTINUE',
    dontHaveAccount: "Don't have an account?",
    alreadyUser: 'Already a user?',
    registerBtn: 'REGISTER',
    loginBtn: 'LOGIN',
    loginTitle: 'LOGIN',
    registerTitle: 'REGISTER',
    emailLabel: 'Email Address *',
    passwordLabel: 'Password *',
    firstNameLabel: 'First Name *',
    lastNameLabel: 'Last Name *',
    usernameLabel: 'Username *',
    mobileLabel: 'Mobile Number *',
    emailShortLabel: 'Email *',
    referralLabel: 'Referral Code',
    createNewAccount: 'CREATE NEW ACCOUNT',
    signupBtn: 'SIGNUP',
    forgotPassword: 'Forgot Password?',
    resetNow: 'Reset Now',
    sendingReset: 'Sending...',
    orText: 'or',
    googleText: 'Continue with Google',
  },
  hi: {
    chooseLanguage: 'भाषा चुनें',
    chooseLangSub: 'जारी रखने के लिए अपनी पसंदीदा भाषा चुनें',
    continueBtn: 'आगे बढ़ें',
    dontHaveAccount: 'नया अकाउंट बनाना है?',
    alreadyUser: 'पहले से अकाउंट है?',
    registerBtn: 'REGISTER',
    loginBtn: 'LOGIN',
    loginTitle: 'LOGIN',
    registerTitle: 'REGISTER',
    emailLabel: 'ईमेल एड्रेस *',
    passwordLabel: 'पासवर्ड *',
    firstNameLabel: 'पहला नाम *',
    lastNameLabel: 'उपनाम *',
    usernameLabel: 'यूज़रनेम *',
    mobileLabel: 'मोबाइल नंबर *',
    emailShortLabel: 'ईमेल *',
    referralLabel: 'रेफरल कोड (वैकल्पिक)',
    createNewAccount: 'CREATE NEW ACCOUNT',
    signupBtn: 'SIGNUP',
    forgotPassword: 'पासवर्ड भूल गए?',
    resetNow: 'Reset Now',
    sendingReset: 'भेजा जा रहा है...',
    orText: 'या',
    googleText: 'Continue with Google',
  },
};

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.24 0-5.99-2.19-6.97-5.14H1.04v3.14C3.05 21.17 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.03c-.25-.74-.39-1.54-.39-2.36 0-.82.14-1.62.39-2.36V6.17H1.04C.38 7.5 0 9.01 0 11.67c0 2.66.38 4.17 1.04 5.5l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.83 1.04 6.83l3.99 3.14c.98-2.95 3.73-5.22 6.97-5.22Z"
      />
    </svg>
  );
}

function detectEmbeddedWebView(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isStandalonePwa = (() => {
    try {
      return (
        window.matchMedia?.('(display-mode: standalone)')?.matches ||
        window.matchMedia?.('(display-mode: fullscreen)')?.matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true
      );
    } catch {
      return false;
    }
  })();
  if (isStandalonePwa) return false;

  const isWvToken = /;\s*wv\)|WebView/i.test(ua);
  const isWrapperBridge = Boolean(
    (window as any).ReactNativeWebView ||
    (window as any).Android ||
    (window as any).webkit?.messageHandlers
  );
  return isWvToken || isWrapperBridge;
}

function getInitialLanguage(): AppLang {
  try {
    const saved = localStorage.getItem('sheru_esports_lang');
    if (saved === 'hi' || saved === 'en') return saved;
  } catch {
    // ignore storage errors
  }
  return 'en';
}

function getInitialStep(): AuthStep {
  if (typeof window === 'undefined') return 'welcome';
  try {
    if (sessionStorage.getItem('sheru_ip_limit_block')) return 'signup';
  } catch {
    // ignore
  }
  const params = new URLSearchParams(window.location.search);
  const inviteMatch = window.location.pathname.match(/^\/invite\/([^/]+)/i);
  if (window.location.pathname === '/signup' || Boolean(params.get('ref')?.trim()) || Boolean(inviteMatch?.[1])) {
    return 'signup';
  }
  try {
    if (
      sessionStorage.getItem('sheru_post_logout_step') === 'login' ||
      sessionStorage.getItem('sheru_google_redirect_pending') === '1'
    ) {
      return 'login';
    }
  } catch {
    // ignore
  }
  try {
    const hasChosenLang = Boolean(localStorage.getItem('sheru_esports_lang'));
    if (!hasChosenLang) return 'language';
  } catch {
    // ignore
  }
  return 'welcome';
}

export default function Auth({ onLogin, externalError }: AuthProps) {
  const { appName, logoUrl, authShowcase } = useBranding();

  const slides =
    Array.isArray(authShowcase?.slides) && authShowcase.slides.length > 0
      ? authShowcase.slides
      : WELCOME_SLIDES;
  const allowLanguageStep = authShowcase?.showLanguageStep !== false;
  const allowWelcomeShowcase = authShowcase?.showWelcomeShowcase !== false;

  const [step, setStep] = useState<AuthStep>(getInitialStep);
  const [language, setLanguage] = useState<AppLang>(getInitialLanguage);
  const [slideIdx, setSlideIdx] = useState(0);

  const [loading, setLoading] = useState(false);
  const [checkingRedirect, setCheckingRedirect] = useState(false);
  const [forgotPasswordLoading, setForgotPasswordLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isApkWebView] = useState<boolean>(() => detectEmbeddedWebView());
  const { isInstalled: isPwaInstalled, isAppMode } = usePWAInstall();
  const emailInputRef = useRef<HTMLInputElement>(null);
  const touchStartXRef = useRef<number | null>(null);
  const pendingSignOutRef = useRef<Promise<void> | null>(null);

  // Form State
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [username, setUsername] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [autoAppliedReferral, setAutoAppliedReferral] = useState(false);

  // Error State
  const [errors, setErrors] = useState<{ [key: string]: string }>({});

  // IP Multi-Account Limit & Admin Permission Request State
  const [ipBlockedInfo, setIpBlockedInfo] = useState<{
    code: string;
    message: string;
    accountCount?: number;
    maxAllowed?: number;
    ipMasked?: string;
    requestStatus?: string;
  } | null>(null);
  const [permReason, setPermReason] = useState('');
  const [permSubmitting, setPermSubmitting] = useState(false);
  const [permFeedback, setPermFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const t = COPY[language];
  const isLogin = step === 'login';

  const readReferralCookie = (): string => {
    if (typeof document === 'undefined') return '';
    const match = document.cookie
      .split('; ')
      .find((row) => row.startsWith('sheru_ref='));
    return match ? decodeURIComponent(match.split('=').slice(1).join('=')) : '';
  };

  useEffect(() => {
    try {
      const savedBlock = sessionStorage.getItem('sheru_ip_limit_block');
      if (savedBlock) {
        const parsed = JSON.parse(savedBlock);
        sessionStorage.removeItem('sheru_ip_limit_block');
        if (parsed && parsed.message) {
          setStep('signup');
          setIpBlockedInfo({
            code: parsed.code || 'IP_LIMIT_REACHED',
            message: parsed.message,
            accountCount: parsed.accountCount,
            maxAllowed: parsed.maxAllowed,
            ipMasked: parsed.ipMasked,
            requestStatus: parsed.requestStatus,
          });
          if (parsed.email) setEmail(parsed.email);
          if (parsed.username) setUsername(parsed.username);
        }
      }
    } catch {
      // ignore storage errors
    }

    const params = new URLSearchParams(window.location.search);
    const inviteMatch = window.location.pathname.match(/^\/invite\/([^/]+)/i);
    const pathRef = inviteMatch?.[1] ? decodeURIComponent(inviteMatch[1]).trim() : '';
    const urlRef = params.get('ref')?.trim() || pathRef;
    let storedRef = '';
    try {
      storedRef = localStorage.getItem('sheru_esports_ref')?.trim() || '';
    } catch {
      storedRef = '';
    }
    const savedRef = storedRef || readReferralCookie().trim();

    if (urlRef) {
      try {
        localStorage.setItem('sheru_esports_ref', urlRef);
      } catch {
        // ignore storage errors
      }
      try {
        document.cookie = `sheru_ref=${encodeURIComponent(urlRef)}; max-age=604800; path=/; SameSite=Lax`;
      } catch {
        // ignore cookie errors
      }
      setReferralCode(urlRef);
      setAutoAppliedReferral(true);
      setStep('signup');
    } else if (savedRef) {
      try {
        localStorage.setItem('sheru_esports_ref', savedRef);
      } catch {
        // ignore storage errors
      }
      setReferralCode(savedRef);
      setAutoAppliedReferral(true);
    }

    if (window.location.pathname === '/signup' || Boolean(pathRef)) {
      setStep('signup');
    }

    let hasPendingGoogleRedirect = false;
    let hasExplicitAuthSubmit = false;
    try {
      sessionStorage.removeItem('sheru_post_logout_step');
      hasPendingGoogleRedirect = sessionStorage.getItem('sheru_google_redirect_pending') === '1';
      hasExplicitAuthSubmit = sessionStorage.getItem('sheru_explicit_auth_submit') === '1';
      if (hasPendingGoogleRedirect) {
        sessionStorage.removeItem('sheru_google_redirect_pending');
      }
    } catch {
      // ignore storage errors
    }

    let cancelled = false;
    if (!isApkWebView && hasPendingGoogleRedirect) {
      setCheckingRedirect(true);
      Promise.race([
        getRedirectResult(auth),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
      ])
        .then((result) => {
          if (!cancelled && result?.user) {
            try {
              sessionStorage.removeItem('sheru_manual_logout');
              sessionStorage.setItem('sheru_explicit_auth_submit', '1');
            } catch {
              // ignore storage errors
            }
            onLogin();
          }
        })
        .catch((error: any) => {
          if (cancelled) return;
          try {
            sessionStorage.removeItem('sheru_explicit_auth_submit');
          } catch {
            // ignore storage errors
          }
          const code = error?.code || '';
          if (
            code === 'auth/missing-initial-state' ||
            code === 'auth/web-storage-unsupported' ||
            code === 'auth/no-auth-event' ||
            code === 'auth/null-user'
          ) {
            return;
          }
          console.warn('Google redirect login failed:', code || error);
          setErrors({ general: mapGoogleAuthError(error) });
        })
        .finally(() => {
          if (!cancelled) setCheckingRedirect(false);
        });
    } else if (auth.currentUser && !hasExplicitAuthSubmit) {
      // Ensure a residual Google/Firebase session never hijacks the Email or Google login screen
      try {
        (navigator as any).credentials?.preventSilentAccess?.().catch?.(() => {});
      } catch {
        // ignore
      }
      pendingSignOutRef.current = auth.signOut().catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, []);

  // Respect Admin toggles for Language & Welcome Showcase steps
  useEffect(() => {
    if (step === 'language' && !allowLanguageStep) {
      setStep(allowWelcomeShowcase ? 'welcome' : 'login');
    } else if (step === 'welcome' && !allowWelcomeShowcase) {
      setStep('login');
    }
  }, [step, allowLanguageStep, allowWelcomeShowcase]);

  // Auto-rotate welcome showcase slides
  useEffect(() => {
    if (step !== 'welcome' || slides.length <= 1) return;
    const timer = setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % slides.length);
    }, 4500);
    return () => clearInterval(timer);
  }, [step, slides.length]);

  const mapGoogleAuthError = (error: any) => {
    const code = error?.code || '';
    const rawMsg = String(error?.message || '').toLowerCase();
    if (code === 'auth/disallowed-useragent' || rawMsg.includes('disallowed_useragent')) {
      return 'Google Sign-In is blocked inside in-app browsers. Please use Email Sign In / Create Account here or open in Chrome/Safari.';
    }
    if (code === 'auth/unauthorized-domain') {
      return `Domain "${window.location.hostname}" is not authorized in Firebase Console → Authentication → Settings → Authorized domains. Use Email Sign In / Create Account right here instead.`;
    }
    if (code === 'auth/operation-not-allowed') {
      return 'Google Sign-In is disabled. Use Email Sign In / Create Account right above.';
    }
    if (code === 'auth/popup-closed-by-user') {
      return 'Google sign-in was closed before completing. You can sign in directly with Email & Password above.';
    }
    if (code === 'auth/cancelled-popup-request') {
      return 'Sign-in request was cancelled. Please try again.';
    }
    if (code === 'auth/network-request-failed') {
      return 'Network error during Google sign-in. Check your connection.';
    }
    return error?.message ? `Google login failed (${code || 'error'}): ${error.message}` : 'Google login failed.';
  };

  const validatePhone = (p: string) => p.length >= 9 && p.length <= 12 && /^\d+$/.test(p);

  const withTimeout = async <T,>(promise: Promise<T>, ms: number, errorMessage: string): Promise<T> => {
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error(errorMessage)), ms);
    });
    return Promise.race([promise, timeout]);
  };

  const getReferrerFromUrl = () => {
    const params = new URLSearchParams(window.location.search);
    let storedRef: string | undefined;
    try {
      storedRef = localStorage.getItem('sheru_esports_ref')?.trim();
    } catch {
      storedRef = undefined;
    }
    return (
      referralCode.trim() ||
      params.get('ref')?.trim() ||
      storedRef ||
      readReferralCookie().trim() ||
      null
    );
  };

  const mapAuthError = (codeOrMessage: string) => {
    switch (codeOrMessage) {
      case 'auth/email-already-in-use':
        return 'Email already registered';
      case 'auth/weak-password':
        return 'Password must be at least 6 characters';
      case 'auth/network-request-failed':
        return 'Check your internet connection';
      case 'auth/invalid-email':
        return 'Enter a valid email address';
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'Invalid email or password';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a minute and try again.';
      default:
        if (codeOrMessage && !codeOrMessage.startsWith('auth/')) {
          return codeOrMessage;
        }
        return 'Sign-in failed. Please check your internet connection and try again.';
    }
  };

  const goToStep = (nextStep: AuthStep) => {
    setStep(nextStep);
    setErrors({});
    setSuccessMsg('');
    if (nextStep === 'login' || nextStep === 'signup') {
      try {
        sessionStorage.removeItem('sheru_google_redirect_pending');
        (navigator as any).credentials?.preventSilentAccess?.().catch?.(() => {});
      } catch {
        // ignore storage errors
      }
    }
    if (nextStep !== 'signup') {
      setIpBlockedInfo(null);
    }
  };

  const handleConfirmLanguage = () => {
    try {
      localStorage.setItem('sheru_esports_lang', language);
    } catch {
      // ignore storage errors
    }
    goToStep(allowWelcomeShowcase ? 'welcome' : 'login');
  };

  const handleForgotPassword = async () => {
    setErrors({});
    setSuccessMsg('');

    if (!email) {
      setErrors({ email: 'Enter your email address first to reset password' });
      emailInputRef.current?.focus();
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      setErrors({ email: 'Invalid email format' });
      return;
    }

    setForgotPasswordLoading(true);
    try {
      await withTimeout(sendPasswordResetEmail(auth, email), 20000, 'Request timed out. Please try again.');
      setSuccessMsg('Password reset link sent to your email.');
    } catch (error: any) {
      console.error(error);
      setErrors({ email: mapAuthError(error.code || error.message) });
    } finally {
      setForgotPasswordLoading(false);
    }
  };

  const handleRequestIpPermission = async () => {
    if (permSubmitting) return;
    if (!permReason.trim() || permReason.trim().length < 4) {
      setPermFeedback({ type: 'error', text: 'Please explain why you need an extra account on this network.' });
      return;
    }
    setPermSubmitting(true);
    setPermFeedback(null);
    try {
      const res = await fetch('/api/auth/ip-guard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'request-permission',
          email: email.trim(),
          username: username.trim(),
          reason: permReason.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok) {
        setPermFeedback({
          type: 'success',
          text: json.message || 'Permission request sent to Admin! Try creating your account again after approval.',
        });
        setIpBlockedInfo((prev) => (prev ? { ...prev, requestStatus: 'pending' } : prev));
      } else {
        setPermFeedback({
          type: 'error',
          text: json.error || 'Could not submit request. Please try again.',
        });
      }
    } catch {
      setPermFeedback({ type: 'error', text: 'Network error while sending permission request.' });
    } finally {
      setPermSubmitting(false);
    }
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    setErrors({});
    setSuccessMsg('');
    setIpBlockedInfo(null);

    const newErrors: { [key: string]: string } = {};
    if (!email.trim()) newErrors.email = 'Email is required';
    if (!password) newErrors.password = 'Password is required';
    if (password && password.length < 6) newErrors.password = 'Minimum 6 characters required';

    if (!isLogin) {
      if (!firstName.trim()) newErrors.firstName = 'First name required';
      if (!lastName.trim()) newErrors.lastName = 'Last name required';
      if (!username.trim()) newErrors.username = 'Username is required';
      if (!phone) {
        newErrors.phone = 'Mobile number is required';
      } else if (countryCode === '+91' && (phone.length !== 10 || !/^\d+$/.test(phone))) {
        newErrors.phone = 'Enter a valid 10-digit mobile number';
      } else if (!validatePhone(phone)) {
        newErrors.phone = 'Enter a valid mobile number';
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setLoading(true);
    try {
      if (isLogin) {
        try {
          try {
            sessionStorage.removeItem('sheru_manual_logout');
            sessionStorage.removeItem('sheru_google_redirect_pending');
            sessionStorage.setItem('sheru_explicit_auth_submit', '1');
          } catch {
            // ignore storage errors
          }
          if (pendingSignOutRef.current) {
            await pendingSignOutRef.current;
            pendingSignOutRef.current = null;
          }
          if (auth.currentUser) {
            await auth.signOut().catch(() => {});
          }
          await withTimeout(
            signInWithEmailAndPassword(auth, email.trim(), password),
            25000,
            'Login taking too long. Check internet connection.'
          );
          onLogin();
        } catch (error: any) {
          try {
            sessionStorage.removeItem('sheru_explicit_auth_submit');
          } catch {
            // ignore storage errors
          }
          setErrors({ general: mapAuthError(error.code || error.message) });
        }
      } else {
        const cleanEmail = email.trim().toLowerCase();
        let activeAdminAccess = DEFAULT_ADMIN_ACCESS;
        try {
          const accessSnap = await getDoc(doc(db, 'appSettings', 'admin_access'));
          if (accessSnap.exists()) {
            activeAdminAccess = sanitizeAdminAccess(accessSnap.data());
          }
        } catch {
          // Ignore if unauthenticated read is restricted
        }
        const isAdminEmail = activeAdminAccess.isCustomConfigured
          ? cleanEmail === activeAdminAccess.primaryAdminEmail
          : cleanEmail === BOOTSTRAP_ADMIN_EMAIL;

        if (!isAdminEmail) {
          try {
            const checkRes = await fetch('/api/auth/ip-guard', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'check' }),
            });
            if (checkRes.ok) {
              const checkJson = await checkRes.json();
              if (checkJson.allowed === false) {
                const blockCode = checkJson.isBlocked ? 'IP_BLOCKED' : 'IP_LIMIT_REACHED';
                const blockMsg = checkJson.isBlocked
                  ? 'New account creation on this IP / device has been blocked by Admin.'
                  : `Maximum ${checkJson.maxAllowed || 2} accounts allowed per IP / mobile (${checkJson.accountCount}/${checkJson.maxAllowed || 2} used). Request Admin permission below to create another account.`;
                setIpBlockedInfo({
                  code: blockCode,
                  message: blockMsg,
                  accountCount: checkJson.accountCount,
                  maxAllowed: checkJson.maxAllowed,
                  ipMasked: checkJson.ipMasked,
                  requestStatus: checkJson.requestStatus,
                });
                setErrors({ general: blockMsg });
                setLoading(false);
                return;
              }
            }
          } catch {
            // Do not crash signup if offline check endpoint is unreachable
          }
        }

        try {
          try {
            sessionStorage.removeItem('sheru_manual_logout');
            sessionStorage.removeItem('sheru_google_redirect_pending');
            sessionStorage.setItem('sheru_explicit_auth_submit', '1');
          } catch {
            // ignore storage errors
          }
          if (pendingSignOutRef.current) {
            await pendingSignOutRef.current;
            pendingSignOutRef.current = null;
          }
          if (auth.currentUser) {
            await auth.signOut().catch(() => {});
          }
          const userCredential = await withTimeout(
            createUserWithEmailAndPassword(auth, email.trim(), password),
            25000,
            'Signup taking too long. Check internet connection.'
          );
          const firebaseUser = userCredential.user;

          let ipRegisterData: { ipMasked?: string; ipDocId?: string } = {};
          const isDynamicAdminUser = isOwnerAdminIdentity({
            uid: firebaseUser.uid,
            email: cleanEmail,
            emailVerified: firebaseUser.emailVerified,
            adminAccess: activeAdminAccess,
          });
          if (!isAdminEmail && !isDynamicAdminUser) {
            try {
              const idToken = await firebaseUser.getIdToken();
              const regRes = await fetch('/api/auth/ip-guard', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${idToken}`,
                },
                body: JSON.stringify({
                  action: 'register',
                  email: cleanEmail,
                  username: username.trim(),
                }),
              });
              const regJson = await regRes.json().catch(() => ({}));
              if (regRes.status === 403 && (regJson.code === 'IP_LIMIT_REACHED' || regJson.code === 'IP_BLOCKED')) {
                await firebaseUser.delete().catch(() => {});
                await auth.signOut().catch(() => {});
                const blockMsg = regJson.error || 'Maximum accounts per IP limit reached. Admin permission required.';
                setIpBlockedInfo({
                  code: regJson.code,
                  message: blockMsg,
                  accountCount: regJson.accountCount,
                  maxAllowed: regJson.maxAllowed,
                  ipMasked: regJson.ipMasked,
                  requestStatus: regJson.requestStatus,
                });
                setErrors({ general: blockMsg });
                setLoading(false);
                return;
              }
              if (regRes.ok) {
                ipRegisterData = {
                  ipMasked: regJson.ipMasked,
                  ipDocId: regJson.ipDocId,
                };
              }
            } catch {
              // Fail open only when server unreachable
            }
          }

          let deviceId: string | null = null;
          try {
            deviceId = localStorage.getItem('sheru_esports_device_id');
          } catch {
            deviceId = null;
          }
          if (!deviceId) {
            deviceId = Math.random().toString(36).substring(2) + Date.now().toString(36);
            try {
              localStorage.setItem('sheru_esports_device_id', deviceId);
            } catch {
              // ignore storage errors
            }
          }

          const referredBy = getReferrerFromUrl();

          try {
            await withTimeout(
              setDoc(doc(db, 'users', firebaseUser.uid), {
                firstName: firstName.trim(),
                lastName: lastName.trim(),
                fullName: `${firstName.trim()} ${lastName.trim()}`.trim(),
                username: username.trim(),
                email: email.trim(),
                countryCode,
                phone,
                referralCode: getUserReferralCode(username.trim(), firebaseUser.uid),
                ...DEFAULT_USER_DATA,
                isAdmin: isOwnerAdminIdentity({
                  uid: firebaseUser.uid,
                  email: cleanEmail,
                  emailVerified: firebaseUser.emailVerified,
                  adminAccess: activeAdminAccess,
                }),
                referredBy: referredBy || null,
                deviceId,
                registrationIp: ipRegisterData.ipMasked || '',
                lastIp: ipRegisterData.ipMasked || '',
                ipDocId: ipRegisterData.ipDocId || '',
                referralClaimed: false,
                referralPromptShown: true,
                createdAt: serverTimestamp(),
              }),
              15000,
              'Profile sync delayed.'
            );
          } catch (fsError) {
            console.warn('Firestore profile creation failed or timed out:', fsError);
            setErrors({ general: 'Profile created with warnings. Please update phone in settings later.' });
          }

          setSuccessMsg('Account created! Entering arena...');
          onLogin();
        } catch (error: any) {
          try {
            sessionStorage.removeItem('sheru_explicit_auth_submit');
          } catch {
            // ignore storage errors
          }
          setErrors({ general: mapAuthError(error.code || error.message) });
        }
      }
    } catch (err: any) {
      setErrors({ general: err.message || 'Something went wrong' });
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (isApkWebView) {
      setErrors({
        general: 'In this in-app browser, please use Email Login or Register right here (or open in Chrome/Safari for Google login).',
      });
      emailInputRef.current?.focus();
      return;
    }

    setLoading(true);
    setErrors({});
    try {
      sessionStorage.removeItem('sheru_manual_logout');
      sessionStorage.removeItem('sheru_google_redirect_pending');
      sessionStorage.setItem('sheru_explicit_auth_submit', '1');
    } catch {
      // ignore storage errors
    }
    try {
      if (pendingSignOutRef.current) {
        await pendingSignOutRef.current;
        pendingSignOutRef.current = null;
      }
      if (auth.currentUser) {
        await auth.signOut().catch(() => {});
      }
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
      onLogin();
    } catch (error: any) {
      console.warn('Google login failed:', error?.code || error);
      if (error?.code === 'auth/popup-blocked') {
        const inIframe = (() => {
          try {
            return window.self !== window.top;
          } catch {
            return true;
          }
        })();
        if (inIframe) {
          try {
            sessionStorage.removeItem('sheru_explicit_auth_submit');
          } catch {
            // ignore storage errors
          }
          setErrors({
            general: 'Popup was blocked in preview mode. Please allow popups or open the app link directly in Chrome.',
          });
        } else {
          try {
            const provider = new GoogleAuthProvider();
            provider.setCustomParameters({ prompt: 'select_account' });
            try {
              sessionStorage.setItem('sheru_google_redirect_pending', '1');
              sessionStorage.setItem('sheru_explicit_auth_submit', '1');
            } catch {
              // ignore storage errors
            }
            await signInWithRedirect(auth, provider);
            return;
          } catch (redirectError: any) {
            try {
              sessionStorage.removeItem('sheru_google_redirect_pending');
              sessionStorage.removeItem('sheru_explicit_auth_submit');
            } catch {
              // ignore storage errors
            }
            setErrors({ general: mapGoogleAuthError(redirectError) });
          }
        }
      } else {
        try {
          sessionStorage.removeItem('sheru_explicit_auth_submit');
        } catch {
          // ignore storage errors
        }
        setErrors({ general: mapGoogleAuthError(error) });
      }
    } finally {
      setLoading(false);
    }
  };

  // Screen 1: Choose Language
  if (step === 'language') {
    return (
      <div className="min-h-[100dvh] bg-[#07080d] text-white flex flex-col">
        {/* Top Bar Header */}
        <header className="h-14 shrink-0 bg-[#0d111a] border-b border-amber-500/20 px-4 flex items-center justify-center relative">
          <h1 className="font-display text-base font-bold tracking-wide text-white">
            {t.chooseLanguage}
          </h1>
        </header>

        {/* Body */}
        <div className="flex-1 px-4 pt-6 pb-28 max-w-md w-full mx-auto flex flex-col">
          <p className="text-xs text-zinc-400 mb-4">{t.chooseLangSub}</p>

          <div className="space-y-3" role="radiogroup" aria-label={t.chooseLanguage}>
            {[
              { id: 'en' as AppLang, label: 'English', native: 'Default Arena Language' },
              { id: 'hi' as AppLang, label: 'हिन्दी / Hinglish', native: 'Hindi Interface Labels' },
            ].map((item) => {
              const selected = language === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setLanguage(item.id)}
                  className={`w-full min-h-[60px] px-4 py-3 rounded-xl border text-left flex items-center gap-3.5 transition-all ${
                    selected
                      ? 'bg-[#121724] border-amber-500 shadow-[0_0_0_1px_rgba(245,158,11,0.28)]'
                      : 'bg-[#0b0e17] border-white/10 hover:border-white/25'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                      selected ? 'border-amber-400' : 'border-zinc-500'
                    }`}
                  >
                    {selected && <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-white">{item.label}</div>
                    <div className="text-[11px] text-zinc-400">{item.native}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sticky Bottom Continue CTA */}
        <div className="sticky bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-[#07080d] via-[#07080d] to-transparent">
          <div className="max-w-md mx-auto">
            <button
              type="button"
              onClick={handleConfirmLanguage}
              className="w-full h-12 rounded-xl bg-gradient-to-r from-red-600 via-red-600 to-amber-600 hover:brightness-110 text-white font-display font-extrabold text-sm tracking-wider uppercase shadow-[0_8px_24px_rgba(220,38,38,0.3)] active:scale-[0.98] transition-all whitespace-nowrap"
            >
              {t.continueBtn}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Screen 2: Onboarding Hero Showcase
  if (step === 'welcome') {
    const safeSlideIndex = slides.length > 0 ? slideIdx % slides.length : 0;
    const activeSlide = slides[safeSlideIndex] || WELCOME_SLIDES[0];
    return (
      <div
        className="min-h-[100dvh] bg-[#07080d] text-white flex flex-col justify-between overflow-hidden relative"
        onTouchStart={(e) => {
          touchStartXRef.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          if (touchStartXRef.current === null) return;
          const delta = (e.changedTouches[0]?.clientX ?? touchStartXRef.current) - touchStartXRef.current;
          touchStartXRef.current = null;
          if (delta < -40) {
            setSlideIdx((prev) => (prev + 1) % slides.length);
          } else if (delta > 40) {
            setSlideIdx((prev) => (prev - 1 + slides.length) % slides.length);
          }
        }}
      >
        {/* Hero Visual Area */}
        <div className="relative flex-1 flex flex-col items-center justify-between pt-4 pb-6 px-5 min-h-[500px]">
          {/* Slide Artwork Backdrop */}
          <AnimatePresence mode="wait">
            <motion.div
              key={slideIdx}
              initial={{ opacity: 0.35 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0.35 }}
              transition={{ duration: 0.35 }}
              className="absolute inset-0 pointer-events-none"
            >
              <img
                src={activeSlide.image}
                alt={appName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover object-bottom"
              />
              {/* Top & bottom dark scrim for crisp contrast */}
              <div className="absolute inset-0 bg-gradient-to-b from-[#07080d] via-[#07080d]/55 to-transparent h-[55%]" />
              <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#07080d] to-transparent" />
            </motion.div>
          </AnimatePresence>

          {/* Top utility row */}
          <div className="relative z-10 w-full flex items-center justify-end">
            <button
              type="button"
              onClick={() => goToStep('language')}
              aria-label="Change language"
              className="min-h-[40px] px-3 rounded-lg bg-[#0d111a]/80 backdrop-blur-md border border-white/10 text-xs font-semibold text-zinc-200 hover:border-amber-500/50 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Globe size={14} className="text-amber-400" />
              <span>{language === 'hi' ? 'हिन्दी' : 'English'}</span>
            </button>
          </div>

          {/* Center-Top Brand Crest + Tagline */}
          <div className="relative z-10 flex flex-col items-center text-center mt-1 mb-auto">
            <div className="relative mb-3.5">
              <div className="absolute -inset-2 rounded-3xl bg-gradient-to-tr from-red-600/35 via-amber-500/25 to-red-600/35 blur-md opacity-85" />
              <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-[#0e1118]/95 border border-amber-500/45 p-1.5 shadow-[0_14px_34px_rgba(0,0,0,0.75)] flex items-center justify-center overflow-hidden">
                <SafeImage
                  src={logoUrl}
                  alt={appName}
                  className="w-full h-full object-contain rounded-xl"
                />
              </div>
            </div>

            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white drop-shadow-[0_4px_12px_rgba(0,0,0,0.85)]">
              {appName}
            </h1>
            <p className="text-sm sm:text-base font-medium text-zinc-100 max-w-[290px] text-balance mt-1.5 leading-snug drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
              {language === 'hi' ? activeSlide.hiTagline : activeSlide.enTagline}
            </p>
          </div>
        </div>

        {/* Bottom Dock: Slide Dots + Register / Login Actions */}
        <div className="relative z-20 bg-[#0d111a] border-t border-white/10 px-5 pt-3.5 pb-5 shadow-[0_-12px_36px_rgba(0,0,0,0.6)]">
          {/* Carousel Dots */}
          <div className="flex items-center gap-2 mb-3.5">
            {slides.map((_, idx) => {
              const active = idx === safeSlideIndex;
              return (
                <button
                  key={idx}
                  type="button"
                  aria-label={`Slide ${idx + 1}`}
                  onClick={() => setSlideIdx(idx)}
                  className="py-1.5 flex items-center"
                >
                  <span
                    className={`block h-1 rounded-full transition-all duration-200 ${
                      active ? 'w-5 bg-amber-400' : 'w-2 bg-zinc-600 hover:bg-zinc-400'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col items-start">
              <span className="text-xs text-zinc-400">{t.dontHaveAccount}</span>
              <button
                type="button"
                onClick={() => goToStep('signup')}
                className="min-h-[44px] pr-3 flex items-center font-display text-base font-extrabold tracking-wider uppercase text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0"
              >
                {t.registerBtn}
              </button>
            </div>

            <div className="flex flex-col items-end">
              <span className="text-xs text-zinc-400">{t.alreadyUser}</span>
              <button
                type="button"
                onClick={() => goToStep('login')}
                className="min-h-[44px] pl-3 flex items-center justify-end font-display text-base font-extrabold tracking-wider uppercase text-white hover:text-amber-300 transition-colors whitespace-nowrap shrink-0"
              >
                {t.loginBtn}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Screens 3 & 4: LOGIN & REGISTER
  return (
    <div className="min-h-[100dvh] bg-[#07080d] text-white flex flex-col">
      {/* Top Bar Header */}
      <header className="sticky top-0 z-30 h-14 shrink-0 bg-[#0d111a]/95 backdrop-blur-md border-b border-amber-500/20 px-2 flex items-center justify-between">
        {allowWelcomeShowcase || allowLanguageStep ? (
          <button
            type="button"
            onClick={() => goToStep(allowWelcomeShowcase ? 'welcome' : 'language')}
            aria-label="Back to welcome"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-zinc-300 hover:text-white transition-colors rounded-xl"
          >
            <ArrowLeft size={20} />
          </button>
        ) : (
          <div className="w-11 shrink-0" />
        )}

        <h1 className="font-display text-base font-extrabold tracking-wider uppercase text-white">
          {isLogin ? t.loginTitle : t.registerTitle}
        </h1>

        <div className="w-11 shrink-0 flex items-center justify-end pr-2">
          <div key={logoUrl} className="w-8 h-8 rounded-lg bg-[#141926] border border-amber-500/30 p-0.5 overflow-hidden">
            <SafeImage src={logoUrl} alt={appName} className="w-full h-full object-contain rounded" />
          </div>
        </div>
      </header>

      {/* Scrollable Form Container */}
      <div className="flex-1 px-5 pt-5 pb-8 max-w-md w-full mx-auto flex flex-col">
        {/* Brand Identity Lockup (Always reflects Admin App Icon & App Name) */}
        <div className="flex flex-col items-center text-center mb-6">
          <div key={`auth-hero-${logoUrl}`} className="w-16 h-16 rounded-2xl bg-[#111622] border border-amber-500/35 p-1.5 shadow-[0_10px_28px_rgba(0,0,0,0.55)] overflow-hidden mb-2.5">
            <SafeImage
              src={logoUrl}
              alt={appName}
              className="w-full h-full object-contain rounded-xl"
            />
          </div>
          <h2 className="font-display text-lg font-extrabold tracking-tight text-white">
            {appName}
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            {isLogin
              ? 'Sign in with your player email and password'
              : 'Create your account to enter daily tournaments'}
          </p>
        </div>

        {/* Global Error / Success Feedback */}
        {(errors.general || externalError) && !ipBlockedInfo && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-5 p-3.5 bg-red-500/10 border border-red-500/30 rounded-xl flex items-start gap-2.5 text-red-300 text-xs font-medium"
          >
            <AlertCircle size={16} className="shrink-0 text-red-400 mt-0.5" />
            <span>{errors.general || externalError}</span>
          </motion.div>
        )}

        {ipBlockedInfo && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-5 p-4 bg-red-500/10 border border-red-500/35 rounded-2xl space-y-3"
          >
            <div className="flex items-start gap-2.5 text-red-200 text-xs font-medium">
              <ShieldAlert size={18} className="shrink-0 text-amber-400 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-white">
                  {ipBlockedInfo.code === 'IP_BLOCKED'
                    ? 'Registration Blocked on This Network'
                    : `IP Account Limit Reached (${ipBlockedInfo.accountCount ?? 2}/${ipBlockedInfo.maxAllowed ?? 2})`}
                </p>
                <p className="text-red-200/90 leading-relaxed">{ipBlockedInfo.message}</p>
              </div>
            </div>

            {ipBlockedInfo.code !== 'IP_BLOCKED' && (
              <div className="pt-2 border-t border-white/10 space-y-2.5">
                {ipBlockedInfo.requestStatus === 'pending' ? (
                  <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-200 flex items-center gap-2">
                    <CheckCircle2 size={15} className="text-amber-400 shrink-0" />
                    <span>
                      Request already sent to Admin for this IP ({ipBlockedInfo.ipMasked || 'current network'}). Wait for approval, then try signing up again.
                    </span>
                  </div>
                ) : (
                  <>
                    <label htmlFor="ip-perm-reason" className="block text-[11px] font-bold text-amber-300">
                      Need 3+ accounts on this Wi-Fi / phone? Request Admin Permission:
                    </label>
                    <textarea
                      id="ip-perm-reason"
                      rows={2}
                      value={permReason}
                      onChange={(e) => setPermReason(e.target.value)}
                      placeholder="Example: Shared home Wi-Fi or brother plays on same device"
                      className="w-full bg-[#090c12] border border-white/15 focus:border-amber-500/70 rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-500 outline-hidden resize-none"
                    />
                    {permFeedback && (
                      <div
                        className={`p-2.5 rounded-xl text-[11px] font-medium flex items-center gap-2 ${
                          permFeedback.type === 'success'
                            ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'
                            : 'bg-red-500/15 border border-red-500/30 text-red-300'
                        }`}
                      >
                        {permFeedback.type === 'success' ? (
                          <CheckCircle2 size={14} className="shrink-0" />
                        ) : (
                          <AlertCircle size={14} className="shrink-0" />
                        )}
                        <span>{permFeedback.text}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handleRequestIpPermission}
                      disabled={permSubmitting}
                      className="w-full min-h-[42px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                      <Send size={14} />
                      <span>{permSubmitting ? 'Sending Request...' : 'Request Admin Permission'}</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </motion.div>
        )}

        {successMsg && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-5 p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl flex items-center gap-2.5 text-emerald-300 text-xs font-medium"
          >
            <CheckCircle2 size={16} className="shrink-0 text-emerald-400" />
            <span>{successMsg}</span>
          </motion.div>
        )}

        {checkingRedirect && (
          <div className="mb-5 p-3.5 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center gap-2.5 text-amber-300 text-xs font-medium">
            <div className="w-4 h-4 border-2 border-amber-400/30 border-t-amber-400 rounded-full animate-spin shrink-0" />
            <span>Completing your sign-in...</span>
          </div>
        )}

        <form onSubmit={handleAuth} className="space-y-4">
          {isLogin ? (
            <div className="space-y-5">
              <div>
                <input
                  ref={emailInputRef}
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t.emailLabel}
                  aria-label={t.emailLabel}
                  className={`w-full h-12 bg-transparent border-b text-sm text-white placeholder:text-zinc-400 transition-colors focus:outline-hidden px-1 ${
                    errors.email
                      ? 'border-red-500 focus:border-red-400'
                      : 'border-white/20 focus:border-amber-500'
                  }`}
                />
                {errors.email && <p className="mt-1.5 text-xs font-medium text-red-400">{errors.email}</p>}
              </div>

              <div>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t.passwordLabel}
                    aria-label={t.passwordLabel}
                    className={`w-full h-12 bg-transparent border-b text-sm text-white placeholder:text-zinc-400 transition-colors focus:outline-hidden pl-1 pr-12 ${
                      errors.password
                        ? 'border-red-500 focus:border-red-400'
                        : 'border-white/20 focus:border-amber-500'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-zinc-400 hover:text-amber-400 transition-colors"
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {errors.password && <p className="mt-1.5 text-xs font-medium text-red-400">{errors.password}</p>}
              </div>

              <div className="pt-2 space-y-3">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-12 bg-gradient-to-r from-red-600 via-red-600 to-amber-600 hover:brightness-110 text-white font-display font-extrabold text-sm tracking-wider uppercase rounded-xl shadow-[0_8px_24px_rgba(220,38,38,0.28)] flex items-center justify-center gap-2 active:scale-[0.98] transition-all disabled:opacity-50"
                >
                  {loading ? (
                    <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <span>{t.loginBtn}</span>
                      <ArrowRight size={16} />
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => goToStep('signup')}
                  className="w-full h-12 bg-[#141926] hover:bg-[#1a2132] border border-amber-500/35 text-amber-300 font-display font-extrabold text-sm tracking-wider uppercase rounded-xl flex items-center justify-center active:scale-[0.98] transition-all disabled:opacity-50"
                >
                  {t.createNewAccount}
                </button>
              </div>

              <div className="text-center pt-1">
                <span className="text-xs text-zinc-400">{t.forgotPassword} </span>
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={forgotPasswordLoading || loading}
                  className="text-xs font-bold text-amber-400 hover:text-amber-300 transition-colors disabled:opacity-50 min-h-[36px] inline-flex items-center"
                >
                  {forgotPasswordLoading ? t.sendingReset : t.resetNow}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* First Name & Last Name row */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <input
                    id="signup-first-name"
                    type="text"
                    autoComplete="given-name"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder={t.firstNameLabel}
                    aria-label={t.firstNameLabel}
                    className={`w-full h-12 bg-transparent border-b text-sm text-white placeholder:text-zinc-400 transition-colors focus:outline-hidden px-1 ${
                      errors.firstName
                        ? 'border-red-500 focus:border-red-400'
                        : 'border-white/20 focus:border-amber-500'
                    }`}
                  />
                  {errors.firstName && <p className="mt-1 text-xs font-medium text-red-400">{errors.firstName}</p>}
                </div>
                <div>
                  <input
                    id="signup-last-name"
                    type="text"
                    autoComplete="family-name"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder={t.lastNameLabel}
                    aria-label={t.lastNameLabel}
                    className={`w-full h-12 bg-transparent border-b text-sm text-white placeholder:text-zinc-400 transition-colors focus:outline-hidden px-1 ${
                      errors.lastName
                        ? 'border-red-500 focus:border-red-400'
                        : 'border-white/20 focus:border-amber-500'
                    }`}
                  />
                  {errors.lastName && <p className="mt-1 text-xs font-medium text-red-400">{errors.lastName}</p>}
                </div>
              </div>

              {/* Username */}
              <div>
                <input
                  id="signup-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={t.usernameLabel}
                  aria-label={t.usernameLabel}
                  className={`w-full h-12 bg-transparent border-b text-sm text-white placeholder:text-zinc-400 transition-colors focus:outline-hidden px-1 ${
                    errors.username
                      ? 'border-red-500 focus:border-red-400'
                      : 'border-white/20 focus:border-amber-500'
                  }`}
                />
                {errors.username && <p className="mt-1 text-xs font-medium text-red-400">{errors.username}</p>}
              </div>

              {/* Country Code + Mobile Number */}
              <div>
                <div className="flex items-end gap-3">
                  <div className="relative w-24 shrink-0">
                    <select
                      aria-label="Country code"
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value)}
                      className="w-full h-12 bg-transparent border-b border-white/20 focus:border-amber-500 text-sm text-zinc-200 focus:outline-hidden appearance-none pr-6 pl-1 tabular-nums"
                    >
                      {COUNTRY_CODES.map((c) => (
                        <option key={c.code} value={c.code} className="bg-[#0f131d] text-white">
                          {c.code}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={14}
                      className="absolute right-1 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <input
                      id="signup-phone"
                      type="tel"
                      autoComplete="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 12))}
                      placeholder={t.mobileLabel}
                      aria-label={t.mobileLabel}
                      className={`w-full h-12 bg-transparent border-b text-sm text-white placeholder:text-zinc-400 transition-colors focus:outline-hidden px-1 tabular-nums ${
                        errors.phone
                          ? 'border-red-500 focus:border-red-400'
                          : 'border-white/20 focus:border-amber-500'
                      }`}
                    />
                  </div>
                </div>
                {errors.phone && <p className="mt-1 text-xs font-medium text-red-400">{errors.phone}</p>}
              </div>

              {/* Email */}
              <div>
                <input
                  id="signup-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t.emailShortLabel}
                  aria-label={t.emailShortLabel}
                  className={`w-full h-12 bg-transparent border-b text-sm text-white placeholder:text-zinc-400 transition-colors focus:outline-hidden px-1 ${
                    errors.email
                      ? 'border-red-500 focus:border-red-400'
                      : 'border-white/20 focus:border-amber-500'
                  }`}
                />
                {errors.email && <p className="mt-1 text-xs font-medium text-red-400">{errors.email}</p>}
              </div>

              {/* Referral Code */}
              <div>
                <input
                  id="signup-referral"
                  type="text"
                  value={referralCode}
                  onChange={(e) => {
                    const val = e.target.value;
                    setReferralCode(val);
                    setAutoAppliedReferral(false);
                    try {
                      if (val.trim()) {
                        localStorage.setItem('sheru_esports_ref', val.trim());
                      } else {
                        localStorage.removeItem('sheru_esports_ref');
                      }
                    } catch {
                      // ignore storage errors
                    }
                  }}
                  placeholder={t.referralLabel}
                  aria-label={t.referralLabel}
                  className="w-full h-12 bg-transparent border-b border-white/20 focus:border-amber-500 text-sm text-white placeholder:text-zinc-400 transition-colors focus:outline-hidden px-1"
                />
                {autoAppliedReferral && referralCode.trim() && (
                  <p className="mt-1.5 text-[11px] font-medium text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 size={12} className="shrink-0" />
                    <span>Invite code {referralCode.trim()} applied automatically.</span>
                  </p>
                )}
              </div>

              {/* Password */}
              <div>
                <div className="relative">
                  <input
                    id="signup-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t.passwordLabel}
                    aria-label={t.passwordLabel}
                    className={`w-full h-12 bg-transparent border-b text-sm text-white placeholder:text-zinc-400 transition-colors focus:outline-hidden pl-1 pr-12 ${
                      errors.password
                        ? 'border-red-500 focus:border-red-400'
                        : 'border-white/20 focus:border-amber-500'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-zinc-400 hover:text-amber-400 transition-colors"
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {errors.password && <p className="mt-1 text-xs font-medium text-red-400">{errors.password}</p>}
              </div>

              <div className="pt-3 space-y-3">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-12 bg-gradient-to-r from-red-600 via-red-600 to-amber-600 hover:brightness-110 text-white font-display font-extrabold text-sm tracking-wider uppercase rounded-xl shadow-[0_8px_24px_rgba(220,38,38,0.28)] flex items-center justify-center gap-2 active:scale-[0.98] transition-all disabled:opacity-50"
                >
                  {loading ? (
                    <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <span>{t.signupBtn}</span>
                  )}
                </button>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => goToStep('login')}
                  className="w-full h-12 bg-[#141926] hover:bg-[#1a2132] border border-amber-500/35 text-amber-300 font-display font-extrabold text-sm tracking-wider uppercase rounded-xl flex items-center justify-center active:scale-[0.98] transition-all disabled:opacity-50"
                >
                  {t.loginBtn}
                </button>
              </div>
            </div>
          )}
        </form>

        {!isApkWebView ? (
          <>
            <div className="flex items-center gap-3 my-5">
              <div className="h-px flex-1 bg-white/10" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{t.orText}</span>
              <div className="h-px flex-1 bg-white/10" />
            </div>

            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={loading || checkingRedirect}
              className="w-full h-12 bg-white hover:bg-zinc-100 text-zinc-900 font-semibold text-sm rounded-xl shadow-sm flex items-center justify-center gap-2.5 active:scale-[0.98] transition-all disabled:opacity-50"
            >
              <GoogleMark />
              <span>{loading ? 'Connecting...' : t.googleText}</span>
            </button>
          </>
        ) : (
          <div className="mt-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-200/90 text-center leading-relaxed">
            Fast In-App Access: Sign in or create your account right here — no external browser screens needed.
          </div>
        )}

        {!isApkWebView && !isPwaInstalled && !isAppMode && (
          <div className="mt-4" data-web-only="true">
            <PWAInstallButton />
          </div>
        )}

        <p className="text-center text-zinc-500 text-[11px] mt-5 px-4">
          By continuing, you agree to {appName}&apos;s{' '}
          <span className="text-zinc-300">Terms of Service</span> and{' '}
          <span className="text-zinc-300">Fair Play Policy</span>.
        </p>
      </div>
    </div>
  );
}
