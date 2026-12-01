import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterBrowseCatalog,
  filterEpisodeList,
  filterLatestEpisodes,
  getAdjacentEpisodeNumber,
  searchDescribeCatalog,
} from './catalogFilter.ts';
import type { AnimeTitle, BrowseFilters, EpisodeItem, LatestEpisode } from '../types/anime.ts';

const MOCK_CATALOG: AnimeTitle[] = [
  {
    id: 1,
    slug: 'one-piece',
    routeId: 'one-piece-1642-oxbpvt',
    title: 'One Piece',
    poster: '/p1.webp',
    banner: '/b1.webp',
    year: 1999,
    score: 8.8,
    rating: 'PG-13',
    duration: 24,
    status: 'RELEASING',
    type: 'TV',
    genres: ['Action', 'Adventure', 'Fantasy'],
    studios: ['Toei Animation'],
    episodeCount: 1122,
    subCount: 1122,
    dubCount: 1090,
    synopsis: 'A young pirate captain sails across the Grand Line in search of treasure.',
    tags: ['Pirates', 'Ensemble Cast'],
    rank: 10,
  },
  {
    id: 2,
    slug: 'cyberpunk-edgerunners-2',
    routeId: 'cyberpunk-edgerunners-2',
    title: 'Cyberpunk: Edgerunners 2',
    poster: '/p2.webp',
    banner: '/b2.webp',
    year: 2026,
    score: 8.6,
    rating: 'R',
    duration: 24,
    status: 'RELEASING',
    type: 'ONA',
    genres: ['Action', 'Sci-Fi', 'Drama'],
    studios: ['Trigger'],
    episodeCount: 10,
    subCount: 10,
    dubCount: 0,
    synopsis: 'Neon mercenaries fight to survive in the dystopian Night City underworld.',
    tags: ['Cyberpunk', 'Gore'],
    rank: 4,
  },
  {
    id: 3,
    slug: 'sample-adult',
    routeId: 'sample-adult',
    title: 'Mature Show',
    poster: '/p3.webp',
    banner: null,
    year: 2022,
    score: 6.4,
    rating: 'Rx',
    duration: 24,
    status: 'FINISHED',
    type: 'OVA',
    genres: ['Hentai'],
    studios: ['Studio X'],
    episodeCount: 2,
    subCount: 2,
    dubCount: 0,
    synopsis: 'Adult rated title.',
    isAdult: true,
    rank: 200,
  },
];

const DEFAULT_FILTERS: BrowseFilters = {
  q: '',
  sort: 'trending',
  genres: [],
  tags: [],
  studio: '',
  year: '',
  season: '',
  format: '',
  status: '',
  language: 'any',
  minScore: '',
  minEpisodes: '',
};

test('filterBrowseCatalog hides mature titles unless opted in', () => {
  const safe = filterBrowseCatalog(MOCK_CATALOG, DEFAULT_FILTERS, false);
  assert.equal(safe.length, 2);
  const all = filterBrowseCatalog(MOCK_CATALOG, DEFAULT_FILTERS, true);
  assert.equal(all.length, 3);
});

test('filterBrowseCatalog filters by genre, format, studio, and language', () => {
  const dubOnly = filterBrowseCatalog(MOCK_CATALOG, { ...DEFAULT_FILTERS, language: 'dub' });
  assert.deepEqual(dubOnly.map((a) => a.slug), ['one-piece']);

  const triggerSciFi = filterBrowseCatalog(MOCK_CATALOG, {
    ...DEFAULT_FILTERS,
    genres: ['Sci-Fi'],
    studio: 'Trigger',
  });
  assert.deepEqual(triggerSciFi.map((a) => a.slug), ['cyberpunk-edgerunners-2']);
});

test('searchDescribeCatalog ranks semantic plot matches accurately', () => {
  const res = searchDescribeCatalog(MOCK_CATALOG, 'neon mercenaries night city');
  assert.equal(res[0]?.slug, 'cyberpunk-edgerunners-2');
});

