import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { AppProvider, useApp } from '@/src/context/AppContext';
import {
  MobileTabBar,
  SiteFooter,
  SiteHeader,
  ToastPresenter,
} from '@/src/components/SiteHeader';

import { HomePage } from '@/src/pages/HomePage';

// Lazy-load non-home routes to keep the initial '/' bundle fast
const BrowsePage = lazy(() => import('@/src/pages/BrowsePage').then((m) => ({ default: m.BrowsePage })));
const SchedulePage = lazy(() => import('@/src/pages/SchedulePage').then((m) => ({ default: m.SchedulePage })));
const LatestPage = lazy(() => import('@/src/pages/LatestPage').then((m) => ({ default: m.LatestPage })));
const GenresPage = lazy(() => import('@/src/pages/GenresPage').then((m) => ({ default: m.GenresPage })));
const LibraryPage = lazy(() => import('@/src/pages/LibraryPage').then((m) => ({ default: m.LibraryPage })));
const WatchTogetherPage = lazy(() => import('@/src/pages/WatchTogetherPage').then((m) => ({ default: m.WatchTogetherPage })));
const LeaderboardPage = lazy(() => import('@/src/pages/LeaderboardPage').then((m) => ({ default: m.LeaderboardPage })));
const AnimeDetailPage = lazy(() => import('@/src/pages/AnimeDetailPage').then((m) => ({ default: m.AnimeDetailPage })));
const WatchPage = lazy(() => import('@/src/pages/WatchPage').then((m) => ({ default: m.WatchPage })));
const SettingsPage = lazy(() => import('@/src/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const ProfilePage = lazy(() => import('@/src/pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const AboutPage = lazy(() => import('@/src/pages/DocsPages').then((m) => ({ default: m.AboutPage })));
const DevelopersPage = lazy(() => import('@/src/pages/DocsPages').then((m) => ({ default: m.DevelopersPage })));
const NotFoundPage = lazy(() => import('@/src/pages/DocsPages').then((m) => ({ default: m.NotFoundPage })));
const PrivacyPage = lazy(() => import('@/src/pages/DocsPages').then((m) => ({ default: m.PrivacyPage })));
const SearchPage = lazy(() => import('@/src/pages/DocsPages').then((m) => ({ default: m.SearchPage })));
const TermsPage = lazy(() => import('@/src/pages/DocsPages').then((m) => ({ default: m.TermsPage })));

// Lazy-load portaled modals and drawers on first interaction
const SearchModal = lazy(() => import('@/src/components/SearchModal').then((m) => ({ default: m.SearchModal })));
const ChatDrawer = lazy(() => import('@/src/components/ChatDrawer').then((m) => ({ default: m.ChatDrawer })));
const AuthModal = lazy(() => import('@/src/components/Dialogs').then((m) => ({ default: m.AuthModal })));
const ReportModal = lazy(() => import('@/src/components/Dialogs').then((m) => ({ default: m.ReportModal })));
const RequestAnimeDialog = lazy(() => import('@/src/components/Dialogs').then((m) => ({ default: m.RequestAnimeDialog })));

import { computeNavbarScrollState } from '@/src/utils/navbarScroll';
import { parseAnimeEpQuery } from '@/src/utils/homeSchedule';

function useMountedOnce(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open && !mounted) setMounted(true);
  }, [open, mounted]);
  return mounted;
}

const RouteFallback: React.FC = () => (
  <div className="page-shell" style={{ minHeight: '60vh' }} aria-busy="true" />
);

const AnimeOrWatchRoute: React.FC = () => {
  const { search } = useLocation();
  const ep = parseAnimeEpQuery(search);
  return ep !== null ? <WatchPage /> : <AnimeDetailPage />;
};

