import { FormEvent, useState } from 'react';
import { User } from 'firebase/auth';
import { Eye, EyeOff, KeyRound, Mail, RefreshCw } from 'lucide-react';
import {
  formatAuthErrorMessage,
  sendPasswordResetForEmail,
  signInWithEmailPassword,
} from '@/src/services/kairosAuth';

type EmailAuthMode = 'login' | 'reset';

interface EmailPasswordAuthFormProps {
  lang: 'ar' | 'de';
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
  onAuthenticated?: (user: User) => void;
}

export function EmailPasswordAuthForm({
  lang,
  busy,
  setBusy,
  onError,
  onNotice,
  onAuthenticated,
}: EmailPasswordAuthFormProps) {
  const [mode, setMode] = useState<EmailAuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const switchMode = (nextMode: EmailAuthMode) => {
    setMode(nextMode);
    onError(null);
    onNotice(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;

    onError(null);
    onNotice(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      onError(
        lang === 'ar'
          ? 'يرجى كتابة بريد إلكتروني صحيح.'
          : 'Bitte eine gültige E-Mail-Adresse eingeben.'
      );
      return;
    }

    if (mode === 'reset') {
      setBusy(true);
      try {
        await sendPasswordResetForEmail(cleanEmail);
        onNotice(
          lang === 'ar'
            ? 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني (تحقق من الوارد ومجلد Spam/Junk).'
            : 'Ein Link zum Zurücksetzen des Passworts wurde gesendet (bitte auch Spam/Junk prüfen).'
        );
      } catch (err) {
        onError(formatAuthErrorMessage(err, lang));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (password.length < 6) {
      onError(
        lang === 'ar'
          ? 'يرجى إدخال كلمة المرور أو الرقم السري (6 خانات على الأقل).'
          : 'Bitte Passwort eingeben (mind. 6 Zeichen).'
      );
      return;
    }

    setBusy(true);
    try {
      const user = await signInWithEmailPassword(cleanEmail, password);
      onAuthenticated?.(user);
    } catch (err) {
      onError(formatAuthErrorMessage(err, lang));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" noValidate>
      {mode === 'reset' && (
        <p className="text-[12px] text-[#A3ACB3] leading-relaxed text-center">
          {lang === 'ar'
            ? 'أدخل بريدك الإلكتروني وسنرسل لك رابطاً لتعيين كلمة مرور جديدة.'
            : 'Geben Sie Ihre E-Mail ein, um einen Link zum Zurücksetzen Ihres Passworts zu erhalten.'}
        </p>
      )}

      <div className="space-y-2.5">
        <div>
          <label className="block text-[11.5px] font-bold text-[#A3ACB3] mb-1">
            {lang === 'ar' ? 'البريد الإلكتروني' : 'E-Mail-Adresse'}
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-[#A3ACB3] pointer-events-none absolute top-1/2 -translate-y-1/2 start-3" />
            <input
              type="email"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="email"
              dir="ltr"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@yahoo.com"
              className="w-full h-11 ps-9 pe-3 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[13.5px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/55 focus:outline-none focus:border-[#FF8000]"
            />
          </div>
        </div>

        {mode === 'login' && (
          <div>
            <label className="block text-[11.5px] font-bold text-[#A3ACB3] mb-1">
              {lang === 'ar' ? 'الرقم السري / كلمة المرور' : 'Passwort'}
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-[#A3ACB3] pointer-events-none absolute top-1/2 -translate-y-1/2 start-3" />
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                minLength={6}
                dir="ltr"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••"
                className="w-full h-11 ps-9 pe-10 rounded-[12px] bg-[#1C2024] border border-[#262B31] text-[13.5px] text-[#F4F5F6] placeholder:text-[#A3ACB3]/55 focus:outline-none focus:border-[#FF8000]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={
                  showPassword
                    ? lang === 'ar'
                      ? 'إخفاء كلمة المرور'
                      : 'Passwort verbergen'
                    : lang === 'ar'
                      ? 'إظهار كلمة المرور'
                      : 'Passwort anzeigen'
                }
                className="w-9 h-9 rounded-[8px] text-[#A3ACB3] hover:text-[#F4F5F6] flex items-center justify-center absolute top-1/2 -translate-y-1/2 end-1"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}
      </div>

      <button
        type="submit"
        disabled={busy}
        className="w-full h-12 rounded-[12px] bg-[#FF8000] hover:bg-[#E67300] disabled:opacity-60 text-white font-display font-bold text-[14px] flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(255,128,0,0.28)] transition-colors"
      >
        {busy && <RefreshCw className="w-4 h-4 animate-spin" />}
        <span>
          {busy
            ? lang === 'ar'
              ? 'جاري الدخول...'
              : 'Wird angemeldet...'
            : mode === 'login'
              ? lang === 'ar'
                ? 'دخول'
                : 'Anmelden'
              : lang === 'ar'
                ? 'إرسال رابط إعادة التعيين'
                : 'Link zum Zurücksetzen senden'}
        </span>
      </button>

      <div className="flex items-center justify-center">
        {mode === 'reset' ? (
          <button
            type="button"
            onClick={() => switchMode('login')}
            className="text-[12px] font-semibold text-[#FF8000] hover:underline"
          >
            {lang === 'ar' ? 'العودة إلى تسجيل الدخول' : 'Zurück zur Anmeldung'}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => switchMode('reset')}
            className="text-[12px] font-semibold text-[#A3ACB3] hover:text-[#FF8000] transition-colors"
          >
            {lang === 'ar' ? 'نسيت كلمة المرور؟' : 'Passwort vergessen?'}
          </button>
        )}
      </div>
    </form>
  );
}
