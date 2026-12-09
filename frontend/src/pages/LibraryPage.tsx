import React, { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Folder,
  FolderPlus,
  Heart,
  History,
  LogIn,
  PauseCircle,
  Play,
  PlayCircle,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useApp } from '@/src/context/AppContext';
import { findAnimeByParam } from '@/src/data/catalogService';
import { buildFallbackAnimeTitle, resolveLibraryStatusView } from '@/src/utils/libraryStore';
import type { WatchStatus } from '@/src/types/user';
import { AnimeCard } from '@/src/components/AnimeCard';
import { formatTimeSec } from '@/src/components/BrandMark';
import {
  getOptimizedThumbProps,
  handleOptimizedImageError,
} from '@/src/utils/optimizeImage';
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from '@/src/components/liquid-glass';

type StatusTab = WatchStatus;
type CollectionTab = 'recent' | 'folders' | 'liked' | 'history' | 'watch_time' | 'import';
type LibraryTab = StatusTab | CollectionTab;

const STATUS_CATALOGS: {
  status: StatusTab;
  label: string;
  description: string;
  emptyText: string;
  icon: React.ReactNode;
}[] = [
  {
    status: 'watching',
    label: 'Watching',
    description: 'Series and films you are currently following.',
    emptyText: 'No anime in Watching yet. Use the + menu on any title to track it here.',
    icon: <PlayCircle size={15} />,
  },
  {
    status: 'plan',
    label: 'Plan to Watch',
    description: 'Bookmarked anime queued up for your next binge.',
    emptyText: 'Your Plan to Watch catalog is empty. Add titles you want to watch next.',
    icon: <Bookmark size={15} />,
  },
  {
    status: 'completed',
    label: 'Completed',
    description: 'Finished series and movies you have completed.',
    emptyText: 'No completed anime yet. Move finished titles here anytime.',
    icon: <CheckCircle2 size={15} />,
  },
  {
    status: 'on_hold',
    label: 'On Hold',
    description: 'Paused shows waiting until you are ready to resume.',
    emptyText: 'No paused titles right now.',
    icon: <PauseCircle size={15} />,
  },
  {
    status: 'dropped',
    label: 'Dropped',
    description: 'Titles you decided not to continue watching.',
    emptyText: 'No dropped anime recorded.',
    icon: <XCircle size={15} />,
  },
];

const VALID_TABS = new Set<LibraryTab>([
  'watching',
  'plan',
  'completed',
  'on_hold',
  'dropped',
  'recent',
  'folders',
  'liked',
  'history',
  'watch_time',
  'import',
]);

function normalizeTabParam(raw: string | null): LibraryTab {
  if (!raw || raw === 'watchlist' || raw === 'manga') return 'watching';
  if (raw === 'plan_to_watch') return 'plan';
  return VALID_TABS.has(raw as LibraryTab) ? (raw as LibraryTab) : 'watching';
}

