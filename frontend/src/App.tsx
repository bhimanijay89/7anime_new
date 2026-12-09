import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from '@/src/context/AppContext';
import {
  MobileTabBar,
  SiteFooter,
  SiteHeader,
  ToastPresenter,
} from '@/src/components/SiteHeader';

import { HomePage } from '@/src/pages/HomePage';

import { routeLoaders } from '@/src/utils/routePrefetch';

// Lazy-load non-home routes to keep the initial '/' bundle fast
const BrowsePage = lazy(routeLoaders.browse);
const SchedulePage = lazy(routeLoaders.schedule);
const LatestPage = lazy(routeLoaders.latest);
const GenresPage = lazy(routeLoaders.genres);
const LibraryPage = lazy(routeLoaders.library);
const WatchTogetherPage = lazy(routeLoaders.watchTogether);
const LeaderboardPage = lazy(routeLoaders.leaderboard);
const AnimeDetailPage = lazy(routeLoaders.animeDetail);
const WatchPage = lazy(routeLoaders.watch);
const SettingsPage = lazy(routeLoaders.settings);
const ProfilePage = lazy(routeLoaders.profile);
const ResetPasswordPage = lazy(routeLoaders.resetPassword);
const AboutPage = lazy(() => routeLoaders.docs().then((m) => ({ default: m.AboutPage })));
const DevelopersPage = lazy(() => routeLoaders.docs().then((m) => ({ default: m.DevelopersPage })));
const NotFoundPage = lazy(() => routeLoaders.docs().then((m) => ({ default: m.NotFoundPage })));
const PrivacyPage = lazy(() => routeLoaders.docs().then((m) => ({ default: m.PrivacyPage })));
const SearchPage = lazy(() => routeLoaders.docs().then((m) => ({ default: m.SearchPage })));
const TermsPage = lazy(() => routeLoaders.docs().then((m) => ({ default: m.TermsPage })));

// Lazy-load portaled modals and drawers on first interaction
const SearchModal = lazy(() => import('@/src/components/SearchModal').then((m) => ({ default: m.SearchModal })));
const AuthModal = lazy(() => import('@/src/components/Dialogs').then((m) => ({ default: m.AuthModal })));
const ReportModal = lazy(() => import('@/src/components/Dialogs').then((m) => ({ default: m.ReportModal })));
const RequestAnimeDialog = lazy(() => import('@/src/components/Dialogs').then((m) => ({ default: m.RequestAnimeDialog })));

import { computeNavbarScrollState } from '@/src/utils/navbarScroll';
import { parseAnimeEpQuery } from '@/src/utils/homeSchedule';
import { applyFontPreference, getSavedFontChoice } from '@/src/utils/fontPreferences';
import { LiquidDefs } from '@/src/components/liquid-glass/LiquidDefs';
import { LiquidSplash } from '@/src/components/liquid-glass/LiquidSplash';
import { DynamicIsland } from '@/src/components/liquid-glass/DynamicIsland';
import { ShockwaveOverlay } from '@/src/components/liquid-glass/ShockwaveEffect';

function getNavTabIndex(pathname: string, search: string): number | null {
  if (pathname === '/') return 0;
  if (pathname === '/anime') {
    const params = new URLSearchParams(search);
    return params.get('format') === 'MOVIE' ? 6 : 1;
  }
  if (pathname === '/schedule') return 2;
  if (pathname === '/latest') return 3;
  if (pathname === '/genres') return 4;
  if (pathname.startsWith('/library')) return 5;
  return null;
}

function useMountedOnce(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open && !mounted) setMounted(true);
  }, [open, mounted]);
  return mounted;
}

import { GridSkeleton } from '@/src/components/Skeletons';

const RouteFallback: React.FC = () => (
  <div className="page-shell" style={{ minHeight: '60vh' }} aria-busy="true">
    <GridSkeleton count={12} />
  </div>
);

const AnimeOrWatchRoute: React.FC = () => {
  const { search } = useLocation();
  const ep = parseAnimeEpQuery(search);
  return ep !== null ? <WatchPage /> : <AnimeDetailPage />;
};

const AppLayout: React.FC = () => {
  const { searchOpen, authOpen, reportOpen, requestAnimeOpen } = useApp();
  const mountSearch = useMountedOnce(searchOpen);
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

  const epQuery = parseAnimeEpQuery(search);
  const pageTag = pathname === '/' ? 'home' : pathname.split('/')[1] || 'home';
  const overArt =
    pathname === '/' ||
    (/^\/(anime|ani)\/[^/]+$/.test(pathname) && epQuery === null);

  const navIndex = getNavTabIndex(pathname, search);
  const routeGroupKey =
    pathname === '/anime'
      ? `/anime:${new URLSearchParams(search).get('format') === 'MOVIE' ? 'MOVIE' : 'ALL'}`
      : pathname;
  const prevNavRef = useRef<{ key: string; index: number | null }>({
    key: routeGroupKey,
    index: navIndex,
  });
  const slideDir: 'forward' | 'backward' | 'neutral' = (() => {
    const prev = prevNavRef.current;
    if (prev.key === routeGroupKey) return 'neutral';
    if (prev.index !== null && navIndex !== null && prev.index !== navIndex) {
      return navIndex > prev.index ? 'forward' : 'backward';
    }
    return 'neutral';
  })();

  useEffect(() => {
    prevNavRef.current = { key: routeGroupKey, index: navIndex };
  }, [routeGroupKey, navIndex]);

  useEffect(() => {
    applyFontPreference(getSavedFontChoice(), false);
  }, []);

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

  return (
    <div className="app">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      <SiteHeader
        scrolled={scrolled}
        hidden={headerHidden}
        overArt={overArt}
        pinnedOpen={pinnedOpen}
        onTogglePin={() => setPinnedOpen((p) => !p)}
        onMenuOpenChange={setHeaderMenuOpen}
      />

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
        <div key={routeGroupKey} className={`lg-page-stage lg-page-stage--${slideDir}`} data-lg-stagger="">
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
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/update-password" element={<ResetPasswordPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/developers" element={<DevelopersPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </div>

        <SiteFooter />
      </main>

      <MobileTabBar />

      {/* Portaled Overlays */}
      <Suspense fallback={null}>
        {mountSearch && <SearchModal />}
        {mountAuth && <AuthModal />}
        {mountReport && <ReportModal />}
        {mountRequest && <RequestAnimeDialog />}
      </Suspense>
      <ToastPresenter />
      <DynamicIsland />
      <LiquidDefs />
      <ShockwaveOverlay />
      <LiquidSplash />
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
