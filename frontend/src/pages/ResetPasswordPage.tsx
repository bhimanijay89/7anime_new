import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
} from 'lucide-react';
import { useApp } from '@/src/context/AppContext';
import { emailAuth } from '@/src/services/emailAuth';
import { getSupabaseSession } from '@/src/services/supabase';
import { isTurnstileEnabled } from '@/src/services/turnstile';
import { TurnstileWidget } from '@/src/components/auth/TurnstileWidget';
import { Logo } from '@/src/components/common/Logo';

type PageStage = 'checking' | 'ready' | 'invalid' | 'request_sent' | 'updated';

export const ResetPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    authInitializing,
    passwordRecoveryActive,
    recoveryError,
    clearPasswordRecovery,
    clearRecoveryError,
    setAuthOpen,
    showToast,
  } = useApp();

  const [stage, setStage] = useState<PageStage>('checking');
  const [hasRecoverySession, setHasRecoverySession] = useState(false);

  // Set new password state
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Request new reset link state (when arriving invalid/expired or unauthenticated)
  const [requestEmail, setRequestEmail] = useState('');
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetSignal, setCaptchaResetSignal] = useState(0);

  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const captchaEnabled = isTurnstileEnabled();

  useEffect(() => {
    let alive = true;
    if (authInitializing) {
      return;
    }

    const checkSession = async () => {
      if (recoveryError) {
        await Promise.resolve();
        if (!alive) return;
        setHasRecoverySession(false);
        setErrorMessage(recoveryError);
        setStage('invalid');
        return;
      }

      const session = await getSupabaseSession().catch(() => null);
      if (!alive) return;
      if (passwordRecoveryActive && session?.access_token) {
        setHasRecoverySession(true);
        setErrorMessage(null);
        setStage('ready');
        return;
      }

      setHasRecoverySession(false);
      setErrorMessage(
        'This password reset link is invalid, expired, or has already been used. Request a new reset email below.'
      );
      setStage('invalid');
    };

    void checkSession();
    return () => {
      alive = false;
    };
  }, [authInitializing, passwordRecoveryActive, recoveryError]);

  const handleUpdateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasRecoverySession) {
      setErrorMessage('A valid recovery session is required. Please request a new reset link.');
      setStage('invalid');
      return;
    }

    setErrorMessage(null);
    setInfoMessage(null);
    setBusy(true);
    try {
      const result = await emailAuth.updatePassword(password, confirmPassword);
      if (!result.ok) {
        setErrorMessage(result.error);
        return;
      }
      clearPasswordRecovery();
      clearRecoveryError();
      setHasRecoverySession(false);
      setPassword('');
      setConfirmPassword('');
      setInfoMessage('Your password has been updated. You can now continue or sign in with your new password.');
      setStage('updated');
      showToast('Password updated successfully');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestNewLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    if (captchaEnabled && !captchaToken) {
      setErrorMessage('Please complete the security verification before requesting a reset link.');
      return;
    }

    setBusy(true);
    try {
      const redirectTo =
        typeof window !== 'undefined' && window.location.origin
          ? `${window.location.origin}/reset-password`
          : undefined;
      const result = await emailAuth.requestPasswordReset(
        requestEmail,
        redirectTo,
        captchaToken || undefined
      );
      if (!result.ok) {
        setErrorMessage(result.error);
        return;
      }
      clearRecoveryError();
      setInfoMessage(result.message);
      setStage('request_sent');
    } finally {
      setBusy(false);
      setCaptchaToken(null);
      setCaptchaResetSignal((n) => n + 1);
    }
  };

  return (
    <div
      className="page-shell"
      style={{
        minHeight: 'calc(100vh - 140px)',
        display: 'grid',
        placeItems: 'center',
        padding: '32px 16px',
      }}
    >
      <div
        style={{
          width: 'min(460px, 100%)',
          padding: '28px 26px',
          background: '#0d0f17',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          borderRadius: 22,
          boxShadow: '0 24px 70px rgba(0, 0, 0, 0.72)',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <div style={{ display: 'inline-flex', justifyContent: 'center', marginBottom: 14 }}>
            <Logo variant="full" size="md" />
          </div>
          <div
            style={{
              width: 48,
              height: 48,
              margin: '0 auto 12px',
              borderRadius: '50%',
              background: 'rgba(96, 165, 250, 0.14)',
              border: '1px solid rgba(96, 165, 250, 0.3)',
              color: '#60a5fa',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            {stage === 'updated' || stage === 'request_sent' ? (
              <CheckCircle2 size={22} />
            ) : stage === 'checking' ? (
              <Loader2 size={22} className="animate-spin" />
            ) : (
              <KeyRound size={22} />
            )}
          </div>
          <h1 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 700, color: '#ffffff' }}>
            {stage === 'checking' && 'Verifying reset link'}
            {stage === 'ready' && 'Set a new password'}
            {stage === 'invalid' && 'Reset link unavailable'}
            {stage === 'request_sent' && 'Check your email'}
            {stage === 'updated' && 'Password updated'}
          </h1>
          <p style={{ margin: 0, fontSize: 13.5, color: 'rgba(255, 255, 255, 0.62)', lineHeight: 1.5 }}>
            {stage === 'checking' && 'Validating your secure recovery session with 7Anime.'}
            {stage === 'ready' && 'Choose a strong password of at least 8 characters for your account.'}
            {stage === 'invalid' && 'Request a fresh password reset link below or return to sign in.'}
            {stage === 'request_sent' && 'Use the link in your email inbox within the expiry window to set your password.'}
            {stage === 'updated' && 'Your 7Anime password has been changed successfully.'}
          </p>
        </div>

        {errorMessage && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              padding: '11px 14px',
              borderRadius: 12,
              background: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: '#fca5a5',
              fontSize: 12.5,
              lineHeight: 1.45,
              marginBottom: 16,
            }}
          >
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{errorMessage}</span>
          </div>
        )}

        {infoMessage && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              padding: '11px 14px',
              borderRadius: 12,
              background: 'rgba(59, 130, 246, 0.12)',
              border: '1px solid rgba(59, 130, 246, 0.3)',
              color: '#93c5fd',
              fontSize: 12.5,
              lineHeight: 1.45,
              marginBottom: 16,
            }}
          >
            <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{infoMessage}</span>
          </div>
        )}

        {stage === 'checking' && (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '18px 0' }}>
            <Loader2 size={24} className="animate-spin" style={{ color: '#93c5fd' }} />
          </div>
        )}

        {stage === 'ready' && (
          <form onSubmit={handleUpdateSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label
                htmlFor="reset-new-password"
                style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'rgba(255, 255, 255, 0.78)', marginBottom: 6 }}
              >
                New Password (min. 8 characters)
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  id="reset-new-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="ytdlg-field"
                  disabled={busy}
                  style={{ paddingRight: 38 }}
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((p) => !p)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  style={{
                    position: 'absolute',
                    right: 10,
                    top: 10,
                    border: 0,
                    background: 'transparent',
                    color: 'rgba(255, 255, 255, 0.5)',
                    cursor: 'pointer',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="reset-confirm-password"
                style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'rgba(255, 255, 255, 0.78)', marginBottom: 6 }}
              >
                Confirm New Password
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  id="reset-confirm-password"
                  type={showConfirmPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="ytdlg-field"
                  disabled={busy}
                  style={{ paddingRight: 38 }}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((p) => !p)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  style={{
                    position: 'absolute',
                    right: 10,
                    top: 10,
                    border: 0,
                    background: 'transparent',
                    color: 'rgba(255, 255, 255, 0.5)',
                    cursor: 'pointer',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              style={{
                height: 44,
                marginTop: 4,
                borderRadius: 999,
                border: 0,
                background: '#ffffff',
                color: '#09090b',
                fontSize: 13.5,
                fontWeight: 700,
                cursor: busy ? 'not-allowed' : 'pointer',
                opacity: busy ? 0.75 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
            >
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Lock size={15} />}
              <span>{busy ? 'Updating password...' : 'Update Password'}</span>
            </button>
          </form>
        )}

        {stage === 'invalid' && (
          <form onSubmit={handleRequestNewLink} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label
                htmlFor="reset-request-email"
                style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'rgba(255, 255, 255, 0.78)', marginBottom: 6 }}
              >
                Account Email
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  id="reset-request-email"
                  type="email"
                  required
                  value={requestEmail}
                  onChange={(e) => setRequestEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="ytdlg-field"
                  disabled={busy}
                />
                <Mail size={15} style={{ position: 'absolute', right: 12, top: 12, color: 'rgba(255, 255, 255, 0.35)' }} />
              </div>
            </div>

            <TurnstileWidget
              action="forgot_password"
              resetSignal={captchaResetSignal}
              disabled={busy}
              onTokenChange={setCaptchaToken}
            />

            <button
              type="submit"
              disabled={busy || (captchaEnabled && !captchaToken)}
              style={{
                height: 44,
                borderRadius: 999,
                border: 0,
                background: '#ffffff',
                color: '#09090b',
                fontSize: 13.5,
                fontWeight: 700,
                cursor: busy || (captchaEnabled && !captchaToken) ? 'not-allowed' : 'pointer',
                opacity: busy || (captchaEnabled && !captchaToken) ? 0.65 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
            >
              {busy && <Loader2 size={16} className="animate-spin" />}
              <span>{busy ? 'Sending reset link...' : 'Send New Reset Link'}</span>
            </button>
          </form>
        )}

        {(stage === 'request_sent' || stage === 'updated') && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <button
              type="button"
              onClick={() => {
                clearRecoveryError();
                navigate('/', { replace: true });
                if (stage === 'request_sent') {
                  setAuthOpen(true);
                }
              }}
              style={{
                height: 44,
                borderRadius: 999,
                border: 0,
                background: '#ffffff',
                color: '#09090b',
                fontSize: 13.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {stage === 'updated' ? 'Continue to 7Anime' : 'Return to Sign In'}
            </button>
          </div>
        )}

        <div style={{ textAlign: 'center', marginTop: 18 }}>
          <button
            type="button"
            onClick={() => {
              clearRecoveryError();
              navigate('/', { replace: true });
              setAuthOpen(true);
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              border: 0,
              background: 'transparent',
              color: 'rgba(255, 255, 255, 0.65)',
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            <ArrowLeft size={14} />
            <span>Back to Sign In</span>
          </button>
        </div>
      </div>
    </div>
  );
};
