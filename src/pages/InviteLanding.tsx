import { useEffect } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import {
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  Ticket,
  Trophy,
  Zap,
  Bell,
} from 'lucide-react';
import { useBranding } from '../context/BrandingContext';
import SafeImage from '../components/SafeImage';
import { PWAInstallButton } from '../components/PWAInstallButton';

const SPLASH_ARTWORK_PATH = '/assets/aistudio/Sheru_Esports__White_Lion_Battle_Royale_c906d3ba.png';

interface InviteLandingProps {
  isLoggedIn: boolean;
}

export default function InviteLanding({ isLoggedIn }: InviteLandingProps) {
  const { refCode } = useParams<{ refCode: string }>();
  const navigate = useNavigate();
  const { appName, logoUrl } = useBranding();

  const cleanRef = refCode ? decodeURIComponent(refCode).trim() : '';

  useEffect(() => {
    if (!cleanRef) return;
    try {
      localStorage.setItem('sheru_esports_ref', cleanRef);
    } catch {
      // ignore storage errors
    }
    try {
      document.cookie = `sheru_ref=${encodeURIComponent(cleanRef)}; max-age=604800; path=/; SameSite=Lax`;
    } catch {
      // ignore cookie errors
    }
  }, [cleanRef]);

  if (isLoggedIn) {
    return <Navigate to="/home" replace />;
  }

  const signupPath = cleanRef ? `/signup?ref=${encodeURIComponent(cleanRef)}` : '/signup';

  return (
    <div className="min-h-[100dvh] bg-[#07080d] text-white relative overflow-hidden flex flex-col items-center justify-center px-4 py-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[320px] bg-[radial-gradient(ellipse_at_top,rgba(245,158,11,0.2),rgba(220,38,38,0.1)_48%,transparent_78%)]"
      />

      <div className="relative z-10 w-full max-w-md bg-[#0f131d] border border-amber-500/35 rounded-3xl overflow-hidden shadow-2xl">
        {/* Hero Artwork */}
        <div className="relative h-44 w-full overflow-hidden bg-black">
          <img
            src={SPLASH_ARTWORK_PATH}
            alt={appName}
            className="w-full h-full object-cover object-top"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0f131d] via-[#0f131d]/40 to-transparent" />
          <div className="absolute bottom-3 left-5 right-5 flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl overflow-hidden bg-[#07080d] border border-amber-400/50 shrink-0 shadow-lg">
              <SafeImage src={logoUrl} alt={appName} className="w-full h-full object-cover" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-black uppercase tracking-tight text-white truncate">
                {appName}
              </h1>
              <p className="text-[11px] font-bold text-amber-400 flex items-center gap-1">
                <ShieldCheck size={13} className="shrink-0" />
                <span>Official Competitive Esports Arena</span>
              </p>
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          {cleanRef && (
            <div className="p-3 rounded-2xl bg-purple-600/15 border border-purple-500/35 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <Ticket size={17} className="text-amber-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-wider text-purple-300">
                    Friend Invite Code Saved
                  </p>
                  <p className="text-xs font-mono font-bold text-white truncate">{cleanRef}</p>
                </div>
              </div>
              <CheckCircle2 size={17} className="text-emerald-400 shrink-0" />
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <div className="p-2.5 rounded-2xl bg-white/[0.04] border border-white/10 text-center space-y-1">
              <Trophy size={15} className="mx-auto text-amber-400" />
              <p className="text-[10px] font-bold text-zinc-200 leading-tight">Daily Rooms</p>
            </div>
            <div className="p-2.5 rounded-2xl bg-white/[0.04] border border-white/10 text-center space-y-1">
              <Zap size={15} className="mx-auto text-emerald-400" />
              <p className="text-[10px] font-bold text-zinc-200 leading-tight">Fast Payouts</p>
            </div>
            <div className="p-2.5 rounded-2xl bg-white/[0.04] border border-white/10 text-center space-y-1">
              <Bell size={15} className="mx-auto text-sky-400" />
              <p className="text-[10px] font-bold text-zinc-200 leading-tight">Live Alerts</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate(signupPath, { replace: true })}
            className="w-full min-h-[50px] px-4 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-110 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20"
          >
            <span>Sign Up &amp; Claim Bonus</span>
            <ArrowRight size={15} />
          </button>

          <PWAInstallButton />

          <button
            type="button"
            onClick={() => navigate('/login', { replace: true })}
            className="w-full min-h-[44px] px-4 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/15 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
          >
            <span>Already have an account? Log In</span>
          </button>
        </div>
      </div>
    </div>
  );
}