test('filterLatestEpisodes filters by sub/dub and search string', () => {
  const eps: LatestEpisode[] = [
    {
      animeId: 1,
      routeId: 'one-piece-1642-oxbpvt',
      slug: 'one-piece',
      title: 'One Piece',
      episode: 1122,
      hasSub: true,
      hasDub: true,
      airedAt: '2026',
      timeAgo: '1h ago',
      thumbnail: null,
      poster: '/p1.webp',
    },
    {
      animeId: 2,
      routeId: 'cyberpunk-edgerunners-2',
      slug: 'cyberpunk-edgerunners-2',
      title: 'Cyberpunk',
      episode: 2,
      hasSub: true,
      hasDub: false,
      airedAt: '2026',
      timeAgo: '2h ago',
      thumbnail: null,
      poster: '/p2.webp',
    },
  ];
  assert.equal(filterLatestEpisodes(eps, 'dub', '').length, 1);
  assert.equal(filterLatestEpisodes(eps, 'all', 'cyber').length, 1);
});

test('filterEpisodeList filters filler and reverses sort order', () => {
  const eps: EpisodeItem[] = [
    {
      number: 1,
      title: 'Ep 1',
      synopsis: '',
      aired: '1999',
      duration: '24:00',
      durationSec: 1440,
      hasSub: true,
      hasDub: true,
      kind: 'canon',
      arc: 'East Blue',
      season: 1,
      thumbnail: null,
    },
    {
      number: 2,
      title: 'Filler Ep',
      synopsis: '',
      aired: '1999',
      duration: '24:00',
      durationSec: 1440,
      hasSub: true,
      hasDub: false,
      kind: 'filler',
      arc: 'East Blue',
      season: 1,
      thumbnail: null,
    },
    {
      number: 3,
      title: 'Mixed Ep',
      synopsis: '',
      aired: '1999',
      duration: '24:00',
      durationSec: 1440,
      hasSub: true,
      hasDub: true,
      kind: 'mixed',
      arc: 'East Blue',
      season: 1,
      thumbnail: null,
    },
    {
      number: 4,
      title: 'Unknown Ep',
      synopsis: '',
      aired: '1999',
      duration: '24:00',
      durationSec: 1440,
      hasSub: true,
      hasDub: true,
      kind: 'unknown',
      arc: 'East Blue',
      season: 1,
      thumbnail: null,
    },
  ];

  const cleanNewest = filterEpisodeList(eps, {
    arc: 'all',
    query: '',
    sortOrder: 'newest',
    hideFiller: true,
    audioFilter: 'all',
  });
  assert.deepEqual(cleanNewest.map((e) => e.number), [4, 3, 1]);

  const onlyCanon = filterEpisodeList(eps, {
    arc: 'all',
    query: '',
    sortOrder: 'oldest',
    classificationFilter: 'canon',
    hideFiller: false,
    audioFilter: 'all',
  });
  assert.deepEqual(onlyCanon.map((e) => e.number), [1]);

  const onlyMixed = filterEpisodeList(eps, {
    arc: 'all',
    query: '',
    sortOrder: 'oldest',
    classificationFilter: 'mixed',
    hideFiller: false,
    audioFilter: 'all',
  });
  assert.deepEqual(onlyMixed.map((e) => e.number), [3]);

  const onlyFiller = filterEpisodeList(eps, {
    arc: 'all',
    query: '',
    sortOrder: 'oldest',
    classificationFilter: 'filler',
    hideFiller: false,
    audioFilter: 'all',
  });
  assert.deepEqual(onlyFiller.map((e) => e.number), [2]);
});

