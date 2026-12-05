import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, Shield } from 'lucide-react';
import {
  getTurnstileSiteKey,
  isTurnstileEnabled,
  TURNSTILE_SCRIPT_SRC,
} from '@/src/services/turnstile';

interface TurnstileApi {
  render: (
    container: HTMLElement | string,
    options: {
      sitekey: string;
      action?: string;
      theme?: 'light' | 'dark' | 'auto';
      size?: 'normal' | 'compact' | 'flexible';
      appearance?: 'always' | 'execute' | 'interaction-only';
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: (errorCode?: string | number) => void;
      'timeout-callback'?: () => void;
      'unsupported-callback'?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptLoadPromise: Promise<TurnstileApi> | null = null;

function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Turnstile requires a browser environment.'));
  }

  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }

  if (!scriptLoadPromise) {
    scriptLoadPromise = new Promise<TurnstileApi>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[data-sevenanime-turnstile="true"]'
      );

      const waitForGlobal = () => {
        if (window.turnstile) {
          resolve(window.turnstile);
        } else {
          scriptLoadPromise = null;
          reject(new Error('Cloudflare Turnstile API failed to initialize.'));
        }
      };

      if (existing) {
        if (window.turnstile) {
          resolve(window.turnstile);
          return;
        }
        existing.addEventListener('load', waitForGlobal, { once: true });
        existing.addEventListener(
          'error',
          () => {
            scriptLoadPromise = null;
            reject(new Error('Unable to load Cloudflare Turnstile script.'));
          },
          { once: true }
        );
        return;
      }

      const script = document.createElement('script');
      script.src = TURNSTILE_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.dataset.sevenanimeTurnstile = 'true';
      script.onload = waitForGlobal;
      script.onerror = () => {
        scriptLoadPromise = null;
        script.remove();
        reject(new Error('Unable to load Cloudflare Turnstile script.'));
      };
      document.head.appendChild(script);
    });
  }

  return scriptLoadPromise;
}

export interface TurnstileWidgetProps {
  action?: string;
  resetSignal?: number;
  disabled?: boolean;
  onTokenChange: (token: string | null) => void;
}

type WidgetStatus = 'idle' | 'loading' | 'ready' | 'verified' | 'expired' | 'error';

export const TurnstileWidget: React.FC<TurnstileWidgetProps> = ({
  action = 'auth',
  resetSignal = 0,
  disabled = false,
  onTokenChange,
}) => {
  const siteKey = getTurnstileSiteKey();
  const enabled = isTurnstileEnabled();
  const widgetIdRef = useRef<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onTokenChangeRef = useRef(onTokenChange);
  useEffect(() => {
    onTokenChangeRef.current = onTokenChange;
  }, [onTokenChange]);

  const statusRegionId = useId();
  const [status, setStatus] = useState<WidgetStatus>(enabled ? 'loading' : 'idle');
  const [statusMessage, setStatusMessage] = useState<string>(
    enabled ? 'Loading security verification...' : ''
  );
  const [mountNonce, setMountNonce] = useState(0);

  useEffect(() => {
    if (!enabled || !siteKey) {
      return;
    }

    let cancelled = false;

    loadTurnstileScript()
      .then((turnstile) => {
        if (cancelled || !containerRef.current) return;

        if (widgetIdRef.current) {
          try {
            turnstile.remove(widgetIdRef.current);
          } catch {}
          widgetIdRef.current = null;
        }

        containerRef.current.innerHTML = '';
        widgetIdRef.current = turnstile.render(containerRef.current, {
          sitekey: siteKey,
          action,
          theme: 'dark',
          size: 'flexible',
          appearance: 'always',
          callback: (token: string) => {
            if (cancelled) return;
            setStatus('verified');
            setStatusMessage('Security check completed.');
            onTokenChangeRef.current(token);
          },
          'expired-callback': () => {
            if (cancelled) return;
            setStatus('expired');
            setStatusMessage('Security check expired. Please verify again.');
            onTokenChangeRef.current(null);
          },
          'timeout-callback': () => {
            if (cancelled) return;
            setStatus('expired');
            setStatusMessage('Security check timed out. Please try again.');
            onTokenChangeRef.current(null);
          },
          'unsupported-callback': () => {
            if (cancelled) return;
            setStatus('error');
            setStatusMessage('Your browser is unable to run security verification.');
            onTokenChangeRef.current(null);
          },
          'error-callback': () => {
            if (cancelled) return;
            setStatus('error');
            setStatusMessage('Security verification failed. Please retry.');
            onTokenChangeRef.current(null);
          },
        });
        setStatus('ready');
        setStatusMessage('Complete the security check above to continue.');
      })
      .catch(() => {
        if (cancelled) return;
        setStatus('error');
        setStatusMessage('Could not load Cloudflare security check. Check network blockers and retry.');
        onTokenChangeRef.current(null);
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {}
        widgetIdRef.current = null;
      }
    };
  }, [action, enabled, siteKey, mountNonce]);

  useEffect(() => {
    if (!enabled || resetSignal === 0) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      onTokenChangeRef.current(null);
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.reset(widgetIdRef.current);
          setStatus('ready');
          setStatusMessage('Complete the security check above to continue.');
          return;
        } catch {}
      }
      setStatus('loading');
      setStatusMessage('Loading security verification...');
      setMountNonce((n) => n + 1);
    });
    return () => {
      active = false;
    };
  }, [enabled, resetSignal]);

  if (!enabled) {
    return null;
  }

  const handleRetry = () => {
    if (disabled) return;
    onTokenChangeRef.current(null);
    if (widgetIdRef.current && window.turnstile && status !== 'error') {
      try {
        window.turnstile.reset(widgetIdRef.current);
        setStatus('ready');
        setStatusMessage('Complete the security check above to continue.');
        return;
      } catch {}
    }
    setMountNonce((n) => n + 1);
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '10px 12px',
        borderRadius: 12,
        border:
          status === 'error'
            ? '1px solid rgba(239, 68, 68, 0.35)'
            : status === 'verified'
              ? '1px solid rgba(52, 211, 153, 0.35)'
              : '1px solid rgba(255, 255, 255, 0.1)',
        background: 'rgba(255, 255, 255, 0.03)',
      }}
      aria-describedby={statusRegionId}
    >
      <div
        ref={containerRef}
        style={{
          minHeight: 65,
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      />

      <div
        id={statusRegionId}
        role={status === 'error' ? 'alert' : 'status'}
        aria-live="polite"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: 11.5,
          color:
            status === 'error'
              ? '#fca5a5'
              : status === 'expired'
                ? '#fcd34d'
                : status === 'verified'
                  ? '#6ee7b7'
                  : 'rgba(255, 255, 255, 0.58)',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {status === 'loading' && <Loader2 size={13} className="animate-spin" />}
          {status === 'ready' && <Shield size={13} />}
          {status === 'verified' && <CheckCircle2 size={13} />}
          {(status === 'error' || status === 'expired') && <AlertCircle size={13} />}
          <span>{statusMessage}</span>
        </span>

        {(status === 'error' || status === 'expired') && (
          <button
            type="button"
            onClick={handleRetry}
            disabled={disabled}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              border: '1px solid rgba(255, 255, 255, 0.16)',
              background: 'rgba(255, 255, 255, 0.06)',
              color: '#ffffff',
              borderRadius: 999,
              padding: '3px 10px',
              fontSize: 11,
              fontWeight: 600,
              cursor: disabled ? 'not-allowed' : 'pointer',
              flexShrink: 0,
            }}
          >
            <RefreshCw size={11} />
            <span>Retry</span>
          </button>
        )}
      </div>
    </div>
  );
};