export const LibraryPage: React.FC = () => {
  const {
    t,
    user,
    authInitializing,
    setAuthOpen,
    library,
    libraryLoading,
    libraryError,
    refreshLibrary,
    setAnimeStatus,
    removeAnimeFromLibrary,
    addLibraryFolder,
    deleteLibraryFolder,
    clearHistory,
    importBackupJson,
    exportStorageJson,
    watchTimeMinutes,
    showToast,
  } = useApp();

  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = normalizeTabParam(searchParams.get('tab'));
  const [newFolderName, setNewFolderName] = useState('');
  const [importText, setImportText] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const setTab = (tab: LibraryTab) => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'watching') next.delete('tab');
    else next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  const { itemsByStatus, statusCounts, totalCount: totalSavedCount } = useMemo(
    () => resolveLibraryStatusView(library.entries, (routeId, animeId) => findAnimeByParam(routeId, animeId)),
    [library.entries]
  );

  // Derived strictly from actual episode/watch-history activity, deduplicated per anime and sorted newest first
  const recentlyWatchedItems = useMemo(() => {
    const dedup = new Map<string, (typeof library.history)[number]>();
    const sorted = [...library.history].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    for (const item of sorted) {
      if (!dedup.has(item.routeId)) {
        dedup.set(item.routeId, item);
      }
    }
    return Array.from(dedup.values())
      .map((entry) => ({
        history: entry,
        anime: findAnimeByParam(entry.routeId) ?? buildFallbackAnimeTitle({ routeId: entry.routeId }),
      }))
      .filter((pair): pair is { history: (typeof library.history)[number]; anime: NonNullable<typeof pair.anime> } =>
        Boolean(pair.anime)
      );
  }, [library.history]);

  const likedAnimes = useMemo(
    () =>
      library.likedIds
        .map((id) => findAnimeByParam(id) ?? buildFallbackAnimeTitle({ routeId: id }))
        .filter((a): a is NonNullable<typeof a> => Boolean(a)),
    [library.likedIds]
  );

  const activeStatusMeta = STATUS_CATALOGS.find((s) => s.status === activeTab) ?? null;

  const activeStatusItems = useMemo(
    () => (activeStatusMeta ? itemsByStatus[activeStatusMeta.status] : []),
    [activeStatusMeta, itemsByStatus]
  );

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    addLibraryFolder(clean);
    setNewFolderName('');
  };

  const handleDownloadBackup = () => {
    const blob = new Blob([exportStorageJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `7anime-library-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup exported');
  };

  const collectionNav: { key: CollectionTab; label: string; count?: number; icon: React.ReactNode }[] = [
    { key: 'recent', label: 'Recently Watched', count: recentlyWatchedItems.length, icon: <Play size={15} /> },
    { key: 'folders', label: t('library.folders'), count: library.folders.length, icon: <Folder size={15} /> },
    { key: 'liked', label: t('library.liked'), count: likedAnimes.length, icon: <Heart size={15} /> },
    { key: 'history', label: t('library.history'), count: library.history.length, icon: <History size={15} /> },
    { key: 'watch_time', label: t('library.watchTime'), icon: <Clock size={15} /> },
    { key: 'import', label: 'Import / Backup', icon: <Upload size={15} /> },
  ];

  const headerMeta = (() => {
    if (activeStatusMeta) {
      return {
        title: activeStatusMeta.label,
        sub: activeStatusMeta.description,
        countLabel: `${activeStatusItems.length} ${activeStatusItems.length === 1 ? 'title' : 'titles'}`,
      };
    }
    switch (activeTab) {
      case 'recent':
        return {
          title: 'Recently Watched',
          sub: 'Ordered strictly by your latest episode playback activity.',
          countLabel: `${recentlyWatchedItems.length} ${recentlyWatchedItems.length === 1 ? 'title' : 'titles'}`,
        };
      case 'folders':
        return {
          title: t('library.folders'),
          sub: 'Organize favorites and custom themed collections.',
          countLabel: `${library.folders.length} ${library.folders.length === 1 ? 'folder' : 'folders'}`,
        };
      case 'liked':
        return {
          title: t('library.liked'),
          sub: 'Anime you have liked across detail and watch pages.',
          countLabel: `${likedAnimes.length} ${likedAnimes.length === 1 ? 'title' : 'titles'}`,
        };
      case 'history':
        return {
          title: t('library.history'),
          sub: 'Detailed episode timestamps from your playback activity.',
          countLabel: `${library.history.length} ${library.history.length === 1 ? 'entry' : 'entries'}`,
        };
      case 'watch_time':
        return {
          title: t('library.watchTime'),
          sub: 'Summary of tracked progress, watch hours, and collections.',
          countLabel: `${Math.floor(watchTimeMinutes / 60)}h ${watchTimeMinutes % 60}m`,
        };
      case 'import':
      default:
        return {
          title: 'Import / Backup',
          sub: 'Restore or export your 7Anime watchlist JSON.',
          countLabel: `${totalSavedCount} saved`,
        };
    }
  })();

  return (
    <div className="page-shell">
      <div className="page-header" style={{ marginBottom: 16 }}>
        <div className="page-header__left">
          <h1 className="page-title">{t('library.title')}</h1>
        </div>
        {user ? (
          <button
            type="button"
            className="watch-pill"
            onClick={() => setTab('import')}
            style={{ minHeight: 40 }}
          >
            <Upload size={14} />
            <span>Import / Backup</span>
          </button>
        ) : (
          <button
            type="button"
            className="watch-pill"
            onClick={() => setAuthOpen(true)}
            style={{ minHeight: 40 }}
          >
            <LogIn size={14} />
            <span>Sign in to sync</span>
          </button>
        )}
      </div>

      {/* Mobile & Tablet Horizontal Scrollable Catalog Strip */}
      <nav className="library-mobile-strip" aria-label="Library catalogs">
        {STATUS_CATALOGS.map((grp) => (
          <button
            key={grp.status}
            type="button"
            className={`library-mobile-chip ${activeTab === grp.status ? 'is-active' : ''}`}
            aria-pressed={activeTab === grp.status}
            onClick={() => setTab(grp.status)}
          >
            {grp.icon}
            <span>{grp.label}</span>
            <span className="library-mobile-chip__count">{statusCounts[grp.status]}</span>
          </button>
        ))}
        {collectionNav.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`library-mobile-chip ${activeTab === item.key ? 'is-active' : ''}`}
            aria-pressed={activeTab === item.key}
            onClick={() => setTab(item.key)}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span className="library-mobile-chip__count">{item.count}</span>
            )}
          </button>
        ))}
      </nav>

      <div className="library-split">
        {/* Desktop Sidebar Navigation */}
        <aside className="library-nav-aside" aria-label="Library navigation">
          <div className="library-nav-group">
            <div className="library-nav-group__label">Watchlist Status</div>
            {STATUS_CATALOGS.map((grp) => (
              <button
                key={grp.status}
                type="button"
                className={`library-nav-btn ${activeTab === grp.status ? 'is-active' : ''}`}
                aria-current={activeTab === grp.status ? 'page' : undefined}
                onClick={() => setTab(grp.status)}
              >
                {grp.icon}
                <span>{grp.label}</span>
                <span className="library-nav-btn__count">{statusCounts[grp.status]}</span>
              </button>
            ))}
          </div>

          <div className="library-nav-group">
            <div className="library-nav-group__label">Activity &amp; Lists</div>
            {collectionNav.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`library-nav-btn ${activeTab === item.key ? 'is-active' : ''}`}
                aria-current={activeTab === item.key ? 'page' : undefined}
                onClick={() => setTab(item.key)}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.count !== undefined && (
                  <span className="library-nav-btn__count">{item.count}</span>
                )}
              </button>
            ))}
          </div>
        </aside>

        {/* Dedicated Selected Catalog Content */}
        <section className="library-catalog-panel" aria-live="polite">
          <div className="library-catalog-head">
            <div>
              <h2 className="library-catalog-title">{headerMeta.title}</h2>
              <p className="library-catalog-sub">{headerMeta.sub}</p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="library-catalog-badge">{headerMeta.countLabel}</span>
              {activeTab === 'history' && user && library.history.length > 0 && (
                <button type="button" className="watch-pill" onClick={clearHistory}>
                  <Trash2 size={14} />
                  <span>Clear history</span>
                </button>
              )}
            </div>
          </div>

          {authInitializing || (Boolean(user) && libraryLoading) ? (
            <div className="browse-grid" aria-label="Loading library items">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="library-skeleton-card" />
              ))}
            </div>
          ) : !user ? (
            <div className="library-empty-card">
              <Bookmark size={30} style={{ opacity: 0.45, marginBottom: 14 }} />
              <h3 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                Sign in to manage your Library
              </h3>
              <p
                style={{
                  margin: '0 auto 22px',
                  maxWidth: 420,
                  fontSize: 13.5,
                  color: 'rgb(var(--c-text2))',
                  lineHeight: 1.5,
                }}
              >
                Save anime across Watching, Plan to Watch, Completed, On Hold, and Dropped catalogs,
                organize custom folders, and keep your Likes and Recently Watched in sync.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10 }}>
                <button
                  type="button"
                  onClick={() => setAuthOpen(true)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    height: 42,
                    padding: '0 22px',
                    borderRadius: 999,
                    border: 0,
                    background: '#ffffff',
                    color: '#09090b',
                    fontWeight: 700,
                    fontSize: 13.5,
                    cursor: 'pointer',
                  }}
                >
                  <LogIn size={15} />
                  <span>Sign in</span>
                </button>
                <Link
                  to="/anime"
                  className="watch-pill"
                  style={{ height: 42, padding: '0 20px' }}
                >
                  <span>{t('library.browseCta')}</span>
                </Link>
              </div>
            </div>
          ) : libraryError && (activeStatusMeta || activeTab === 'watch_time') ? (
            <div className="library-empty-card" role="alert">
              <AlertTriangle size={30} style={{ color: '#f87171', marginBottom: 14 }} />
              <h3 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                Unable to load {headerMeta.title}
              </h3>
              <p
                style={{
                  margin: '0 auto 22px',
                  maxWidth: 440,
                  fontSize: 13.5,
                  color: 'rgb(var(--c-text2))',
                  lineHeight: 1.5,
                }}
              >
                {libraryError}
              </p>
              <button
                type="button"
                onClick={() => void refreshLibrary()}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  height: 40,
                  padding: '0 22px',
                  borderRadius: 999,
                  border: 0,
                  background: '#ffffff',
                  color: '#09090b',
                  fontWeight: 700,
                  fontSize: 13.5,
                  cursor: 'pointer',
                }}
              >
                <RefreshCw size={14} />
                <span>Try again</span>
              </button>
            </div>
          ) : (
            <>
              {/* Dedicated Watchlist Status Catalog (Strictly filtered to activeStatusMeta) */}
              {activeStatusMeta && (
                activeStatusItems.length === 0 ? (
                  <div className="library-empty-card">
                    <Bookmark size={30} style={{ opacity: 0.45, marginBottom: 14 }} />
                    <h3 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                      Nothing in {activeStatusMeta.label}
                    </h3>
                    <p
                      style={{
                        margin: '0 auto 22px',
                        maxWidth: 420,
                        fontSize: 13.5,
                        color: 'rgb(var(--c-text2))',
                        lineHeight: 1.5,
                      }}
                    >
                      {activeStatusMeta.emptyText}
                    </p>
                    <Link
                      to="/anime"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        height: 40,
                        padding: '0 22px',
                        borderRadius: 999,
                        background: '#ffffff',
                        color: '#09090b',
                        fontWeight: 700,
                        fontSize: 13.5,
                      }}
                    >
                      {t('library.browseCta')}
                    </Link>
                  </div>
                ) : (
                  <div className="browse-grid">
                    {activeStatusItems.map(({ entry, anime }) => (
                      <div key={anime.routeId} className="library-card-item">
                        <AnimeCard anime={anime} variant="grid" />
                        <div className="library-card-status-bar">
                          <GlassDropdownMenu>
                            <GlassDropdownMenuTrigger
                              aria-label={`Change status for ${anime.title}`}
                              className="library-status-select !h-8 !px-3 !text-xs w-full justify-between"
                            >
                              <span>
                                {STATUS_CATALOGS.find((o) => o.status === entry.status)?.label ?? 'Watching'}
                              </span>
                              <ChevronDown size={13} />
                            </GlassDropdownMenuTrigger>
                            <GlassDropdownMenuContent align="start">
                              {STATUS_CATALOGS.map((opt) => (
                                <GlassDropdownMenuItem
                                  key={opt.status}
                                  onSelect={() => setAnimeStatus(anime.routeId, opt.status, anime)}
                                >
                                  <span className="flex-1">{opt.label}</span>
                                  {entry.status === opt.status && <Check size={14} />}
                                </GlassDropdownMenuItem>
                              ))}
                              <GlassDropdownMenuSeparator />
                              <GlassDropdownMenuItem
                                destructive
                                onSelect={() => removeAnimeFromLibrary(anime.routeId, anime)}
                              >
                                <Trash2 size={14} />
                                <span>Remove from list</span>
                              </GlassDropdownMenuItem>
                            </GlassDropdownMenuContent>
                          </GlassDropdownMenu>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}

              {/* Dedicated Recently Watched Catalog (Episode Activity Only) */}
              {activeTab === 'recent' && (
                recentlyWatchedItems.length === 0 ? (
                  <div className="library-empty-card">
                    <Play size={30} style={{ opacity: 0.45, marginBottom: 14 }} />
                    <h3 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                      No recently watched anime
                    </h3>
                    <p
                      style={{
                        margin: '0 auto 22px',
                        maxWidth: 420,
                        fontSize: 13.5,
                        color: 'rgb(var(--c-text2))',
                        lineHeight: 1.5,
                      }}
                    >
                      Recently Watched updates automatically when you watch episodes, separate from your
                      saved watchlist statuses.
                    </p>
                    <Link
                      to="/anime"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        height: 40,
                        padding: '0 22px',
                        borderRadius: 999,
                        background: '#ffffff',
                        color: '#09090b',
                        fontWeight: 700,
                        fontSize: 13.5,
                      }}
                    >
                      {t('library.browseCta')}
                    </Link>
                  </div>
                ) : (
                  <div className="latest-grid-4">
                    {recentlyWatchedItems.map(({ history: h, anime }) => {
                      const rawLibSrc = anime.banner ?? anime.poster;
                      const pct =
                        h.durationSec > 0
                          ? Math.min(100, Math.max(4, Math.round((h.positionSec / h.durationSec) * 100)))
                          : 0;
                      return (
                        <Link
                          key={anime.routeId}
                          to={`/anime/${anime.routeId}/${h.episode}`}
                          className="cw"
                        >
                          <div className="cw-thumb">
                            <img
                              src={getOptimizedThumbProps(rawLibSrc, 480).src}
                              alt={anime.title}
                              width={320}
                              height={180}
                              loading="lazy"
                              decoding="async"
                              onError={(e) => handleOptimizedImageError(e, rawLibSrc)}
                            />
                            <div className="cw-shade" />
                            <div className="cw-badges-tl">
                              <span className="cw-badge">EP {h.episode}</span>
                              <span className="cw-badge">{h.audioMode.toUpperCase()}</span>
                            </div>
                            <span className="cw-duration">{formatTimeSec(h.positionSec)}</span>
                            <div className="cw-inside">
                              <div className="cw-title">{anime.title}</div>
                              <div className="cw-detail">
                                Ep {h.episode} • Resumes at {formatTimeSec(h.positionSec)}
                              </div>
                            </div>
                            {pct > 0 && (
                              <div className="cw-bar">
                                <span style={{ width: `${pct}%` }} />
                              </div>
                            )}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                )
              )}

              {/* Custom Folders */}
              {activeTab === 'folders' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                  <form
                    onSubmit={handleCreateFolder}
                    style={{ display: 'flex', flexWrap: 'wrap', gap: 10, maxWidth: 460 }}
                  >
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="New folder name..."
                      className="ytdlg-field"
                      style={{ flex: '1 1 200px', minWidth: 0 }}
                    />
                    <button
                      type="submit"
                      className="watch-pill"
                      style={{ height: 42, padding: '0 16px' }}
                    >
                      <FolderPlus size={15} />
                      <span>Create</span>
                    </button>
                  </form>

                  {library.folders.map((folder) => {
                    const folderAnimes = folder.itemIds
                      .map((id) => findAnimeByParam(id) ?? buildFallbackAnimeTitle({ routeId: id }))
                      .filter((a): a is NonNullable<typeof a> => Boolean(a));
                    return (
                      <div key={folder.id} className="settings-card">
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            marginBottom: 12,
                          }}
                        >
                          <h3 style={{ margin: 0, fontSize: 16 }}>
                            {folder.name} ({folderAnimes.length})
                          </h3>
                          {folder.id !== 'favorites' && (
                            <button
                              type="button"
                              className="watch-pill"
                              aria-label={`Delete folder ${folder.name}`}
                              onClick={() => deleteLibraryFolder(folder.id)}
                              style={{ minHeight: 36, padding: '0 12px', fontSize: 12 }}
                            >
                              <Trash2 size={13} />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                        {folderAnimes.length === 0 ? (
                          <p style={{ margin: 0, fontSize: 13, color: 'rgb(var(--c-text2))' }}>
                            Empty folder — open any title’s + menu to assign it here.
                          </p>
                        ) : (
                          <div className="browse-grid">
                            {folderAnimes.map((a) => (
                              <AnimeCard key={a.routeId} anime={a} variant="grid" />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Detailed History */}
              {activeTab === 'history' && (
                library.history.length === 0 ? (
                  <div className="library-empty-card">
                    <History size={30} style={{ opacity: 0.45, marginBottom: 14 }} />
                    <h3 style={{ margin: '0 0 8px' }}>No watch history yet</h3>
                    <p style={{ margin: 0, color: 'rgb(var(--c-text2))' }}>
                      Episodes you start watching will appear here with your resume timestamp.
                    </p>
                  </div>
                ) : (
                  <div className="latest-grid-4">
                    {library.history.map((h) => {
                      const anime = findAnimeByParam(h.routeId) ?? buildFallbackAnimeTitle({ routeId: h.routeId });
                      if (!anime) return null;
                      const rawLibSrc = anime.banner ?? anime.poster;
                      return (
                        <Link
                          key={`${h.routeId}-${h.episode}`}
                          to={`/anime/${h.routeId}/${h.episode}`}
                          className="cw"
                        >
                          <div className="cw-thumb">
                            <img
                              src={getOptimizedThumbProps(rawLibSrc, 480).src}
                              alt={anime.title}
                              width={320}
                              height={180}
                              loading="lazy"
                              decoding="async"
                              onError={(e) => handleOptimizedImageError(e, rawLibSrc)}
                            />
                            <div className="cw-shade" />
                            <div className="cw-badges-tl">
                              <span className="cw-badge">EP {h.episode}</span>
                              <span className="cw-badge">{h.audioMode.toUpperCase()}</span>
                            </div>
                            <span className="cw-duration">{formatTimeSec(h.positionSec)}</span>
                            <div className="cw-inside">
                              <div className="cw-title">{anime.title}</div>
                              <div className="cw-detail">Resumes at {formatTimeSec(h.positionSec)}</div>
                            </div>
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                )
              )}

              {/* Liked Titles */}
              {activeTab === 'liked' && (
                likedAnimes.length === 0 ? (
                  <div className="library-empty-card">
                    <Heart size={30} style={{ opacity: 0.45, marginBottom: 14 }} />
                    <h3 style={{ margin: '0 0 8px' }}>No liked titles yet</h3>
                    <p style={{ margin: 0, color: 'rgb(var(--c-text2))' }}>
                      Tap the heart button on any anime detail page to save your favorites here.
                    </p>
                  </div>
                ) : (
                  <div className="browse-grid">
                    {likedAnimes.map((a) => (
                      <AnimeCard key={a.routeId} anime={a} variant="grid" />
                    ))}
                  </div>
                )
              )}

              {/* Watch Time & Stats */}
              {activeTab === 'watch_time' && (
                <div
                  className="settings-card"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                    gap: 18,
                  }}
                >
                  <div>
                    <div className="detail-sidebar-row__label">Total watch time</div>
                    <div style={{ fontSize: 28, fontWeight: 800 }}>
                      {Math.floor(watchTimeMinutes / 60)}h {watchTimeMinutes % 60}m
                    </div>
                  </div>
                  <div>
                    <div className="detail-sidebar-row__label">Titles tracked</div>
                    <div style={{ fontSize: 28, fontWeight: 800 }}>{totalSavedCount}</div>
                  </div>
                  <div>
                    <div className="detail-sidebar-row__label">Completed titles</div>
                    <div style={{ fontSize: 28, fontWeight: 800 }}>{statusCounts.completed}</div>
                  </div>
                  <div>
                    <div className="detail-sidebar-row__label">Custom folders</div>
                    <div style={{ fontSize: 28, fontWeight: 800 }}>{library.folders.length}</div>
                  </div>
                </div>
              )}

              {/* Import / Export Backup */}
              {activeTab === 'import' && (
                <div
                  className="settings-card"
                  style={{ maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 14 }}
                >
                  <h3 style={{ margin: 0 }}>Import or Export Backup JSON</h3>
                  <p style={{ margin: 0, fontSize: 13.5, color: 'rgb(var(--c-text2))' }}>
                    Upload a 7Anime JSON backup or paste exported JSON to restore your watchlist, folders,
                    and history.
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="application/json"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        file.text().then((txt) => importBackupJson(txt));
                      }}
                    />
                    <button
                      type="button"
                      className="watch-pill"
                      onClick={() => fileRef.current?.click()}
                    >
                      <Upload size={14} />
                      <span>Choose JSON file</span>
                    </button>
                    <button type="button" className="watch-pill" onClick={handleDownloadBackup}>
                      <span>Export current backup</span>
                    </button>
                  </div>
                  <textarea
                    rows={5}
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    placeholder='{"entries": {...}}'
                    className="ytdlg-field"
                  />
                  <div>
                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed="true"
                      onClick={() => {
                        if (importBackupJson(importText)) setImportText('');
                      }}
                    >
                      Import pasted JSON
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
