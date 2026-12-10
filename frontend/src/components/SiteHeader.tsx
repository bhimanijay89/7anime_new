import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  Bookmark,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Dices,
  Download,
  Flag,
  Globe,
  Home,
  LayoutGrid,
  LogOut,
  MessageSquarePlus,
  MoreVertical,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Trophy,
  Type,
  Video,
} from 'lucide-react';
import { useApp } from '@/src/context/AppContext';
import { apiClient } from '@/src/services/apiClient';
import {
  FONT_OPTIONS,
  applyFontPreference,
  getFontOption,
  getSavedFontChoice,
  type FontChoiceId,
} from '@/src/utils/fontPreferences';
import type { EpisodeNotificationItem } from '@7anime/shared';
import { AvatarBadge, BrandFooterLockup, BrandMark } from './BrandMark';
import { emitDynamicIsland } from '@/src/utils/dynamicIslandBus';
import { prefetchRoute } from '@/src/utils/routePrefetch';
import {
  CrystalGlassButton,
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
  GlassMenu,
  GlassMenuContent,
  GlassMenuGroup,
  GlassMenuGroupLabel,
  GlassMenuItem,
  GlassMenuRadioGroup,
  GlassMenuRadioItem,
  GlassMenuSeparator,
  GlassMenuSub,
  GlassMenuSubContent,
  GlassMenuSubTrigger,
  GlassMenuTrigger,
} from '@/src/components/liquid-glass';

interface SiteHeaderProps {
  scrolled: boolean;
  hidden: boolean;
  overArt: boolean;
  pinnedOpen?: boolean;
  onTogglePin?: () => void;
  onMenuOpenChange?: (open: boolean) => void;
}

