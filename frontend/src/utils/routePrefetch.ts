const prefetchedKeys = new Set<string>();

export const routeLoaders = {
  browse: () => import('@/src/pages/BrowsePage').then((m) => ({ default: m.BrowsePage })),
  schedule: () => import('@/src/pages/SchedulePage').then((m) => ({ default: m.SchedulePage })),
  latest: () => import('@/src/pages/LatestPage').then((m) => ({ default: m.LatestPage })),
  genres: () => import('@/src/pages/GenresPage').then((m) => ({ default: m.GenresPage })),
  library: () => import('@/src/pages/LibraryPage').then((m) => ({ default: m.LibraryPage })),
  watchTogether: () => import('@/src/pages/WatchTogetherPage').then((m) => ({ default: m.WatchTogetherPage })),
  leaderboard: () => import('@/src/pages/LeaderboardPage').then((m) => ({ default: m.LeaderboardPage })),
  animeDetail: () => import('@/src/pages/AnimeDetailPage').then((m) => ({ default: m.AnimeDetailPage })),
  watch: () => import('@/src/pages/WatchPage').then((m) => ({ default: m.WatchPage })),
  settings: () => import('@/src/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
  profile: () => import('@/src/pages/ProfilePage').then((m) => ({ default: m.ProfilePage })),
  resetPassword: () => import('@/src/pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })),
  docs: () => import('@/src/pages/DocsPages'),
};

export function prefetchRoute(to: string): void {
  if (typeof window === 'undefined') return;
  const clean = to.split('?')[0];
  let key: keyof typeof routeLoaders | null = null;

  if (clean === '/anime') key = 'browse';
  else if (clean === '/schedule') key = 'schedule';
  else if (clean === '/latest') key = 'latest';
  else if (clean === '/genres') key = 'genres';
  else if (clean.startsWith('/library')) key = 'library';
  else if (clean === '/leaderboard') key = 'leaderboard';
  else if (clean === '/settings') key = 'settings';
  else if (clean === '/profile') key = 'profile';
  else if (clean.startsWith('/anime/') || clean.startsWith('/ani/') || clean.startsWith('/watch/')) {
    key = to.includes('?ep=') || to.includes('&ep=') ? 'watch' : 'animeDetail';
  }

  if (!key || prefetchedKeys.has(key)) return;
  prefetchedKeys.add(key);
  void routeLoaders[key]().catch(() => {
    prefetchedKeys.delete(key!);
  });
}
