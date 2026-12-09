import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  Database,
  Lock,
  Palette,
  Radio,
  Search,
  Shield,
  Sun,
  User,
  X,
} from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { AccountSection, ACCOUNT_SUBS, type AccountSub } from '@/src/components/AccountSection';
import { useApp } from '@/src/context/AppContext';
import { ACCENT_SWATCHES, THEME_OPTIONS } from '@/src/utils/themeUtils';
import { ProfileStyleModal } from '@/src/components/profile/ProfileStyleModal';
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger,
} from '@/src/components/liquid-glass';
import { AmbientSettingsControls } from '@/src/components/AmbientSettingsControls';
import { SubtitleSettingsControls } from '@/src/components/SubtitleSettingsControls';
import { PushNotificationSettingsCard } from '@/src/components/settings/PushNotificationSettingsCard';
import { apiClient } from '@/src/services/apiClient';
import { discordPresenceService, type PresenceState } from '@/src/services/discordPresenceService';
import { cacheManager, imageTracker, type CacheMetrics } from '@/src/services/cache';
import { COMMON_TIMEZONES, getTimeZoneDisplayLabel } from '@/src/utils/scheduleTimezone';
import {
  FONT_OPTIONS,
  applyFontPreference,
  getSavedFontChoice,
  type FontChoiceId,
} from '@/src/utils/fontPreferences';

type SettingsSection =
  | 'account'
  | 'appearance'
  | 'notifications'
  | 'discord'
  | 'data';

