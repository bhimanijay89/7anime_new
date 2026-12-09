import React, { useEffect, useState } from 'react';

const PRIMARY_LOGO_URL = '/assets/branding/7anime-logo.webp';
const FALLBACK_LOGO_URL = 'https://www.7anime.qd.je/assets/branding/7anime-logo.webp';

/**
 * Studio-grade Liquid Crystal splash reveal (~2.2s on every app load/refresh
 * unless prefers-reduced-motion is active) before smoothly dissolving into the app.
 */
export const LiquidSplash: React.FC = () => {
  const [mounted, setMounted] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return true;
    }
  });

  const [exiting, setExiting] = useState(false);
  const [logoSrc, setLogoSrc] = useState(PRIMARY_LOGO_URL);
  const [logoFallbackSvg, setLogoFallbackSvg] = useState(false);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (!mounted) {
      document.documentElement.dataset.lgEntered = '1';
      return;
    }
    delete document.documentElement.dataset.lgEntered;

    const exitTimer = window.setTimeout(() => {
      setExiting(true);
      document.documentElement.dataset.lgEntered = '1';
    }, 1700);

    const unmountTimer = window.setTimeout(() => {
      setMounted(false);
    }, 2200);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(unmountTimer);
    };
  }, [mounted]);

  if (!mounted) return null;

  return (
    <div
      className={`lg-splash${exiting ? ' is-exiting' : ''}`}
      role="status"
      aria-label="Loading 7Anime"
    >
      <div className="lg-splash__backdrop" aria-hidden="true">
        <span className="lg-splash__orb lg-splash__orb--indigo" />
        <span className="lg-splash__orb lg-splash__orb--violet" />
        <span className="lg-splash__orb lg-splash__orb--cyan" />
        <div className="lg-splash__vignette" />
      </div>

      <div className="lg-splash__stage">
        <div className="lg-splash__prism">
          <div className="lg-splash__crystal" aria-hidden="true">
            <div className="lg-splash__aura" />
            <div className="lg-splash__ring" />
            <div className="lg-splash__sheen" />
          </div>

          {!logoFallbackSvg ? (
            <img
              src={logoSrc}
              alt="7Anime"
              width={240}
              height={64}
              className="lg-splash__logo"
              decoding="sync"
              fetchPriority="high"
              onError={() => {
                if (logoSrc !== FALLBACK_LOGO_URL) {
                  setLogoSrc(FALLBACK_LOGO_URL);
                } else {
                  setLogoFallbackSvg(true);
                }
              }}
            />
          ) : (
            <svg
              className="lg-splash__logo lg-splash__logo--svg"
              viewBox="0 0 220 56"
              width={220}
              height={56}
              role="img"
              aria-label="7Anime"
            >
              <defs>
                <linearGradient id="lgSplashWord" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="55%" stopColor="#d7cbff" />
                  <stop offset="100%" stopColor="#8fd3ff" />
                </linearGradient>
              </defs>
              <text
                x="110"
                y="40"
                textAnchor="middle"
                fill="url(#lgSplashWord)"
                fontFamily="system-ui, -apple-system, sans-serif"
                fontSize="36"
                fontWeight="800"
                letterSpacing="4"
              >
                7ANIME
              </text>
            </svg>
          )}
        </div>

        <div className="lg-splash__progress-track" aria-hidden="true">
          <span className="lg-splash__progress-fill" />
        </div>
      </div>
    </div>
  );
};