export const SiteHeader: React.FC<SiteHeaderProps> = ({
  scrolled,
  hidden,
  overArt,
  pinnedOpen = false,
  onTogglePin,
  onMenuOpenChange,
}) => {
  const {
    t,
    locale,
    localeEntry,
    locales,
    setLocale,
    user,
    signOut,
    setSearchOpen,
    setAuthOpen,
    setReportOpen,
    setRequestAnimeOpen,
    library,
    showToast,
  } = useApp();

  const location = useLocation();
  const navigate = useNavigate();

  const [moreOpen, setMoreOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [optionsSubView, setOptionsSubView] = useState<'main' | 'language' | 'font'>('main');
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 768 : false
  );
  const [fontChoice, setFontChoice] = useState<FontChoiceId>(() => getSavedFontChoice());
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<EpisodeNotificationItem[]>([]);
  const [subscribedIds, setSubscribedIds] = useState<number[]>(() =>
    apiClient.getLocalSubscribedAlertIds()
  );
  const [activePill, setActivePill] = useState<{ left: number; width: number; visible: boolean }>({
    left: 0,
    width: 0,
    visible: false,
  });
  const [lastSeenNotifAt, setLastSeenNotifAt] = useState<number>(() => {
    try {
      return Number(localStorage.getItem('7anime:notif-seen-at:v1') || '0');
    } catch {
      return 0;
    }
  });
  const navRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const bellTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const profileTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [bellSideOffset, setBellSideOffset] = useState(14);
  const [moreSideOffset, setMoreSideOffset] = useState(14);
  const [profileSideOffset, setProfileSideOffset] = useState(14);
  const announcedIslandIdsRef = useRef<Set<string>>(new Set());

  const path = location.pathname;
  const isNavActive = (prefix: string) => {
    if (prefix === '/') return path === '/';
    if (prefix === '/anime?format=MOVIE') return path === '/anime' && location.search.includes('MOVIE');
    if (prefix === '/anime') return (path === '/anime' && !location.search.includes('MOVIE')) || path.startsWith('/anime/');
    return path.startsWith(prefix);
  };

  useEffect(() => {
    setMoreOpen(false);
    setOptionsOpen(false);
    setProfileOpen(false);
    setNotifOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onFontChange = (e: Event) => {
      const next = (e as CustomEvent<FontChoiceId | undefined>).detail;
      if (next) setFontChoice(next);
    };
    window.addEventListener('7anime:font-change', onFontChange);
    return () => window.removeEventListener('7anime:font-change', onFontChange);
  }, []);

  useEffect(() => {
    const syncSubscribed = () => {
      setSubscribedIds(apiClient.getLocalSubscribedAlertIds());
    };
    window.addEventListener('7anime:alert-synced', syncSubscribed);
    window.addEventListener('storage', syncSubscribed);
    return () => {
      window.removeEventListener('7anime:alert-synced', syncSubscribed);
      window.removeEventListener('storage', syncSubscribed);
    };
  }, []);

  // Measure and animate the gliding Liquid Glass pill behind active navbar link
  useEffect(() => {
    const measure = () => {
      const navEl = navRef.current;
      if (!navEl) return;
      const activeEl = navEl.querySelector<HTMLElement>('.sitebar__link[aria-current="page"]');
      if (!activeEl || activeEl.offsetParent === null || activeEl.offsetWidth === 0) {
        setActivePill((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      setActivePill({
        left: activeEl.offsetLeft,
        width: activeEl.offsetWidth,
        visible: true,
      });
    };

    const rafId = window.requestAnimationFrame(measure);
    const onResize = () => {
      measure();
      setIsMobileViewport(window.innerWidth <= 768);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [location.pathname, location.search, locale]);

  useEffect(() => {
    onMenuOpenChange?.(moreOpen || optionsOpen || profileOpen || notifOpen);
  }, [moreOpen, optionsOpen, profileOpen, notifOpen, onMenuOpenChange]);

  // Subscription-only background notification check (ignores unsubscribed anime drops)
  useEffect(() => {
    let active = true;
    const fetchNotifs = () => {
      const currentSubscribed = apiClient.getLocalSubscribedAlertIds();
      if (currentSubscribed.length === 0) {
        if (active) setNotifications([]);
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      apiClient
        .getRecentNotifications(20)
        .then((items) => {
          if (active && Array.isArray(items)) {
            const filtered = items.filter((n) => currentSubscribed.includes(Number(n.anilistId)));
            setNotifications(filtered);
            const freshDrop = filtered.find(
              (n) =>
                new Date(n.availableAt).getTime() > lastSeenNotifAt &&
                !announcedIslandIdsRef.current.has(n.id)
            );
            if (freshDrop) {
              announcedIslandIdsRef.current.add(freshDrop.id);
              emitDynamicIsland({
                kind: 'episode',
                badge: `EP ${freshDrop.episodeNumber}`,
                title: freshDrop.animeTitle,
                subtitle: 'New subscribed episode drop',
                posterUrl: freshDrop.posterUrl,
                to: `/anime/${freshDrop.routeId}?ep=${freshDrop.episodeNumber}`,
                actionLabel: 'Watch',
              });
            }
          }
        })
        .catch(() => {});
    };

    const bootTimer = subscribedIds.length > 0 ? setTimeout(fetchNotifs, 1200) : null;
    if (subscribedIds.length === 0) {
      setNotifications([]);
    }
    const pollTimer = setInterval(fetchNotifs, 5 * 60 * 1000);
    return () => {
      active = false;
      if (bootTimer) clearTimeout(bootTimer);
      clearInterval(pollTimer);
    };
  }, [subscribedIds]);

  // Handled by GlassDropdownMenu's WAI-ARIA dismiss & focus restoration

  const computeNavBottomOffset = (triggerEl: HTMLElement | null) => {
    const navRect = headerRef.current?.getBoundingClientRect();
    const triggerRect = triggerEl?.getBoundingClientRect();
    if (navRect && triggerRect) {
      return Math.max(14, Math.round(navRect.bottom - triggerRect.bottom + 14));
    }
    return 14;
  };

  const handleNotifOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setBellSideOffset(computeNavBottomOffset(bellTriggerRef.current));
    }
    setNotifOpen(nextOpen);
    if (nextOpen) {
      const now = Date.now();
      setLastSeenNotifAt(now);
      try {
        localStorage.setItem('7anime:notif-seen-at:v1', String(now));
      } catch {}
      const currentSubscribed = apiClient.getLocalSubscribedAlertIds();
      setSubscribedIds(currentSubscribed);
      if (currentSubscribed.length === 0) {
        setNotifications([]);
      } else {
        apiClient
          .getRecentNotifications(20)
          .then((items) =>
            setNotifications(
              Array.isArray(items)
                ? items.filter((n) => currentSubscribed.includes(Number(n.anilistId)))
                : []
            )
          )
          .catch(() => {});
      }
    }
  };

  const handleOptionsOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setMoreSideOffset(computeNavBottomOffset(moreTriggerRef.current));
      setOptionsSubView('main');
    } else {
      setOptionsSubView('main');
    }
    setOptionsOpen(nextOpen);
  };

  const handleProfileOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setProfileSideOffset(computeNavBottomOffset(profileTriggerRef.current));
    }
    setProfileOpen(nextOpen);
  };

  const rollRandomAnime = () => {
    const popularAniListIds = [
      21, 16498, 11061, 1535, 99147, 5114, 101922, 20605, 113415, 140960,
      20, 1735, 269, 145132, 154587, 142838, 108465, 11757, 101347, 30,
    ];
    const pickedId = popularAniListIds[Math.floor(Math.random() * popularAniListIds.length)];
    setOptionsOpen(false);
    navigate(`/anime/${pickedId}`);
  };

  const navLinks = [
    { to: '/', label: t('nav.home'), tier: 1 },
    { to: '/anime', label: t('nav.browse'), tier: 1 },
    { to: '/schedule', label: t('nav.schedule'), tier: 1 },
    { to: '/latest', label: t('nav.latest'), tier: 1 },
    { to: '/genres', label: t('nav.genres'), tier: 2 },
    { to: '/library', label: t('nav.library'), tier: 1 },
    { to: '/anime?format=MOVIE', label: t('nav.movies'), tier: 3 },
  ];

  const subscribedNotifications = notifications.filter((n) =>
    subscribedIds.includes(Number(n.anilistId))
  );

  const watchlistCount = Object.keys(library.entries).length;
  const historyCount = library.history.length;

  const effectiveHidden = hidden && !pinnedOpen && !moreOpen && !notifOpen && !optionsOpen && !profileOpen;

  return (
    <header
      ref={headerRef}
      className="sitebar"
      data-scrolled={scrolled ? 'true' : 'false'}
      data-hidden={effectiveHidden ? 'true' : 'false'}
      data-over-art={overArt ? 'true' : 'false'}
      data-pinned={pinnedOpen ? 'true' : 'false'}
    >
      <div className="sitebar__shade" aria-hidden="true" />
      <BrandMark />

      <nav ref={navRef} className="sitebar__nav" aria-label="Primary navigation">
        <span
          className="sitebar__active-pill"
          aria-hidden="true"
          style={{
            transform: `translate3d(${activePill.left}px, 0, 0)`,
            width: `${activePill.width}px`,
            opacity: activePill.visible ? 1 : 0,
          }}
        />
        {navLinks.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            data-tier={item.tier}
            className="sitebar__link"
            aria-current={isNavActive(item.to) ? 'page' : undefined}
            onMouseEnter={() => prefetchRoute(item.to)}
            onFocus={() => prefetchRoute(item.to)}
          >
            {item.label}
          </Link>
        ))}

        <div className="sitebar__more">
          <GlassDropdownMenu tempo="quick" open={moreOpen} onOpenChange={setMoreOpen}>
            <GlassDropdownMenuTrigger className="sitebar__link !bg-transparent !border-transparent !px-2.5 !h-9">
              <span>{t('nav.more')}</span>
              <ChevronDown size={14} />
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent side="bottom" align="start" sideOffset={14} collisionPadding={16}>
              {navLinks
                .filter((x) => x.tier >= 2)
                .map((item) => (
                  <GlassDropdownMenuItem
                    key={item.to}
                    onSelect={() => navigate(item.to)}
                  >
                    <span>{item.label}</span>
                  </GlassDropdownMenuItem>
                ))}
            </GlassDropdownMenuContent>
          </GlassDropdownMenu>
        </div>
      </nav>

      <div className="sitebar__spacer" />

      <button
        type="button"
        className="sitebar__search"
        onClick={() => setSearchOpen(true)}
        aria-label={t('nav.searchPlaceholder')}
      >
        <Search size={15} />
        <span className="sitebar__search-label">{t('nav.searchPlaceholder')}</span>
        <kbd className="sitebar__kbd">/ or Ctrl + K</kbd>
      </button>

      <div className="sitebar__actions">
        <GlassMenu tempo="quick" open={notifOpen} onOpenChange={handleNotifOpenChange}>
          <GlassMenuTrigger
            ref={bellTriggerRef}
            variant="clear"
            transparency={0.18}
            blur={18}
            className="!w-[36px] !h-[36px] !min-w-[36px] !max-w-[36px] md:!w-[42px] md:!h-[42px] md:!min-w-[42px] md:!max-w-[42px] !px-0"
            aria-label="Episode notifications"
            title="Episode notifications"
          >
            <Bell size={18} />
            {subscribedNotifications.some((n) => new Date(n.availableAt).getTime() > lastSeenNotifAt) && (
              <span
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  top: 7,
                  right: 7,
                  width: 7,
                  height: 7,
                  borderRadius: '999px',
                  background: '#f43f5e',
                  boxShadow: '0 0 8px rgba(244, 63, 94, 0.85)',
                }}
              />
            )}
          </GlassMenuTrigger>
          <GlassMenuContent
            side="bottom"
            align="end"
            sideOffset={bellSideOffset}
            collisionPadding={16}
            scrollMode="full"
            className="lg-bell-popover !p-2"
          >
            <div className="yt-mmenu__section">
              <div className="yt-mmenu__heading">Subscribed Episode Alerts</div>
              {subscribedNotifications.length === 0 ? (
                <p className="lg-bell-popover__empty">
                  {subscribedIds.length === 0
                    ? 'No subscribed anime alerts yet. Click the Bell button on any anime to receive updates here.'
                    : 'No new episode drops from your subscribed anime yet.'}
                </p>
              ) : (
                <div className="lg-menu-scroll-inner">
                  {subscribedNotifications.map((n) => (
                    <GlassMenuItem
                      key={n.id}
                      className="yt-mmenu__row lg-bell-popover__row !h-auto !py-2"
                      onSelect={() => navigate(`/anime/${n.routeId}?ep=${n.episodeNumber}`)}
                    >
                      {n.posterUrl && (
                        <img
                          src={n.posterUrl}
                          alt=""
                          width={32}
                          height={44}
                          style={{ borderRadius: 4, objectFit: 'cover', flexShrink: 0 }}
                          loading="lazy"
                        />
                      )}
                      <div className="lg-bell-popover__text">
                        <div className="lg-bell-popover__title">
                          {n.animeTitle}
                        </div>
                        <div className="lg-bell-popover__sub">
                          Episode {n.episodeNumber} available · Subscribed
                        </div>
                      </div>
                    </GlassMenuItem>
                  ))}
                </div>
              )}
            </div>
          </GlassMenuContent>
        </GlassMenu>

        <div className="yt-mmenu">
          <GlassMenu tempo="quick" open={optionsOpen} onOpenChange={handleOptionsOpenChange}>
            <GlassMenuTrigger
              ref={moreTriggerRef}
              variant="clear"
              transparency={0.18}
              blur={18}
              className="!w-[36px] !h-[36px] !min-w-[36px] !max-w-[36px] md:!w-[42px] md:!h-[42px] md:!min-w-[42px] md:!max-w-[42px] !px-0"
              aria-label="More options"
              title="More"
            >
              <MoreVertical size={20} />
            </GlassMenuTrigger>
            <GlassMenuContent
              side="bottom"
              align="end"
              sideOffset={moreSideOffset}
              collisionPadding={16}
              scrollMode="full"
              className="lg-glass-menu-panel !w-[288px] !p-2"
            >
              {isMobileViewport && optionsSubView === 'language' ? (
                <GlassMenuGroup>
                  <button
                    type="button"
                    className="yt-mmenu__row lg-menu-drill-back"
                    onClick={() => setOptionsSubView('main')}
                  >
                    <ChevronLeft size={16} />
                    <span className="yt-mmenu__label">{t('menu.chooseLanguage')}</span>
                  </button>
                  <GlassMenuSeparator />
                  <GlassMenuRadioGroup
                    value={locale}
                    onValueChange={(nextLocale) => {
                      setLocale(nextLocale as typeof locale);
                    }}
                  >
                    {locales.map((loc) => {
                      const checked = loc.tag === locale;
                      return (
                        <GlassMenuRadioItem
                          key={loc.tag}
                          value={loc.tag}
                          closeOnSelect={false}
                          className="yt-mmenu__row yt-mmenu__row--choice"
                        >
                          <span className="yt-mmenu__tick">
                            {checked ? <Check size={14} /> : null}
                          </span>
                          <span className="yt-mmenu__label">{loc.label}</span>
                          <span className="yt-mmenu__value">{loc.tag}</span>
                        </GlassMenuRadioItem>
                      );
                    })}
                  </GlassMenuRadioGroup>
                </GlassMenuGroup>
              ) : isMobileViewport && optionsSubView === 'font' ? (
                <GlassMenuGroup>
                  <button
                    type="button"
                    className="yt-mmenu__row lg-menu-drill-back"
                    onClick={() => setOptionsSubView('main')}
                  >
                    <ChevronLeft size={16} />
                    <span className="yt-mmenu__label">Font Style</span>
                  </button>
                  <GlassMenuSeparator />
                  <GlassMenuRadioGroup
                    value={fontChoice}
                    onValueChange={(nextFont) => {
                      const fontId = nextFont as FontChoiceId;
                      applyFontPreference(fontId);
                      setFontChoice(fontId);
                      showToast(`Font changed to ${getFontOption(fontId).label}`);
                    }}
                  >
                    {FONT_OPTIONS.map((opt) => {
                      const checked = opt.id === fontChoice;
                      return (
                        <GlassMenuRadioItem
                          key={opt.id}
                          value={opt.id}
                          closeOnSelect={false}
                          className="yt-mmenu__row yt-mmenu__row--choice"
                        >
                          <span className="yt-mmenu__tick">
                            {checked ? <Check size={14} /> : null}
                          </span>
                          <span
                            className="yt-mmenu__label"
                            style={{ fontFamily: opt.fontFamily }}
                          >
                            {opt.label}
                          </span>
                        </GlassMenuRadioItem>
                      );
                    })}
                  </GlassMenuRadioGroup>
                </GlassMenuGroup>
              ) : (
                <>
                  <GlassMenuGroup>
                    <GlassMenuGroupLabel>{t('menu.explore')}</GlassMenuGroupLabel>
                    <GlassMenuItem className="yt-mmenu__row" onSelect={() => navigate('/schedule')}>
                      <Calendar size={16} />
                      <span className="yt-mmenu__label">{t('nav.schedule')}</span>
                    </GlassMenuItem>
                    <GlassMenuItem className="yt-mmenu__row" onSelect={() => navigate('/genres')}>
                      <LayoutGrid size={16} />
                      <span className="yt-mmenu__label">{t('nav.genres')}</span>
                    </GlassMenuItem>
                    <GlassMenuItem className="yt-mmenu__row" onSelect={() => navigate('/leaderboard')}>
                      <Trophy size={16} />
                      <span className="yt-mmenu__label">{t('nav.leaderboard')}</span>
                    </GlassMenuItem>
                    <GlassMenuItem className="yt-mmenu__row" onSelect={rollRandomAnime}>
                      <Dices size={16} />
                      <span className="yt-mmenu__label">{t('menu.rollRandom')}</span>
                    </GlassMenuItem>
                  </GlassMenuGroup>

                  <GlassMenuSeparator />

                  <GlassMenuGroup>
                    <GlassMenuGroupLabel>{t('menu.tools')}</GlassMenuGroupLabel>
                    <GlassMenuItem
                      className="yt-mmenu__row"
                      onSelect={() => {
                        showToast('Use your browser "Add to Home Screen" / Install App menu');
                      }}
                    >
                      <Download size={16} />
                      <span className="yt-mmenu__label">{t('menu.installApp')}</span>
                    </GlassMenuItem>
                  </GlassMenuGroup>

                  <GlassMenuSeparator />

                  <GlassMenuGroup>
                    <GlassMenuGroupLabel>{t('menu.preferences')}</GlassMenuGroupLabel>
                    {isMobileViewport ? (
                      <>
                        <button
                          type="button"
                          className="yt-mmenu__row lg-menu-drill-btn"
                          onClick={() => setOptionsSubView('language')}
                        >
                          <Globe size={16} />
                          <span className="yt-mmenu__label">{t('menu.language')}</span>
                          <span className="yt-mmenu__value">
                            <span>{localeEntry.label}</span>
                            <ChevronRight size={14} />
                          </span>
                        </button>
                        <button
                          type="button"
                          className="yt-mmenu__row lg-menu-drill-btn"
                          onClick={() => setOptionsSubView('font')}
                        >
                          <Type size={16} />
                          <span className="yt-mmenu__label">Font style</span>
                          <span className="yt-mmenu__value">
                            <span>{getFontOption(fontChoice).label.split('/')[0].trim()}</span>
                            <ChevronRight size={14} />
                          </span>
                        </button>
                      </>
                    ) : (
                      <>
                        <GlassMenuSub>
                          <GlassMenuSubTrigger className="yt-mmenu__row">
                            <Globe size={16} />
                            <span className="yt-mmenu__label">{t('menu.language')}</span>
                            <span className="yt-mmenu__value">
                              <span>{localeEntry.label}</span>
                              <ChevronRight size={14} />
                            </span>
                          </GlassMenuSubTrigger>
                          <GlassMenuSubContent
                            side="left"
                            align="start"
                            sideOffset={10}
                            collisionPadding={16}
                            className="lg-menu-subcontent !p-2"
                          >
                            <div className="yt-mmenu__heading">{t('menu.chooseLanguage')}</div>
                            <GlassMenuRadioGroup
                              value={locale}
                              onValueChange={(nextLocale) => {
                                setLocale(nextLocale as typeof locale);
                              }}
                            >
                              {locales.map((loc) => {
                                const checked = loc.tag === locale;
                                return (
                                  <GlassMenuRadioItem
                                    key={loc.tag}
                                    value={loc.tag}
                                    className="yt-mmenu__row yt-mmenu__row--choice"
                                  >
                                    <span className="yt-mmenu__tick">
                                      {checked ? <Check size={14} /> : null}
                                    </span>
                                    <span className="yt-mmenu__label">{loc.label}</span>
                                    <span className="yt-mmenu__value">{loc.tag}</span>
                                  </GlassMenuRadioItem>
                                );
                              })}
                            </GlassMenuRadioGroup>
                          </GlassMenuSubContent>
                        </GlassMenuSub>

                        <GlassMenuSub>
                          <GlassMenuSubTrigger className="yt-mmenu__row">
                            <Type size={16} />
                            <span className="yt-mmenu__label">Font style</span>
                            <span className="yt-mmenu__value">
                              <span>{getFontOption(fontChoice).label.split('/')[0].trim()}</span>
                              <ChevronRight size={14} />
                            </span>
                          </GlassMenuSubTrigger>
                          <GlassMenuSubContent
                            side="left"
                            align="start"
                            sideOffset={10}
                            collisionPadding={16}
                            className="lg-menu-subcontent !p-2"
                          >
                            <div className="yt-mmenu__heading">Font Style</div>
                            <GlassMenuRadioGroup
                              value={fontChoice}
                              onValueChange={(nextFont) => {
                                const fontId = nextFont as FontChoiceId;
                                applyFontPreference(fontId);
                                setFontChoice(fontId);
                                showToast(`Font changed to ${getFontOption(fontId).label}`);
                              }}
                            >
                              {FONT_OPTIONS.map((opt) => {
                                const checked = opt.id === fontChoice;
                                return (
                                  <GlassMenuRadioItem
                                    key={opt.id}
                                    value={opt.id}
                                    closeOnSelect={false}
                                    className="yt-mmenu__row yt-mmenu__row--choice"
                                  >
                                    <span className="yt-mmenu__tick">
                                      {checked ? <Check size={14} /> : null}
                                    </span>
                                    <span
                                      className="yt-mmenu__label"
                                      style={{ fontFamily: opt.fontFamily }}
                                    >
                                      {opt.label}
                                    </span>
                                  </GlassMenuRadioItem>
                                );
                              })}
                            </GlassMenuRadioGroup>
                          </GlassMenuSubContent>
                        </GlassMenuSub>
                      </>
                    )}

                    <GlassMenuItem className="yt-mmenu__row" onSelect={() => navigate('/settings')}>
                      <Settings size={16} />
                      <span className="yt-mmenu__label">{t('nav.settings')}</span>
                    </GlassMenuItem>
                  </GlassMenuGroup>
                </>
              )}

              <GlassMenuSeparator />

              <GlassMenuGroup>
                <GlassMenuGroupLabel>{t('menu.help')}</GlassMenuGroupLabel>
                <GlassMenuItem
                  className="yt-mmenu__row"
                  onSelect={() => setReportOpen(true)}
                >
                  <Flag size={16} />
                  <span className="yt-mmenu__label">{t('menu.report')}</span>
                </GlassMenuItem>
                <GlassMenuItem
                  className="yt-mmenu__row"
                  onSelect={() => setRequestAnimeOpen(true)}
                >
                  <MessageSquarePlus size={16} />
                  <span className="yt-mmenu__label">{t('menu.requestAnime')}</span>
                </GlassMenuItem>
              </GlassMenuGroup>

              <div className="yt-mmenu__foot">
                <Link to="/about" onClick={() => setOptionsOpen(false)}>
                  {t('menu.about')}
                </Link>
                <span className="yt-mmenu__dot" />
                <Link to="/terms" onClick={() => setOptionsOpen(false)}>
                  {t('menu.terms')}
                </Link>
                <span className="yt-mmenu__dot" />
                <Link to="/privacy" onClick={() => setOptionsOpen(false)}>
                  {t('menu.privacy')}
                </Link>
              </div>
            </GlassMenuContent>
          </GlassMenu>
        </div>

        {user ? (
          <GlassMenu tempo="quick" open={profileOpen} onOpenChange={handleProfileOpenChange}>
            <GlassMenuTrigger
              ref={profileTriggerRef}
              variant="clear"
              transparency={0.18}
              blur={18}
              className="yt-pmenu__trigger !h-[36px] !w-[36px] !min-w-[36px] !max-w-[36px] !p-0 md:!h-[42px] md:!w-auto md:!min-w-0 md:!max-w-none md:!pl-[6px] md:!pr-[14px]"
              aria-label="Account menu"
            >
              <AvatarBadge
                username={user.username}
                avatar={user.avatar}
                color={user.accentColor}
                size={26}
                frameStyle={user.frameStyle}
              />
              <span className="yt-pmenu__trigger-name">{user.username}</span>
            </GlassMenuTrigger>
            <GlassMenuContent
              side="bottom"
              align="end"
              sideOffset={profileSideOffset}
              collisionPadding={16}
              scrollMode="full"
              className="lg-glass-menu-panel !w-[288px] !p-2"
              style={{ ['--pm-hue' as string]: user.accentColor || '#8ac4ff' }}
            >
              <div className="yt-pmenu__card">
                <Link
                  to="/profile"
                  className="yt-pmenu__who"
                  onClick={() => setProfileOpen(false)}
                >
                  <AvatarBadge
                    username={user.username}
                    avatar={user.avatar}
                    color={user.accentColor}
                    size={44}
                    frameStyle={user.frameStyle}
                  />
                  <div className="yt-pmenu__ident">
                    <p className="yt-pmenu__name">
                      {user.username}{' '}
                      {user.isVip && (
                        <span
                          style={{
                            fontSize: 10,
                            padding: '2px 5px',
                            borderRadius: 5,
                            background: 'rgba(138,196,255,0.2)',
                            color: '#9fd0ff',
                            marginLeft: 4,
                          }}
                        >
                          VIP
                        </span>
                      )}
                    </p>
                    <span className="yt-pmenu__handle">{user.handle}</span>
                  </div>
                </Link>
                <div className="yt-pmenu__level">
                  <span className="yt-pmenu__level-lv">Level {user.level}</span>
                  <span className="yt-pmenu__level-xp">
                    {user.xp.toLocaleString()} / {user.nextLevelXp.toLocaleString()} XP
                  </span>
                  <div className="yt-pmenu__level-track">
                    <span
                      className="yt-pmenu__level-fill"
                      style={{ width: `${Math.min(100, (user.xp / user.nextLevelXp) * 100)}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="yt-pmenu__tiles">
                <Link
                  to="/library"
                  className="yt-pmenu__tile"
                  onClick={() => setProfileOpen(false)}
                >
                  <Bookmark size={16} />
                  <span>Library ({watchlistCount})</span>
                </Link>
                <Link
                  to="/library?tab=history"
                  className="yt-pmenu__tile"
                  onClick={() => setProfileOpen(false)}
                >
                  <Video size={16} />
                  <span>History ({historyCount})</span>
                </Link>
              </div>

              <div className="yt-pmenu__group">
                <GlassMenuItem className="yt-pmenu__row" onSelect={() => navigate('/profile')}>
                  <Sparkles size={16} />
                  <span>Profile &amp; badges</span>
                </GlassMenuItem>
                <GlassMenuItem className="yt-pmenu__row" onSelect={() => navigate('/settings')}>
                  <Settings size={16} />
                  <span>{t('nav.settings')}</span>
                </GlassMenuItem>
                <GlassMenuItem className="yt-pmenu__row" onSelect={() => navigate('/leaderboard')}>
                  <Trophy size={16} />
                  <span>{t('nav.leaderboard')}</span>
                </GlassMenuItem>
                <GlassMenuItem className="yt-pmenu__row" onSelect={() => navigate('/settings?section=account')}>
                  <ShieldCheck size={16} />
                  <span>Sync &amp; privacy</span>
                </GlassMenuItem>
              </div>

              <GlassMenuSeparator />

              <div className="yt-pmenu__group">
                <GlassMenuItem
                  destructive
                  className="yt-pmenu__row yt-pmenu__row--danger"
                  onSelect={signOut}
                >
                  <LogOut size={16} />
                  <span>Sign out</span>
                </GlassMenuItem>
              </div>
            </GlassMenuContent>
          </GlassMenu>
        ) : (
          <CrystalGlassButton
            type="button"
            variant="clear"
            transparency={0.18}
            blur={18}
            className="yt-signin !h-[42px] !px-4"
            onClick={() => setAuthOpen(true)}
          >
            <span className="yt-signin__glyph" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                <path d="M12 1C5.925 1 1 5.925 1 12s4.925 11 11 11 11-4.925 11-11S18.075 1 12 1Zm0 2a9 9 0 016.447 15.276 7 7 0 00-12.895 0A9 9 0 0112 3Zm0 2a4 4 0 100 8 4 4 0 000-8Zm0 2a2 2 0 110 4 2 2 0 010-4Zm-.1 9.001L11.899 16a5 5 0 014.904 3.61A8.96 8.96 0 0112 21a8.96 8.96 0 01-4.804-1.391 5 5 0 014.704-3.608Z" />
              </svg>
            </span>
            <span>{t('nav.signIn')}</span>
          </CrystalGlassButton>
        )}
      </div>
    </header>
  );
};

export const MobileTabBar: React.FC = () => {
  const { t, setSearchOpen, searchOpen, library } = useApp();
  const { pathname } = useLocation();
  const savedCount = Object.keys(library.entries).length;

  const isHome = pathname === '/' && !searchOpen;
  const isBrowse = (pathname === '/anime' || pathname.startsWith('/anime/') || pathname === '/genres') && !searchOpen;
  const isLatest = pathname === '/latest' && !searchOpen;
  const isLibrary = pathname.startsWith('/library') && !searchOpen;

  return (
    <nav className="mobile-tabbar" aria-label="Mobile navigation dock">
      <Link to="/" className={`mobile-tabbar__btn ${isHome ? 'active' : ''}`} aria-current={isHome ? 'page' : undefined}>
        <span className="mobile-tabbar__icon">
          <Home size={20} strokeWidth={isHome ? 2.2 : 1.8} fill={isHome ? 'currentColor' : 'none'} />
        </span>
        <span className="mobile-tabbar__label">{t('nav.home')}</span>
      </Link>

      <Link
        to="/anime"
        className={`mobile-tabbar__btn ${isBrowse ? 'active' : ''}`}
        aria-current={isBrowse ? 'page' : undefined}
        onMouseEnter={() => prefetchRoute('/anime')}
        onFocus={() => prefetchRoute('/anime')}
      >
        <span className="mobile-tabbar__icon">
          <LayoutGrid size={20} strokeWidth={isBrowse ? 2.2 : 1.8} />
        </span>
        <span className="mobile-tabbar__label">{t('nav.browse')}</span>
      </Link>

      <Link
        to="/latest"
        className={`mobile-tabbar__btn ${isLatest ? 'active' : ''}`}
        aria-current={isLatest ? 'page' : undefined}
        onMouseEnter={() => prefetchRoute('/latest')}
        onFocus={() => prefetchRoute('/latest')}
      >
        <span className="mobile-tabbar__icon">
          <Clock size={20} strokeWidth={isLatest ? 2.2 : 1.8} />
        </span>
        <span className="mobile-tabbar__label">{t('nav.latest')}</span>
      </Link>

      <button
        type="button"
        className={`mobile-tabbar__btn mobile-tabbar__btn--search ${searchOpen ? 'active' : ''}`}
        onClick={() => setSearchOpen(true)}
        aria-label="Search anime"
      >
        <span className="mobile-tabbar__icon">
          <Search size={20} strokeWidth={2.0} />
        </span>
        <span className="mobile-tabbar__label">Search</span>
      </button>

      <Link
        to="/library"
        className={`mobile-tabbar__btn ${isLibrary ? 'active' : ''}`}
        aria-current={isLibrary ? 'page' : undefined}
        onMouseEnter={() => prefetchRoute('/library')}
        onFocus={() => prefetchRoute('/library')}
      >
        <span className="mobile-tabbar__icon">
          <Bookmark size={20} strokeWidth={isLibrary ? 2.2 : 1.8} fill={isLibrary ? 'currentColor' : 'none'} />
          {savedCount > 0 && <span className="mobile-tabbar__badge">{savedCount > 99 ? '99' : savedCount}</span>}
        </span>
        <span className="mobile-tabbar__label">{t('nav.library')}</span>
      </Link>
    </nav>
  );
};

export const SiteFooter: React.FC = () => {
  const { t } = useApp();

  return (
    <footer className="site-footer">
      <div className="app-content-frame site-footer__inner">
        <div className="site-footer__top">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: '36rem' }}>
            <BrandFooterLockup />
            <p className="site-footer__tagline">{t('footer.tagline')}</p>
            <nav className="site-footer__nav" aria-label="Footer navigation">
              <Link to="/about">{t('menu.about')}</Link>
              <Link to="/terms">{t('menu.terms')}</Link>
              <Link to="/privacy">{t('menu.privacy')}</Link>
              <Link to="/terms#dmca">DMCA</Link>
              <Link to="/developers">Developers</Link>
            </nav>
          </div>

          <nav className="site-footer__nav site-footer__nav--discover" aria-label="Discover links">
            <Link to="/anime">{t('nav.browse')}</Link>
            <Link to="/schedule">{t('nav.schedule')}</Link>
            <Link to="/latest">{t('nav.latest')}</Link>
            <Link to="/genres">{t('nav.genres')}</Link>
            <Link to="/leaderboard">{t('nav.leaderboard')}</Link>
          </nav>
        </div>

        <div className="site-footer__bottom">
          <p className="site-footer__disclaimer">
            7Anime does not host any media files. It provides links to third-party services. Legal
            concerns about those files should be addressed directly to the hosts and providers
            responsible for them. 7Anime bears no responsibility for media displayed by those providers.
          </p>
          <div className="site-footer__meta">
            <a
              href="https://discord.gg/HAESxFREJ"
              target="_blank"
              rel="noreferrer"
              className="site-footer__discord"
              aria-label="Discord"
              title="Discord"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M20.317 4.3698a19.7913 19.7913 0 0 0-4.8851-1.5152.0741.0741 0 0 0-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 0 0-.0785-.037 19.7363 19.7363 0 0 0-4.8852 1.515.0699.0699 0 0 0-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 0 0 .0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 0 0 .0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 0 0-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 0 1-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 0 1 .0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 0 1 .0785.0095c.1202.099.246.198.3728.2924a.077.077 0 0 1-.0066.1276 12.2986 12.2986 0 0 1-1.873.8914.0766.0766 0 0 0-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 0 0 .0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 0 0 .0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 0 0-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
              </svg>
            </a>
            <p className="site-footer__copy">© {new Date().getFullYear()} 7Anime</p>
          </div>
        </div>
      </div>
    </footer>
  );
};

export const ToastPresenter: React.FC = () => {
  const { toast } = useApp();
  if (!toast) return null;

  return createPortal(
    <div
      className="app-toast"
      data-tone={toast.tone}
      role="status"
      aria-live="polite"
    >
      {toast.text}
    </div>,
    document.body
  );
};