export const SettingsPage: React.FC = () => {
  const {
    t,
    locale,
    localePreference,
    detectedLocaleLabel,
    locales,
    setLocale,
    resetLocaleToAuto,
    timeZone,
    timeZonePreference,
    detectedTimeZone,
    setTimeZonePreference,
    user,
    setAuthOpen,
    signOut,
    themePrefs,
    setThemePrefs,
    privacyPrefs,
    setPrivacyPrefs,
    discordPrefs,
    setDiscordPrefs,
    clearHistory,
    clearRecentSearches,
    exportStorageJson,
    resetDeviceData,
    showToast,
    updateUserProfile,
  } = useApp();

  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();

  const [presenceState, setPresenceState] = useState<PresenceState>(() =>
    discordPresenceService.getState()
  );

  const [cacheStats, setCacheStats] = useState<CacheMetrics>(() =>
    cacheManager.getCacheStats()
  );

  useEffect(() => {
    const unsubPresence = discordPresenceService.subscribe((s) => setPresenceState(s));
    const unsubCache = cacheManager.subscribeToStats((s) => setCacheStats(s));
    return () => {
      unsubPresence();
      unsubCache();
    };
  }, []);

  const [section, setSection] = useState<SettingsSection>('account');
  const [accountExpanded, setAccountExpanded] = useState<boolean>(false);
  const [accountSub, setAccountSub] = useState<AccountSub>('overview');
  const [filterQuery, setFilterQuery] = useState('');
  const [isStyleModalOpen, setIsStyleModalOpen] = useState(false);
  const [fontChoice, setFontChoice] = useState<FontChoiceId>(() => getSavedFontChoice());
  useEffect(() => {
    const onFontChange = (e: Event) => {
      const next = (e as CustomEvent<FontChoiceId | undefined>).detail;
      if (next) setFontChoice(next);
    };
    window.addEventListener('7anime:font-change', onFontChange);
    return () => window.removeEventListener('7anime:font-change', onFontChange);
  }, []);
  const spyLockUntil = useRef(0);

  // Scroll-spy updates, ignored briefly after a sidebar click so short end sections stay selected.
  const handleSpy = useCallback((id: AccountSub) => {
    if (Date.now() >= spyLockUntil.current) setAccountSub(id);
  }, []);

  // Deep links and direct route / reload synchronization
  useEffect(() => {
    const sectionParam = searchParams.get('section') as SettingsSection | null;
    const subParam = searchParams.get('sub') as AccountSub | null;
    const h = location.hash;

    if (h) {
      const id = h.slice(1);
      if (id.startsWith('pf-')) {
        const sub = id.slice(3) as AccountSub;
        setSection('account');
        setAccountSub(sub);
        setAccountExpanded(true);
        const timer = window.setTimeout(() => {
          document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
        return () => window.clearTimeout(timer);
      }
      if (id.startsWith('settings-')) {
        const sec = id.replace('settings-', '') as SettingsSection;
        if (['account', 'appearance', 'notifications', 'discord', 'data'].includes(sec)) {
          setSection(sec);
          if (sec === 'account') {
            setAccountExpanded(true);
          } else {
            setAccountExpanded(false);
          }
        }
        const timer = window.setTimeout(() => {
          document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
        return () => window.clearTimeout(timer);
      }
    }

    if (subParam) {
      setSection('account');
      setAccountSub(subParam);
      setAccountExpanded(true);
      const timer = window.setTimeout(() => {
        document.getElementById(`pf-${subParam}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
      return () => window.clearTimeout(timer);
    }

    if (sectionParam) {
      if (['account', 'appearance', 'notifications', 'discord', 'data'].includes(sectionParam)) {
        setSection(sectionParam);
        if (sectionParam === 'account') {
          setAccountExpanded(true);
        } else {
          setAccountExpanded(false);
        }
      }
    }
  }, [searchParams, location.hash]);

  // Auto-expand account if the filter search query explicitly matches account suboptions
  useEffect(() => {
    const q = filterQuery.trim().toLowerCase();
    if (q && ('account sign in profile sync guest overview visibility connected password devices'.includes(q))) {
      setAccountExpanded(true);
    }
  }, [filterQuery]);

  const sections: { id: SettingsSection; label: string; icon: React.ReactNode; keywords: string }[] = [
    { id: 'account', label: t('settings.account'), icon: <User size={16} />, keywords: 'account sign in profile sync guest overview visibility connected password devices' },
    { id: 'appearance', label: t('settings.appearance'), icon: <Sun size={16} />, keywords: 'theme accent dark light language english animations blur text size ambient spread fade glow lighting view modes small theater fullscreen' },
    { id: 'notifications', label: t('settings.notifications'), icon: <Bell size={16} />, keywords: 'alerts push episodes privacy analytics diagnostics' },
    { id: 'discord', label: 'Discord Presence', icon: <Radio size={16} />, keywords: 'discord rich presence activity watching companion game status' },
    { id: 'data', label: t('settings.yourData'), icon: <Lock size={16} />, keywords: 'export history reset device storage cache l1 l2' },
  ];

  const visibleSections = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return sections;
    return sections.filter((s) => s.label.toLowerCase().includes(q) || s.keywords.includes(q));
  }, [filterQuery]);

  const showSection = (id: SettingsSection) => {
    if (!filterQuery.trim()) return true;
    return visibleSections.some((s) => s.id === id);
  };

  const scrollToSection = (id: SettingsSection) => {
    setSection(id);
    if (id !== 'account') {
      setAccountExpanded(false);
    }
    const next = new URLSearchParams(searchParams);
    next.set('section', id);
    next.delete('sub');
    setSearchParams(next, { replace: true });

    const el = document.getElementById(`settings-${id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleExport = () => {
    const blob = new Blob([exportStorageJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `7anime-data-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Data exported');
  };

  const jumpSub = (id: AccountSub) => {
    spyLockUntil.current = Date.now() + 1200;
    setAccountSub(id);
    setSection('account');
    setAccountExpanded(true);

    const next = new URLSearchParams(searchParams);
    next.set('section', 'account');
    next.set('sub', id);
    setSearchParams(next, { replace: true });

    const targetEl = document.getElementById(`pf-${id}`);
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      document.getElementById('settings-account')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="page-shell pf-page settings-page">
      <div className="page-header">
        <div className="page-header__left">
          <h1 className="page-title">{t('settings.title')}</h1>
        </div>
      </div>

      <div className="settings-layout">
        <aside className="pf-nav" aria-label="Settings sections">
          <label className="pf-nav__search">
            <Search size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Search settings"
              aria-label="Search settings"
            />
            {filterQuery && (
              <button
                type="button"
                className="settings-search-clear"
                onClick={() => setFilterQuery('')}
                aria-label="Clear settings search"
              >
                <X size={14} />
              </button>
            )}
          </label>

          <div className="pf-nav__list">
            {visibleSections.map((s) => (
              <React.Fragment key={s.id}>
                <button
                  type="button"
                  className={`pf-nav__item ${section === s.id ? 'is-active' : ''}`}
                  onClick={() => {
                    if (s.id === 'account') {
                      if (!accountExpanded) {
                        setAccountExpanded(true);
                        scrollToSection('account');
                      } else if (section === 'account') {
                        setAccountExpanded(false);
                      } else {
                        scrollToSection('account');
                      }
                    } else {
                      setAccountExpanded(false);
                      scrollToSection(s.id);
                    }
                  }}
                  aria-expanded={s.id === 'account' ? accountExpanded : undefined}
                  aria-controls={s.id === 'account' ? 'account-suboptions' : undefined}
                >
                  {s.icon}
                  <span>{s.label}</span>
                  {s.id === 'account' && (
                    <ChevronDown
                      size={15}
                      style={{
                        marginLeft: 'auto',
                        transition: 'transform 0.24s cubic-bezier(0.4, 0, 0.2, 1)',
                        transform: accountExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                        opacity: 0.7,
                      }}
                      aria-hidden="true"
                    />
                  )}
                </button>
                {s.id === 'account' && (
                  <div
                    id="account-suboptions"
                    className="pf-nav__accordion"
                    data-expanded={accountExpanded ? 'true' : 'false'}
                    role="region"
                    aria-label="Account subpages"
                  >
                    <div className="pf-nav__subs">
                      {ACCOUNT_SUBS.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          className={`pf-nav__sub ${section === 'account' && accountSub === sub.id ? 'is-active' : ''}`}
                          onClick={() => jumpSub(sub.id)}
                          tabIndex={accountExpanded ? 0 : -1}
                        >
                          {sub.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </React.Fragment>
            ))}
          </div>
        </aside>

        <div className="settings-content">
          {showSection('account') && (
            <section id="settings-account" className="settings-section">
              <div className="settings-section__head" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                  <User size={18} />
                  <h2 style={{ margin: 0, fontSize: 20, fontWeight: 750 }}>{t('settings.account')}</h2>
                </div>
                {user && (
                  <button
                    type="button"
                    className="watch-pill"
                    onClick={() => setIsStyleModalOpen(true)}
                    style={{ minHeight: 36, padding: '0 14px', fontSize: 12.5, fontWeight: 650 }}
                  >
                    Change profile style
                  </button>
                )}
              </div>
              {user ? (
                <AccountSection onActive={handleSpy} />
              ) : (
                <div className="settings-card">
                  <div className="settings-guest-row">
                    <p style={{ margin: 0, fontSize: 13.5, color: 'rgb(var(--c-text2))' }}>
                      Browsing as a guest. Your list stays on this device.
                    </p>
                    <button
                      type="button"
                      className="settings-signin-btn"
                      onClick={() => setAuthOpen(true)}
                    >
                      {t('nav.signIn')}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {showSection('appearance') && (
            <section id="settings-appearance" className="settings-section">
              <div className="settings-section__head">
                <Palette size={18} />
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{t('settings.appearance')}</h2>
              </div>

              <div className="settings-card settings-card--stack" style={{ gap: 14 }}>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 650 }}>Language &amp; region</h3>
                <div className="settings-row">
                  <div className="settings-row__info">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 13.5, fontWeight: 600 }}>Interface language</span>
                      <span className="settings-badge-tag">THIS DEVICE</span>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'rgb(var(--c-text2))', marginTop: 3 }}>
                      Browser language: {detectedLocaleLabel}
                    </div>
                  </div>

                  <GlassDropdownMenu>
                    <GlassDropdownMenuTrigger
                      aria-label="Interface language"
                      className="settings-select !h-9 !px-3.5 justify-between"
                    >
                      <span>
                        {localePreference === 'auto'
                          ? `Auto (${detectedLocaleLabel})`
                          : locales.find((l) => l.tag === localePreference)?.label ?? localePreference}
                      </span>
                      <ChevronDown size={14} />
                    </GlassDropdownMenuTrigger>
                    <GlassDropdownMenuContent align="end">
                      <GlassDropdownMenuItem onSelect={() => resetLocaleToAuto()}>
                        <span className="flex-1">Auto ({detectedLocaleLabel})</span>
                        {localePreference === 'auto' && <Check size={14} />}
                      </GlassDropdownMenuItem>
                      {locales.map((loc) => (
                        <GlassDropdownMenuItem
                          key={loc.tag}
                          onSelect={() => setLocale(loc.tag as typeof locale)}
                        >
                          <span className="flex-1">{loc.label}</span>
                          {localePreference === loc.tag && <Check size={14} />}
                        </GlassDropdownMenuItem>
                      ))}
                    </GlassDropdownMenuContent>
                  </GlassDropdownMenu>
                </div>

                <div className="settings-row">
                  <div className="settings-row__info">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 13.5, fontWeight: 600 }}>Schedule time zone</span>
                      <span className="settings-badge-tag">THIS DEVICE</span>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'rgb(var(--c-text2))', marginTop: 3 }}>
                      Detected time zone: {getTimeZoneDisplayLabel(detectedTimeZone, locale)}
                    </div>
                  </div>

                  <GlassDropdownMenu>
                    <GlassDropdownMenuTrigger
                      aria-label="Schedule time zone"
                      className="settings-select !h-9 !px-3.5 justify-between"
                    >
                      <span>
                        {timeZonePreference === 'auto'
                          ? `Auto (${detectedTimeZone})`
                          : COMMON_TIMEZONES.find((z) => z.id === timeZonePreference)?.label ?? timeZonePreference}
                      </span>
                      <ChevronDown size={14} />
                    </GlassDropdownMenuTrigger>
                    <GlassDropdownMenuContent align="end">
                      <GlassDropdownMenuItem onSelect={() => setTimeZonePreference('auto')}>
                        <span className="flex-1">Auto ({detectedTimeZone})</span>
                        {timeZonePreference === 'auto' && <Check size={14} />}
                      </GlassDropdownMenuItem>
                      {!COMMON_TIMEZONES.some((z) => z.id === timeZone) && (
                        <GlassDropdownMenuItem onSelect={() => setTimeZonePreference(timeZone)}>
                          <span className="flex-1">{timeZone}</span>
                          {timeZonePreference === timeZone && <Check size={14} />}
                        </GlassDropdownMenuItem>
                      )}
                      {COMMON_TIMEZONES.map((tz) => (
                        <GlassDropdownMenuItem
                          key={tz.id}
                          onSelect={() => setTimeZonePreference(tz.id)}
                        >
                          <span className="flex-1">{tz.label}</span>
                          {timeZonePreference === tz.id && <Check size={14} />}
                        </GlassDropdownMenuItem>
                      ))}
                    </GlassDropdownMenuContent>
                  </GlassDropdownMenu>
                </div>
              </div>

              <div className="settings-card settings-card--stack" style={{ gap: 16 }}>
                <div className="settings-row">
                  <div>
                    <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 650 }}>Theme &amp; accent</h3>
                    <div style={{ fontSize: 12.5, color: 'rgb(var(--c-text2))', marginTop: 4 }}>Theme</div>
                  </div>
                  <label className="settings-inline-check">
                    <input
                      type="checkbox"
                      checked={themePrefs.followSystem}
                      onChange={(e) =>
                        setThemePrefs((p) => ({ ...p, followSystem: e.target.checked }))
                      }
                    />
                    <span>Follow system</span>
                  </label>
                </div>

                <div className="theme-swatches">
                  {THEME_OPTIONS.map((th) => {
                    const active = themePrefs.theme === th.id;
                    return (
                      <button
                        key={th.id}
                        type="button"
                        className={`theme-swatch ${active ? 'is-active' : ''}`}
                        aria-pressed={active}
                        style={{
                          background: th.swatchBg,
                          color: th.isLight ? '#18181b' : '#ffffff',
                        }}
                        onClick={() =>
                          setThemePrefs((p) => ({ ...p, theme: th.id, followSystem: false }))
                        }
                      >
                        <div className="theme-swatch__preview">
                          <span className="theme-swatch__dot" style={{ background: th.swatchDot }} />
                          <span className="theme-swatch__bar" style={{ background: th.swatchSurface }} />
                        </div>
                        <div className="theme-swatch__footer">
                          <span className="theme-swatch__label">{th.label}</span>
                          {active && <Check size={13} style={{ flexShrink: 0 }} />}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {themePrefs.theme === 'custom' && (
                  <div className="settings-custom-colors">
                    {(
                      [
                        { k: 'bg', l: 'Background' },
                        { k: 'surface', l: 'Surface' },
                        { k: 'accent', l: 'Accent' },
                        { k: 'text', l: 'Text' },
                      ] as const
                    ).map((field) => (
                      <label key={field.k} style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <span>{field.l}</span>
                        <input
                          type="color"
                          value={themePrefs.customColors[field.k]}
                          onChange={(e) =>
                            setThemePrefs((p) => ({
                              ...p,
                              customColors: { ...p.customColors, [field.k]: e.target.value },
                            }))
                          }
                        />
                      </label>
                    ))}
                  </div>
                )}

                <div className="settings-divider" />

                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div className="settings-accent-swatches">
                    {ACCENT_SWATCHES.map((hex) => {
                      const active = themePrefs.accentColor === hex;
                      return (
                        <button
                          key={hex}
                          type="button"
                          className={`settings-accent-dot ${active ? 'is-active' : ''}`}
                          aria-label={`Accent ${hex}`}
                          aria-pressed={active}
                          onClick={() => setThemePrefs((p) => ({ ...p, accentColor: hex }))}
                          style={{ background: hex }}
                        />
                      );
                    })}
                  </div>

                  <div className="settings-row">
                    <span style={{ fontSize: 13.5, fontWeight: 550 }}>Text size</span>
                    <div className="watch-audio-switch">
                      {(['small', 'medium', 'large'] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          aria-pressed={themePrefs.textSize === sz}
                          onClick={() => setThemePrefs((p) => ({ ...p, textSize: sz }))}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="settings-toggle-row">
                    <span>UI animations &amp; transitions</span>
                    <input
                      type="checkbox"
                      checked={themePrefs.animations}
                      onChange={(e) => setThemePrefs((p) => ({ ...p, animations: e.target.checked }))}
                    />
                  </label>

                  <label className="settings-toggle-row">
                    <span>Frosted glass backdrop blur</span>
                    <input
                      type="checkbox"
                      checked={themePrefs.backdropBlur}
                      onChange={(e) => setThemePrefs((p) => ({ ...p, backdropBlur: e.target.checked }))}
                    />
                  </label>
                </div>
              </div>

              <div className="settings-card">
                <AmbientSettingsControls variant="card" />
              </div>

              <div className="settings-card settings-card--stack" style={{ gap: 14 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 650 }}>Typography &amp; Font</h3>
                  <div style={{ fontSize: 12.5, color: 'rgb(var(--c-text2))', marginTop: 4 }}>
                    Preview and choose your preferred UI typeface
                  </div>
                </div>
                <div className="lg-font-grid">
                  {FONT_OPTIONS.map((opt) => {
                    const active = fontChoice === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`lg-font-card${active ? ' is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => {
                          applyFontPreference(opt.id);
                          setFontChoice(opt.id);
                          showToast(`Font changed to ${opt.label}`);
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                          <span style={{ fontFamily: opt.fontFamily, fontSize: 14, fontWeight: 700 }}>
                            {opt.label}
                          </span>
                          {active && <Check size={14} />}
                        </div>
                        <span style={{ fontFamily: opt.fontFamily, fontSize: 12, opacity: 0.72 }}>
                          {opt.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="settings-card">
                <SubtitleSettingsControls variant="card" />
              </div>
            </section>
          )}

          {showSection('notifications') && (
            <section id="settings-notifications" className="settings-section">
              <div className="settings-section__head">
                <Bell size={18} />
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{t('settings.notifications')} &amp; Privacy</h2>
              </div>

              <PushNotificationSettingsCard />

              <div className="settings-card settings-card--stack" style={{ gap: 10 }}>
                <label className="settings-toggle-row">
                  <span>Anonymous audience analytics</span>
                  <input
                    type="checkbox"
                    checked={privacyPrefs.audienceAnalytics}
                    onChange={(e) =>
                      setPrivacyPrefs((p) => ({ ...p, audienceAnalytics: e.target.checked }))
                    }
                  />
                </label>
                <label className="settings-toggle-row">
                  <span>Playback buffering diagnostics</span>
                  <input
                    type="checkbox"
                    checked={privacyPrefs.playbackDiagnostics}
                    onChange={(e) =>
                      setPrivacyPrefs((p) => ({ ...p, playbackDiagnostics: e.target.checked }))
                    }
                  />
                </label>
              </div>
            </section>
          )}

          {showSection('discord') && (
            <section id="settings-discord" className="settings-section">
              <div className="settings-section__head">
                <Radio size={18} />
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Discord Rich Presence</h2>
              </div>
              <div className="settings-card settings-card--stack" style={{ gap: 14 }}>
                <p style={{ margin: 0, fontSize: 13.5, color: 'rgb(var(--c-text2))', lineHeight: 1.5 }}>
                  Display the anime currently playing on 7Anime in your Discord profile activity via the local desktop companion. Runs 100% locally with zero cloud database requests.
                </p>

                {/* Connection Status Indicator */}
                <div className="settings-status-box">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 200px' }}>
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        flexShrink: 0,
                        backgroundColor:
                          !discordPrefs.enabled
                            ? 'rgba(128, 128, 140, 0.45)'
                            : presenceState.status === 'CONNECTED' && presenceState.discordConnected
                              ? '#22c55e'
                              : presenceState.status === 'CONNECTED'
                                ? '#eab308'
                                : presenceState.status === 'CONNECTING'
                                  ? '#3b82f6'
                                  : 'rgba(128, 128, 140, 0.55)',
                        boxShadow:
                          presenceState.status === 'CONNECTED' && presenceState.discordConnected
                            ? '0 0 10px rgba(34, 197, 94, 0.5)'
                            : 'none',
                      }}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                      <span style={{ fontSize: 13.5, fontWeight: 600 }}>
                        {!discordPrefs.enabled
                          ? 'Presence Disabled (Opt-in)'
                          : presenceState.status === 'CONNECTING'
                            ? 'Connecting to Companion...'
                            : presenceState.status === 'CONNECTED' && presenceState.discordConnected
                              ? `Connected · Discord @${presenceState.discordUser?.username || 'Active'}`
                              : presenceState.status === 'CONNECTED'
                                ? 'Companion Connected · Discord Desktop Not Detected'
                                : 'Companion Offline · Local Desktop Bridge Not Running'}
                      </span>
                      <span style={{ fontSize: 11.5, color: 'rgb(var(--c-text2))' }}>
                        {!discordPrefs.enabled
                          ? 'Enable below to start sharing activity.'
                          : presenceState.status === 'CONNECTED' && presenceState.discordConnected
                            ? 'Live Rich Presence updates will sync automatically during playback.'
                            : presenceState.status === 'CONNECTED'
                              ? 'Please launch Discord desktop client on your PC to show presence.'
                              : 'Launch companion via "npm run companion" on your machine.'}
                      </span>
                    </div>
                  </div>

                  {discordPrefs.enabled && presenceState.status === 'DISCONNECTED' && (
                    <button
                      type="button"
                      className="watch-pill"
                      style={{ minHeight: 34, fontSize: 12, padding: '0 12px', flexShrink: 0 }}
                      onClick={() => discordPresenceService.connect()}
                    >
                      Retry
                    </button>
                  )}
                </div>

                {/* Preference Toggles */}
                <label className="settings-toggle-row">
                  <div className="settings-row__info">
                    <div style={{ fontWeight: 600 }}>Enable Discord Presence</div>
                    <div className="settings-toggle-hint">Allow local companion to broadcast your viewing activity</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={discordPrefs.enabled}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      setDiscordPrefs((p) => ({ ...p, enabled }));
                      showToast(enabled ? 'Discord Presence enabled' : 'Discord Presence disabled');
                    }}
                  />
                </label>

                <label
                  className="settings-toggle-row"
                  style={{
                    cursor: discordPrefs.enabled ? 'pointer' : 'not-allowed',
                    opacity: discordPrefs.enabled ? 1 : 0.5,
                  }}
                >
                  <div className="settings-row__info">
                    <div style={{ fontWeight: 600 }}>Automatically share current anime</div>
                    <div className="settings-toggle-hint">Update Discord activity as soon as video playback starts</div>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!discordPrefs.enabled}
                    checked={discordPrefs.autoShare}
                    onChange={(e) => setDiscordPrefs((p) => ({ ...p, autoShare: e.target.checked }))}
                  />
                </label>

                <label
                  className="settings-toggle-row"
                  style={{
                    cursor: discordPrefs.enabled ? 'pointer' : 'not-allowed',
                    opacity: discordPrefs.enabled ? 1 : 0.5,
                  }}
                >
                  <div className="settings-row__info">
                    <div style={{ fontWeight: 600 }}>Hide anime title</div>
                    <div className="settings-toggle-hint">Shows generic "Watching Anime" instead of specific title</div>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!discordPrefs.enabled}
                    checked={discordPrefs.hideTitle}
                    onChange={(e) => setDiscordPrefs((p) => ({ ...p, hideTitle: e.target.checked }))}
                  />
                </label>

                <label
                  className="settings-toggle-row"
                  style={{
                    cursor: discordPrefs.enabled ? 'pointer' : 'not-allowed',
                    opacity: discordPrefs.enabled ? 1 : 0.5,
                  }}
                >
                  <div className="settings-row__info">
                    <div style={{ fontWeight: 600 }}>Hide episode information</div>
                    <div className="settings-toggle-hint">Hides season and episode counts from your activity</div>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!discordPrefs.enabled}
                    checked={discordPrefs.hideEpisode}
                    onChange={(e) => setDiscordPrefs((p) => ({ ...p, hideEpisode: e.target.checked }))}
                  />
                </label>

                {/* Companion Action Button & Setup Guide */}
                <div className="settings-actions-row">
                  <button
                    type="button"
                    className="watch-pill"
                    onClick={() => {
                      discordPresenceService.clearActivity();
                      discordPresenceService.disconnect();
                      showToast('Discord activity cleared');
                    }}
                  >
                    Disconnect &amp; Clear Activity
                  </button>
                </div>

                <div className="settings-guide-box">
                  <strong style={{ color: 'rgb(var(--c-text))' }}>How to launch the Companion:</strong>
                  <br />
                  Run <code className="settings-inline-code">npm run companion</code> in your terminal on this computer. It connects to your Discord desktop client over local named pipes.
                </div>
              </div>
            </section>
          )}

          {showSection('data') && (
            <section id="settings-data" className="settings-section">
              <div className="settings-section__head">
                <Shield size={18} />
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{t('settings.yourData')}</h2>
              </div>
              <div className="settings-card settings-card--stack" style={{ gap: 14 }}>
                <p style={{ margin: 0, fontSize: 13.5, color: 'rgb(var(--c-text2))' }}>
                  All local watch progress, lists, folders, and appearance preferences stay right in your browser unless you sign in to sync.
                </p>
                <div className="settings-actions-row">
                  <button type="button" className="watch-pill" onClick={handleExport}>
                    Export storage JSON
                  </button>
                  <button type="button" className="watch-pill" onClick={clearHistory}>
                    Clear watch history
                  </button>
                  <button
                    type="button"
                    className="watch-pill"
                    onClick={() => {
                      clearRecentSearches();
                      showToast('Recent searches cleared');
                    }}
                  >
                    Clear recent searches
                  </button>
                  <button
                    type="button"
                    className="watch-pill settings-danger-btn"
                    onClick={resetDeviceData}
                  >
                    Reset all device data
                  </button>
                </div>
              </div>

              {/* Centralized Intelligent Cache Diagnostics Card */}
              <div className="settings-card settings-card--stack" style={{ gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <Database size={16} style={{ color: 'rgb(var(--c-accent))', flexShrink: 0 }} />
                    <span style={{ fontSize: 15, fontWeight: 700 }}>
                      Intelligent Cache System (L1 Memory &amp; L2 IndexedDB)
                    </span>
                  </div>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      padding: '3px 8px',
                      borderRadius: 12,
                      background: 'rgba(var(--c-accent), 0.15)',
                      color: 'rgb(var(--c-accent))',
                    }}
                  >
                    Hit Ratio: {cacheStats.hitRatio}%
                  </span>
                </div>

                <p style={{ margin: 0, fontSize: 13, color: 'rgb(var(--c-text2))' }}>
                  Multi-tier caching prevents duplicate network requests, accelerates page navigation with Stale-While-Revalidate, and persists public metadata across browser sessions.
                </p>

                <div className="settings-cache-grid">
                  <div className="settings-cache-tile">
                    <div className="settings-cache-tile__label">L1 Memory Hits</div>
                    <div className="settings-cache-tile__val">{cacheStats.hitsL1}</div>
                  </div>
                  <div className="settings-cache-tile">
                    <div className="settings-cache-tile__label">L2 Persistent Hits</div>
                    <div className="settings-cache-tile__val">{cacheStats.hitsL2}</div>
                  </div>
                  <div className="settings-cache-tile">
                    <div className="settings-cache-tile__label">Deduplicated</div>
                    <div className="settings-cache-tile__val">{cacheStats.deduplications}</div>
                  </div>
                  <div className="settings-cache-tile">
                    <div className="settings-cache-tile__label">SWR Refreshes</div>
                    <div className="settings-cache-tile__val">{cacheStats.revalidations}</div>
                  </div>
                  <div className="settings-cache-tile">
                    <div className="settings-cache-tile__label">Cache Entries</div>
                    <div className="settings-cache-tile__val">{cacheStats.entryCountL1}</div>
                  </div>
                  <div className="settings-cache-tile">
                    <div className="settings-cache-tile__label">Estimated Size</div>
                    <div className="settings-cache-tile__val">
                      {(cacheStats.bytesEstimate / 1024).toFixed(1)} KB
                    </div>
                  </div>
                </div>

                <div className="settings-actions-row" style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    className="watch-pill"
                    onClick={async () => {
                      await cacheManager.clear();
                      showToast('Cache purged successfully');
                    }}
                  >
                    Purge All Cache
                  </button>
                  <button
                    type="button"
                    className="watch-pill"
                    onClick={async () => {
                      const purged = await cacheManager.invalidateByPrefix('anime:search:');
                      showToast(`Purged ${purged} search cache entries`);
                    }}
                  >
                    Purge Search Cache
                  </button>
                  <button
                    type="button"
                    className="watch-pill"
                    onClick={() => {
                      imageTracker.clear();
                      showToast('Image negative cache reset');
                    }}
                  >
                    Reset Broken Image Tracker
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>

      {user && (
        <ProfileStyleModal
          isOpen={isStyleModalOpen}
          onClose={() => setIsStyleModalOpen(false)}
          currentDecoration={user.avatarDecoration}
          currentBannerEffect={user.bannerEffect}
          onSave={(dec, bfx) => {
            updateUserProfile({ avatarDecoration: dec, bannerEffect: bfx });
            if (apiClient.isAuthenticated()) {
              apiClient.updateProfile({ avatarDecoration: dec, bannerEffect: bfx }).catch(() => {});
            }
          }}
        />
      )}
    </div>
  );
};
