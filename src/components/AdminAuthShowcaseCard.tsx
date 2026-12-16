import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Upload,
  Image as ImageIcon,
  RotateCcw,
  Save,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  useBranding,
  DEFAULT_AUTH_SHOWCASE,
  DEFAULT_BOOT_SPLASH_IMAGE,
  AuthShowcaseConfig,
} from '../context/BrandingContext';
import SafeImage from './SafeImage';
import { uploadOriginalImage } from '../utils/imageCompressor';

function compressShowcaseImage(dataUrl: string, maxLength = 220000, maxDim = 960): Promise<string> {
  return new Promise((resolve) => {
    if (!dataUrl.startsWith('data:image') || dataUrl.length <= maxLength) {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      let curMaxDim = maxDim;
      let out = dataUrl;
      for (let pass = 0; pass < 3; pass++) {
        const scale = Math.min(1, curMaxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) break;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let quality = 0.82;
        out = canvas.toDataURL('image/jpeg', quality);
        while (out.length > maxLength && quality > 0.35) {
          quality -= 0.12;
          out = canvas.toDataURL('image/jpeg', quality);
        }
        if (out.length <= maxLength) break;
        curMaxDim = Math.round(curMaxDim * 0.72);
      }
      resolve(out);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function processUploadedFile(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
  let finalUrl = await compressShowcaseImage(rawDataUrl, 150000, 960);
  try {
    const uploaded = await uploadOriginalImage(file);
    if (uploaded.startsWith('https://') || uploaded.startsWith('http://')) {
      finalUrl = uploaded;
    }
  } catch {
    // Keep compressed data URL fallback
  }
  return finalUrl;
}

export default function AdminAuthShowcaseCard() {
  const { authShowcase, updateLocalAuthShowcase } = useBranding();
  const [form, setForm] = useState<AuthShowcaseConfig>(authShowcase);
  const [saving, setSaving] = useState(false);
  const [uploadingTarget, setUploadingTarget] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const bootInputRef = useRef<HTMLInputElement>(null);
  const slideInputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    setForm(authShowcase);
  }, [authShowcase]);

  const handleUploadBootSplash = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingTarget('boot');
    setFeedback(null);
    try {
      const url = await processUploadedFile(file);
      setForm((prev) => ({ ...prev, bootSplashImageUrl: url }));
      setFeedback({ type: 'success', text: 'Splash image uploaded. Click Save Splash & Login Showcase.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to upload splash image.' });
    } finally {
      setUploadingTarget(null);
      if (bootInputRef.current) bootInputRef.current.value = '';
    }
  };

  const handleUploadSlideImage = async (index: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingTarget(`slide_${index}`);
    setFeedback(null);
    try {
      const url = await processUploadedFile(file);
      setForm((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) => (idx === index ? { ...s, image: url } : s)),
      }));
      setFeedback({ type: 'success', text: `Slide ${index + 1} image ready. Click Save to apply.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to upload slide image.' });
    } finally {
      setUploadingTarget(null);
      const inputEl = slideInputRefs.current[index];
      if (inputEl) inputEl.value = '';
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const bootImg = await compressShowcaseImage(
        (form.bootSplashImageUrl || '').trim() || DEFAULT_BOOT_SPLASH_IMAGE,
        150000,
        960
      );
      const sanitizedSlides = await Promise.all(
        form.slides.map(async (slide, idx) => {
          const def = DEFAULT_AUTH_SHOWCASE.slides[idx] || DEFAULT_AUTH_SHOWCASE.slides[0];
          const cleanImg = await compressShowcaseImage(
            (slide.image || '').trim() || def.image,
            150000,
            960
          );
          return {
            image: cleanImg,
            enTagline: slide.enTagline.trim() || def.enTagline,
            hiTagline: slide.hiTagline.trim() || def.hiTagline,
          };
        })
      );

      const nowMs = Date.now();
      const payload: AuthShowcaseConfig = {
        bootSplashEnabled: Boolean(form.bootSplashEnabled),
        bootSplashImageUrl: bootImg,
        bootSplashTagline: form.bootSplashTagline.trim() || DEFAULT_AUTH_SHOWCASE.bootSplashTagline,
        showLanguageStep: Boolean(form.showLanguageStep),
        showWelcomeShowcase: Boolean(form.showWelcomeShowcase),
        slides: sanitizedSlides,
        updatedAt: nowMs,
      };

      await setDoc(
        doc(db, 'appSettings', 'auth_showcase'),
        {
          ...payload,
          serverUpdatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setForm(payload);
      updateLocalAuthShowcase(payload);
      setFeedback({
        type: 'success',
        text: 'Boot splash & registration/login showcase updated live!',
      });
    } catch (err: any) {
      handleFirestoreError(err, OperationType.WRITE, 'appSettings/auth_showcase');
      setFeedback({ type: 'error', text: err?.message || 'Failed to save splash & login showcase.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-6 bg-neutral-900 border border-neutral-800 rounded-3xl space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black italic uppercase tracking-tight text-white">
            Splash Screen &amp; Login Showcase
          </h3>
          <p className="text-[10px] text-neutral-500 font-semibold mt-0.5">
            Manage app launch splash poster, language step, and registration/login carousel slides
          </p>
        </div>
        <Sparkles size={18} className="text-amber-400 shrink-0" />
      </div>

      {/* Screen Flow Toggles */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between p-3.5 rounded-2xl bg-black/70 border border-neutral-800">
          <div>
            <span className="text-xs font-bold text-white block">App Boot Splash Poster</span>
            <span className="text-[10px] text-neutral-500">Full-screen launch screen before entering arena</span>
          </div>
          <button
            type="button"
            onClick={() => setForm((prev) => ({ ...prev, bootSplashEnabled: !prev.bootSplashEnabled }))}
            className={`min-h-[34px] px-3 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-colors ${
              form.bootSplashEnabled
                ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                : 'bg-neutral-800 border-neutral-700 text-neutral-400'
            }`}
          >
            {form.bootSplashEnabled ? 'Active' : 'Skipped'}
          </button>
        </div>

        <div className="flex items-center justify-between p-3.5 rounded-2xl bg-black/70 border border-neutral-800">
          <div>
            <span className="text-xs font-bold text-white block">Language Selection Screen</span>
            <span className="text-[10px] text-neutral-500">Ask new users English / Hindi before login</span>
          </div>
          <button
            type="button"
            onClick={() => setForm((prev) => ({ ...prev, showLanguageStep: !prev.showLanguageStep }))}
            className={`min-h-[34px] px-3 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-colors ${
              form.showLanguageStep
                ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                : 'bg-neutral-800 border-neutral-700 text-neutral-400'
            }`}
          >
            {form.showLanguageStep ? 'Shown' : 'Skipped'}
          </button>
        </div>

        <div className="flex items-center justify-between p-3.5 rounded-2xl bg-black/70 border border-neutral-800">
          <div>
            <span className="text-xs font-bold text-white block">Welcome Onboarding Carousel</span>
            <span className="text-[10px] text-neutral-500">Hero showcase slides above Register / Login buttons</span>
          </div>
          <button
            type="button"
            onClick={() => setForm((prev) => ({ ...prev, showWelcomeShowcase: !prev.showWelcomeShowcase }))}
            className={`min-h-[34px] px-3 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-colors ${
              form.showWelcomeShowcase
                ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                : 'bg-neutral-800 border-neutral-700 text-neutral-400'
            }`}
          >
            {form.showWelcomeShowcase ? 'Shown' : 'Direct Login'}
          </button>
        </div>
      </div>

      {/* Boot Splash Image & Tagline */}
      <div className="p-4 rounded-2xl bg-black/65 border border-neutral-800 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-black uppercase tracking-widest text-amber-400">
            1. App Boot Splash Poster
          </span>
          <button
            type="button"
            onClick={() =>
              setForm((prev) => ({
                ...prev,
                bootSplashImageUrl: DEFAULT_BOOT_SPLASH_IMAGE,
                bootSplashTagline: DEFAULT_AUTH_SHOWCASE.bootSplashTagline,
              }))
            }
            className="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-[10px] font-bold text-neutral-300 flex items-center gap-1"
          >
            <RotateCcw size={11} />
            Default
          </button>
        </div>

        <div className="flex items-center gap-3">
          <div className="w-16 h-24 rounded-xl overflow-hidden bg-black border border-white/10 shrink-0">
            <SafeImage
              src={form.bootSplashImageUrl || DEFAULT_BOOT_SPLASH_IMAGE}
              alt="Boot splash preview"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="flex-1 min-w-0 space-y-2">
            <input
              ref={bootInputRef}
              type="file"
              accept="image/*"
              onChange={handleUploadBootSplash}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => bootInputRef.current?.click()}
              disabled={uploadingTarget === 'boot' || saving}
              className="w-full min-h-[40px] px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {uploadingTarget === 'boot' ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              {uploadingTarget === 'boot' ? 'Uploading...' : 'Upload Splash Poster'}
            </button>
            <input
              type="text"
              value={form.bootSplashTagline}
              onChange={(e) => setForm((prev) => ({ ...prev, bootSplashTagline: e.target.value }))}
              placeholder="Entering Arena..."
              className="w-full h-10 bg-neutral-900 border border-neutral-800 rounded-xl px-3 text-xs font-semibold text-white outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="relative">
          <ImageIcon size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-500" />
          <input
            type="text"
            value={(form.bootSplashImageUrl || '').startsWith('data:') ? '' : (form.bootSplashImageUrl || '')}
            onChange={(e) => setForm((prev) => ({ ...prev, bootSplashImageUrl: e.target.value }))}
            placeholder={(form.bootSplashImageUrl || '').startsWith('data:') ? 'Uploaded splash image ready' : 'Or paste splash image URL...'}
            className="w-full h-10 bg-neutral-900 border border-neutral-800 rounded-xl pl-9 pr-3 text-xs font-semibold text-neutral-200 outline-none focus:border-amber-500"
          />
        </div>
      </div>

      {/* Onboarding Welcome Carousel Slides */}
      <div className="space-y-3">
        <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400 ml-1 block">
          2. Registration &amp; Login Welcome Slides
        </span>
        {form.slides.map((slide, idx) => (
          <div key={idx} className="p-4 rounded-2xl bg-black/65 border border-neutral-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">Slide {idx + 1}</span>
              <button
                type="button"
                onClick={() => {
                  const def = DEFAULT_AUTH_SHOWCASE.slides[idx] || DEFAULT_AUTH_SHOWCASE.slides[0];
                  setForm((prev) => ({
                    ...prev,
                    slides: prev.slides.map((s, i) => (i === idx ? { ...def } : s)),
                  }));
                }}
                className="px-2 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-[10px] font-bold text-neutral-300 flex items-center gap-1"
              >
                <RotateCcw size={10} />
                Reset
              </button>
            </div>

            <div className="flex items-center gap-3">
              <div className="w-16 h-16 rounded-xl overflow-hidden bg-black border border-white/10 shrink-0">
                <SafeImage src={slide.image} alt={`Slide ${idx + 1}`} className="w-full h-full object-cover" />
              </div>
              <div className="flex-1 min-w-0 space-y-2">
                <input
                  ref={(el) => {
                    slideInputRefs.current[idx] = el;
                  }}
                  type="file"
                  accept="image/*"
                  onChange={(e) => handleUploadSlideImage(idx, e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => slideInputRefs.current[idx]?.click()}
                  disabled={uploadingTarget === `slide_${idx}` || saving}
                  className="w-full min-h-[38px] px-3 rounded-xl bg-purple-600/20 hover:bg-purple-600/30 border border-purple-500/35 text-purple-200 text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {uploadingTarget === `slide_${idx}` ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Upload size={13} />
                  )}
                  {uploadingTarget === `slide_${idx}` ? 'Uploading...' : `Upload Slide ${idx + 1} Image`}
                </button>
                <input
                  type="text"
                  value={slide.image.startsWith('data:') ? '' : slide.image}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      slides: prev.slides.map((s, i) => (i === idx ? { ...s, image: e.target.value } : s)),
                    }))
                  }
                  placeholder={slide.image.startsWith('data:') ? 'Uploaded slide image ready' : 'Or paste image URL'}
                  className="w-full h-9 bg-neutral-900 border border-neutral-800 rounded-xl px-3 text-[11px] font-semibold text-neutral-200 outline-none focus:border-purple-500"
                />
              </div>
            </div>

            <input
              type="text"
              value={slide.enTagline}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  slides: prev.slides.map((s, i) => (i === idx ? { ...s, enTagline: e.target.value } : s)),
                }))
              }
              placeholder="English tagline"
              className="w-full h-10 bg-neutral-900 border border-neutral-800 rounded-xl px-3 text-xs font-semibold text-white outline-none focus:border-amber-500"
            />
            <input
              type="text"
              value={slide.hiTagline}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  slides: prev.slides.map((s, i) => (i === idx ? { ...s, hiTagline: e.target.value } : s)),
                }))
              }
              placeholder="Hindi tagline"
              className="w-full h-10 bg-neutral-900 border border-neutral-800 rounded-xl px-3 text-xs font-semibold text-white outline-none focus:border-amber-500"
            />
          </div>
        ))}
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
              : 'bg-red-500/10 border-red-500/30 text-red-400'
          }`}
        >
          {feedback.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
          <span>{feedback.text}</span>
        </div>
      )}

      <button
        type="button"
        onClick={handleSave}
        disabled={saving || Boolean(uploadingTarget)}
        className="w-full min-h-[48px] bg-gradient-to-r from-amber-500 to-orange-600 hover:brightness-110 text-black rounded-2xl text-xs font-black uppercase tracking-widest shadow-lg shadow-amber-500/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-50"
      >
        {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
        Save Splash &amp; Login Showcase
      </button>
    </div>
  );
}