test('filterEpisodeList sorts numerically (including decimals), filters audio strictly, searches title/number, and never mutates input', () => {
  const sampleEps: EpisodeItem[] = [
    {
      number: 10,
      title: 'The Tenth Gate',
      synopsis: '',
      aired: '2024',
      duration: '24m',
      durationSec: 1440,
      hasSub: true,
      hasDub: false,
      kind: 'canon',
      arc: 'Arc A',
      season: 1,
      thumbnail: null,
    },
    {
      number: 2,
      title: 'Detour on the Sea',
      synopsis: '',
      aired: '2024',
      duration: '24m',
      durationSec: 1440,
      hasSub: true,
      hasDub: true,
      kind: 'filler',
      arc: 'Arc A',
      season: 1,
      thumbnail: null,
    },
    {
      number: 2.5,
      title: 'Special Recap',
      synopsis: '',
      aired: '2024',
      duration: '12m',
      durationSec: 720,
      hasSub: true,
      hasDub: false,
      kind: 'mixed',
      arc: 'Arc A',
      season: 1,
      thumbnail: null,
    },
    {
      number: 11,
      title: 'Episode 11',
      synopsis: '',
      aired: '2024',
      duration: '24m',
      durationSec: 1440,
      hasSub: false,
      hasDub: false,
      kind: 'unknown',
      arc: 'Arc B',
      season: 1,
      thumbnail: null,
      source: 'GENERATED_FALLBACK',
    },
  ];
  const snapshot = sampleEps.map((e) => e.number);

  // Numeric ascending sort preserves 2 < 2.5 < 10 < 11 (not lexical '10' < '2')
  const asc = filterEpisodeList(sampleEps, {
    arc: 'all',
    query: '',
    sortOrder: 'oldest',
    hideFiller: false,
    audioFilter: 'all',
  });
  assert.deepEqual(asc.map((e) => e.number), [2, 2.5, 10, 11]);
  assert.deepEqual(sampleEps.map((e) => e.number), snapshot, 'Source array must remain unmutated');

  // Strict audio filtering excludes GENERATED_FALLBACK unknown episodes
  const subOnly = filterEpisodeList(sampleEps, {
    arc: 'all',
    query: '',
    sortOrder: 'oldest',
    hideFiller: false,
    audioFilter: 'sub',
  });
  assert.deepEqual(subOnly.map((e) => e.number), [2, 2.5, 10]);

  const dubOnly = filterEpisodeList(sampleEps, {
    arc: 'all',
    query: '',
    sortOrder: 'oldest',
    hideFiller: false,
    audioFilter: 'dub',
  });
  assert.deepEqual(dubOnly.map((e) => e.number), [2]);

  // Search by number (with decimal) and by title + combined filters
  assert.deepEqual(
    filterEpisodeList(sampleEps, {
      arc: 'all',
      query: '2.5',
      sortOrder: 'oldest',
      hideFiller: false,
      audioFilter: 'all',
    }).map((e) => e.number),
    [2.5]
  );

  assert.deepEqual(
    filterEpisodeList(sampleEps, {
      arc: 'all',
      query: 'tenth',
      sortOrder: 'oldest',
      hideFiller: true,
      audioFilter: 'sub',
    }).map((e) => e.number),
    [10]
  );
});

test('getAdjacentEpisodeNumber skips filler forward/backward cleanly and returns null when none remain', () => {
  const eps: EpisodeItem[] = [1, 2, 3, 4, 5].map((num) => ({
    number: num,
    title: `Ep ${num}`,
    synopsis: '',
    aired: '',
    duration: '24m',
    durationSec: 1440,
    hasSub: true,
    hasDub: false,
    kind: num === 2 || num === 4 || num === 5 ? 'filler' : 'canon',
    arc: 'Season 1',
    season: 1,
    thumbnail: null,
  }));

  // Without skipFiller -> step sequentially
  assert.equal(getAdjacentEpisodeNumber(eps, 1, { skipFiller: false, forward: true }), 2);
  assert.equal(getAdjacentEpisodeNumber(eps, 3, { skipFiller: false, forward: false }), 2);

  // With skipFiller -> jumps ep 2 (filler) to ep 3 (canon), and ep 3 backward to ep 1 (canon)
  assert.equal(getAdjacentEpisodeNumber(eps, 1, { skipFiller: true, forward: true }), 3);
  assert.equal(getAdjacentEpisodeNumber(eps, 3, { skipFiller: true, forward: false }), 1);

  // When only filler episodes remain ahead (eps 4, 5), returns null rather than navigating into filler
  assert.equal(getAdjacentEpisodeNumber(eps, 3, { skipFiller: true, forward: true }), null);
  assert.equal(getAdjacentEpisodeNumber(eps, 1, { skipFiller: true, forward: false }), null);
});