const AppLayout: React.FC = () => {
  const { searchOpen, chatOpen, authOpen, reportOpen, requestAnimeOpen } = useApp();
  const mountSearch = useMountedOnce(searchOpen);
  const mountChat = useMountedOnce(chatOpen);
  const mountAuth = useMountedOnce(authOpen);
  const mountReport = useMountedOnce(reportOpen);
  const mountRequest = useMountedOnce(requestAnimeOpen);
  const { pathname, search } = useLocation();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTopRef = useRef(0);
  const [scrolled, setScrolled] = useState(false);
  const [headerHidden, setHeaderHidden] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [watchNavCollapsed, setWatchNavCollapsed] = useState(false);
  const [isDocFullscreen, setIsDocFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  const epQuery = parseAnimeEpQuery(search);
  const pageTag = pathname === '/' ? 'home' : pathname.split('/')[1] || 'home';
  const isWatchRoute =
    /^\/(anime|ani|watch)\/[^/]+\/\d+/.test(pathname) ||
    (/^\/(anime|ani|watch)\/[^/]+$/.test(pathname) && epQuery !== null);
  const overArt =
    pathname === '/' ||
    (/^\/(anime|ani)\/[^/]+$/.test(pathname) && epQuery === null);

  useEffect(() => {
    const onFullscreen = () => {
      setIsDocFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => document.removeEventListener('fullscreenchange', onFullscreen);
  }, []);

  // Reset collapsible navbar automatically when leaving watch routes (session watch preference only)
  useEffect(() => {
    if (!isWatchRoute && watchNavCollapsed) {
      setWatchNavCollapsed(false);
    }
  }, [isWatchRoute, watchNavCollapsed]);

  // Allow Escape to restore hidden navbar cleanly when no player menu or modal is open
  useEffect(() => {
    if (!isWatchRoute || !watchNavCollapsed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (
        document.fullscreenElement ||
        searchOpen ||
        chatOpen ||
        authOpen ||
        reportOpen ||
        requestAnimeOpen ||
        document.querySelector('.gp-invideo-menu, .gp-invideo-settings')
      ) {
        return;
      }
      setWatchNavCollapsed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isWatchRoute, watchNavCollapsed, searchOpen, chatOpen, authOpen, reportOpen, requestAnimeOpen]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: 0 });
    lastScrollTopRef.current = 0;
    setScrolled(false);
    setHeaderHidden(false);
  }, [pathname, epQuery]);

  useEffect(() => {
    if (pinnedOpen || headerMenuOpen) {
      setHeaderHidden(false);
    }
  }, [pinnedOpen, headerMenuOpen]);

  const effectiveNavCollapsed = isWatchRoute && watchNavCollapsed;

  return (
    <div
      className="app"
      data-watch-nav-collapsed={effectiveNavCollapsed ? 'true' : 'false'}
    >
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      <SiteHeader
        scrolled={scrolled}
        hidden={headerHidden}
        overArt={overArt}
        pinnedOpen={pinnedOpen}
        forceHidden={effectiveNavCollapsed}
        onTogglePin={() => setPinnedOpen((p) => !p)}
        onMenuOpenChange={setHeaderMenuOpen}
      />

      {isWatchRoute && !isDocFullscreen && (
        <button
          type="button"
          className={`nav-collapse-tab${effectiveNavCollapsed ? ' is-collapsed' : ''}`}
          onClick={() => setWatchNavCollapsed((v) => !v)}
          aria-label={effectiveNavCollapsed ? 'Show navigation' : 'Hide navigation'}
          aria-pressed={effectiveNavCollapsed}
          title={effectiveNavCollapsed ? 'Show navigation' : 'Hide navigation'}
        >
          {effectiveNavCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          <span className="nav-collapse-tab__text">
            {effectiveNavCollapsed ? 'Show navigation' : 'Hide navigation'}
          </span>
        </button>
      )}

      <main
        id="main-content"
        ref={scrollRef}
        className="content browse-scroll"
        data-page={pageTag}
        onScroll={(e) => {
          const top = (e.currentTarget as HTMLDivElement).scrollTop;
          const next = computeNavbarScrollState({
            scrollTop: top,
            prevScrollTop: lastScrollTopRef.current,
            wasHidden: headerHidden,
            isPinned: pinnedOpen,
            hasOpenMenu: headerMenuOpen,
          });
          lastScrollTopRef.current = next.nextPrevScrollTop;
          setScrolled(next.scrolled);
          setHeaderHidden(next.hidden);
        }}
      >
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/anime" element={<BrowsePage />} />
            <Route path="/schedule" element={<SchedulePage />} />
            <Route path="/discover" element={<Navigate to="/anime" replace />} />
            <Route path="/latest" element={<LatestPage />} />
            <Route path="/genres" element={<GenresPage />} />
            <Route path="/manga" element={<Navigate to="/anime" replace />} />
            <Route path="/manga/*" element={<Navigate to="/anime" replace />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/watchlist" element={<Navigate to="/library" replace />} />
            <Route path="/history" element={<Navigate to="/library" replace />} />
            <Route path="/downloads" element={<Navigate to="/library" replace />} />
            <Route path="/community" element={<Navigate to="/" replace />} />
            <Route path="/community/*" element={<Navigate to="/" replace />} />
            <Route path="/watch-together" element={<WatchTogetherPage />} />
            <Route path="/watch-together/:code" element={<WatchTogetherPage />} />
            <Route path="/leaderboard" element={<LeaderboardPage />} />
            <Route path="/anime/:id" element={<AnimeOrWatchRoute />} />
            <Route path="/ani/:id" element={<AnimeOrWatchRoute />} />
            <Route path="/watch/:id" element={<AnimeOrWatchRoute />} />
            <Route path="/anime/:id/:episode" element={<WatchPage />} />
            <Route path="/ani/:id/:episode" element={<WatchPage />} />
            <Route path="/watch/:id/:episode" element={<WatchPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/appearance" element={<Navigate to="/settings" replace />} />
            <Route path="/settings/sync" element={<Navigate to="/settings" replace />} />
            <Route path="/sync" element={<Navigate to="/settings" replace />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/user/:username" element={<ProfilePage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/developers" element={<DevelopersPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>

        <SiteFooter />
      </main>

      <MobileTabBar />

      {/* Portaled Overlays */}
      <Suspense fallback={null}>
        {mountSearch && <SearchModal />}
        {mountChat && <ChatDrawer />}
        {mountAuth && <AuthModal />}
        {mountReport && <ReportModal />}
        {mountRequest && <RequestAnimeDialog />}
      </Suspense>
      <ToastPresenter />
    </div>
  );
};

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <AppLayout />
      </BrowserRouter>
    </AppProvider>
  );
}
