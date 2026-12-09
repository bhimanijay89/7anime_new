import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search, SlidersHorizontal, X } from 'lucide-react';
import { useApp } from '@/src/context/AppContext';
import { FACETS } from '@/src/data/catalogHelpers';
import type { AnimeSortKey, AnimeTitle, BrowseFilters } from '@/src/types/anime';
import { AnimeCard } from '@/src/components/AnimeCard';
import { AniListService, type AniListPageInfo } from '@/src/services/anilist';
import { GridSkeleton, ErrorState, EmptyState } from '@/src/components/Skeletons';
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger,
} from '@/src/components/liquid-glass';

const SORT_OPTIONS: { value: AnimeSortKey; label: string }[] = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'trending', label: 'Trending' },
  { value: 'popular', label: 'Most popular' },
  { value: 'score', label: 'Highest score' },
  { value: 'mal', label: 'MAL score' },
  { value: 'newest', label: 'Newest' },
  { value: 'title', label: 'Title A–Z' },
  { value: 'episodes', label: 'Episode count' },
  { value: 'sub', label: 'Most subbed' },
  { value: 'dub', label: 'Most dubbed' },
];

const SEASONS = ['Spring', 'Summer', 'Fall', 'Winter'];
const FORMATS = ['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL'];
const STATUSES = ['Airing', 'Finished', 'Upcoming'];

const OFFICIAL_ANILIST_GENRES = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
];

const CURATED_ANILIST_TAGS = [
  'Shounen',
  'Seinen',
  'Shoujo',
  'Josei',
  'Isekai',
  'School',
  'Super Power',
  'Military',
  'Historical',
  'Magic',
  'Harem',
  'Martial Arts',
  'Demons',
  'Space',
  'Vampire',
  'Cyberpunk',
  'Post-Apocalyptic',
  'Time Travel',
  'Parody',
  'Game',
  'Police',
  'Detective',
  'Idol',
  'Survival',
  'Gore',
];

export const BrowsePage: React.FC = () => {
  const { t, contentPrefs } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();

  const [showAdvanced, setShowAdvanced] = useState(false);

  const filters: BrowseFilters = useMemo(() => {
    const genreParam = searchParams.get('genre');
    const sortParam = searchParams.get('sort') as AnimeSortKey | null;
    const formatParam = searchParams.get('format') ?? '';
    return {
      q: searchParams.get('q') ?? '',
      sort: sortParam ?? contentPrefs.defaultSort,
      genres: genreParam ? genreParam.split(',').filter(Boolean) : [],
      tags: (searchParams.get('tag') ?? '').split(',').filter(Boolean),
      studio: searchParams.get('studio') ?? '',
      year: searchParams.get('year') ?? '',
      season: searchParams.get('season') ?? '',
      format: formatParam,
      status: searchParams.get('status') ?? '',
      language: ((searchParams.get('lang') as 'any' | 'sub' | 'dub' | null) ?? contentPrefs.catalogLanguage),
      minScore: searchParams.get('minScore') ?? '',
      minEpisodes: searchParams.get('minEp') ?? '',
    };
  }, [searchParams, contentPrefs.defaultSort, contentPrefs.catalogLanguage]);

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (!value) next.delete(key);
    else next.set(key, value);
    if (key !== 'page') {
      next.delete('page');
    }
    setSearchParams(next, { replace: true });
  };

  const toggleMulti = (key: string, current: string[], item: string) => {
    const exists = current.includes(item);
    const updated = exists ? current.filter((x) => x !== item) : [...current, item];
    const next = new URLSearchParams(searchParams);
    if (!updated.length) next.delete(key);
    else next.set(key, updated.join(','));
    next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const page = useMemo(() => {
    const raw = searchParams.get('page');
    const p = raw ? parseInt(raw, 10) : 1;
    return isNaN(p) || p < 1 ? 1 : p;
  }, [searchParams]);

  const [items, setItems] = useState<AnimeTitle[]>([]);
  const [pageInfo, setPageInfo] = useState<AniListPageInfo>({
    total: 0,
    perPage: 24,
    currentPage: 1,
    lastPage: 1,
    hasNextPage: false,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchDraft, setSearchDraft] = useState(filters.q);
  const fetchReqSeqRef = useRef(0);

  useEffect(() => {
    setSearchDraft(filters.q);
  }, [filters.q]);

  useEffect(() => {
    if (searchDraft === filters.q) return;
    const timer = window.setTimeout(() => {
      setParam('q', searchDraft.trim() || null);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  const years = useMemo(() => {
    const currentYear = new Date().getFullYear();
    return Array.from({ length: 35 }, (_, i) => currentYear - i);
  }, []);

  const fetchAnime = async () => {
    const seq = ++fetchReqSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const res = await AniListService.browseAnime(filters, page, 24);
      if (seq !== fetchReqSeqRef.current) return;
      setItems(res.items);
      setPageInfo(res.pageInfo);
    } catch (err: unknown) {
      if (seq !== fetchReqSeqRef.current) return;
      console.error('[BrowsePage] Failed to fetch AniList data:', err);
      const errMsg = err instanceof Error ? err.message : 'Failed to search AniList catalog';
      setError(errMsg);
    } finally {
      if (seq === fetchReqSeqRef.current) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchAnime();
  }, [
    filters.q,
    filters.sort,
    filters.genres.join(','),
    filters.tags.join(','),
    filters.studio,
    filters.year,
    filters.season,
    filters.format,
    filters.status,
    filters.language,
    filters.minScore,
    filters.minEpisodes,
    page,
  ]);

  const hasActiveFilters =
    Boolean(filters.q) ||
    filters.genres.length > 0 ||
    filters.tags.length > 0 ||
    Boolean(filters.studio) ||
    Boolean(filters.year) ||
    Boolean(filters.season) ||
    Boolean(filters.format) ||
    Boolean(filters.status) ||
    filters.language !== 'any' ||
    Boolean(filters.minScore) ||
    Boolean(filters.minEpisodes);

  const sortLabel = SORT_OPTIONS.find((s) => s.value === filters.sort)?.label ?? 'Trending';

  return (
    <div className="page-shell">
      <div className="page-header">
        <div className="page-header__left">
          <h1 className="page-title">{t('browse.title')}</h1>
          <span className="page-subtitle">
            {pageInfo.total >= 5000
              ? '5,000+ anime catalogued'
              : t('browse.catalogued', {
                  count: (pageInfo.total || items.length).toLocaleString(),
                })}
          </span>
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            className="watch-pill"
            onClick={() => setSearchParams(new URLSearchParams(), { replace: true })}
          >
            <X size={13} />
            <span>Reset filters</span>
          </button>
        )}
      </div>

      <div className="browse-filters" onClick={(e) => e.stopPropagation()}>
        <div className="browse-search-pill">
          <Search size={15} style={{ opacity: 0.65 }} />
          <input
            type="text"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder={t('browse.searchPlaceholder')}
          />
          {searchDraft && (
            <button
              type="button"
              onClick={() => {
                setSearchDraft('');
                setParam('q', null);
              }}
              style={{ border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0 }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Sort */}
        <GlassDropdownMenu>
          <GlassDropdownMenuTrigger className="browse-facet-btn !h-9 !px-3.5">
            <span>{sortLabel}</span>
            <ChevronDown size={14} />
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="start">
            {SORT_OPTIONS.map((opt) => (
              <GlassDropdownMenuItem
                key={opt.value}
                onSelect={() => setParam('sort', opt.value)}
              >
                <span className="flex-1">{opt.label}</span>
                {filters.sort === opt.value && <Check size={14} />}
              </GlassDropdownMenuItem>
            ))}
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>

        {/* Genres (Multi-select) */}
        <GlassDropdownMenu>
          <GlassDropdownMenuTrigger
            className={`browse-facet-btn is-plain !h-9 !px-3.5 ${filters.genres.length ? 'has-value' : ''}`}
          >
            <span>
              {filters.genres.length ? `${t('browse.genres')} (${filters.genres.length})` : t('browse.genres')}
            </span>
            <ChevronDown size={14} />
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="start">
            {OFFICIAL_ANILIST_GENRES.map((genreName) => {
              const active = filters.genres.includes(genreName);
              return (
                <GlassDropdownMenuItem
                  key={genreName}
                  onSelect={(e) => {
                    e.preventDefault();
                    toggleMulti('genre', filters.genres, genreName);
                  }}
                >
                  <span className="flex-1">{genreName}</span>
                  {active && <Check size={14} />}
                </GlassDropdownMenuItem>
              );
            })}
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>

        {/* Tags (Multi-select) */}
        <GlassDropdownMenu>
          <GlassDropdownMenuTrigger
            className={`browse-facet-btn is-plain !h-9 !px-3.5 ${filters.tags.length ? 'has-value' : ''}`}
          >
            <span>{filters.tags.length ? `${t('browse.tags')} (${filters.tags.length})` : t('browse.tags')}</span>
            <ChevronDown size={14} />
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="start">
            {CURATED_ANILIST_TAGS.map((tagName) => {
              const active = filters.tags.includes(tagName);
              return (
                <GlassDropdownMenuItem
                  key={tagName}
                  onSelect={(e) => {
                    e.preventDefault();
                    toggleMulti('tag', filters.tags, tagName);
                  }}
                >
                  <span className="flex-1">{tagName}</span>
                  {active && <Check size={14} />}
                </GlassDropdownMenuItem>
              );
            })}
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>

        {/* Studio */}
        <GlassDropdownMenu>
          <GlassDropdownMenuTrigger
            className={`browse-facet-btn is-plain !h-9 !px-3.5 ${filters.studio ? 'has-value' : ''}`}
          >
            <span>{filters.studio || t('browse.studio')}</span>
            <ChevronDown size={14} />
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="start">
            <GlassDropdownMenuItem onSelect={() => setParam('studio', null)}>
              <span className="flex-1">Any studio</span>
              {!filters.studio && <Check size={14} />}
            </GlassDropdownMenuItem>
            {FACETS.studios.slice(0, 30).map((st) => (
              <GlassDropdownMenuItem
                key={st.name}
                onSelect={() => setParam('studio', st.name)}
              >
                <span className="flex-1">{st.name}</span>
                {filters.studio === st.name && <Check size={14} />}
              </GlassDropdownMenuItem>
            ))}
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>

        {/* Year */}
        <GlassDropdownMenu>
          <GlassDropdownMenuTrigger
            className={`browse-facet-btn is-plain !h-9 !px-3.5 ${filters.year ? 'has-value' : ''}`}
          >
            <span>{filters.year || t('browse.year')}</span>
            <ChevronDown size={14} />
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="start">
            <GlassDropdownMenuItem onSelect={() => setParam('year', null)}>
              <span className="flex-1">Any year</span>
              {!filters.year && <Check size={14} />}
            </GlassDropdownMenuItem>
            {years.map((y) => (
              <GlassDropdownMenuItem
                key={y}
                onSelect={() => setParam('year', String(y))}
              >
                <span className="flex-1">{y}</span>
                {filters.year === String(y) && <Check size={14} />}
              </GlassDropdownMenuItem>
            ))}
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>

        {/* Season */}
        <GlassDropdownMenu>
          <GlassDropdownMenuTrigger
            className={`browse-facet-btn is-plain !h-9 !px-3.5 ${filters.season ? 'has-value' : ''}`}
          >
            <span>{filters.season || t('browse.season')}</span>
            <ChevronDown size={14} />
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="start">
            <GlassDropdownMenuItem onSelect={() => setParam('season', null)}>
              <span className="flex-1">Any season</span>
              {!filters.season && <Check size={14} />}
            </GlassDropdownMenuItem>
            {SEASONS.map((s) => (
              <GlassDropdownMenuItem key={s} onSelect={() => setParam('season', s)}>
                <span className="flex-1">{s}</span>
                {filters.season === s && <Check size={14} />}
              </GlassDropdownMenuItem>
            ))}
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>

        {/* Format */}
        <GlassDropdownMenu>
          <GlassDropdownMenuTrigger
            className={`browse-facet-btn is-plain !h-9 !px-3.5 ${filters.format ? 'has-value' : ''}`}
          >
            <span>{filters.format || t('browse.format')}</span>
            <ChevronDown size={14} />
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="start">
            <GlassDropdownMenuItem onSelect={() => setParam('format', null)}>
              <span className="flex-1">Any format</span>
              {!filters.format && <Check size={14} />}
            </GlassDropdownMenuItem>
            {FORMATS.map((f) => (
              <GlassDropdownMenuItem key={f} onSelect={() => setParam('format', f)}>
                <span className="flex-1">{f}</span>
                {filters.format.toUpperCase() === f && <Check size={14} />}
              </GlassDropdownMenuItem>
            ))}
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>

        {/* Status */}
        <GlassDropdownMenu>
          <GlassDropdownMenuTrigger
            className={`browse-facet-btn is-plain !h-9 !px-3.5 ${filters.status ? 'has-value' : ''}`}
          >
            <span>{filters.status || t('browse.status')}</span>
            <ChevronDown size={14} />
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="start">
            <GlassDropdownMenuItem onSelect={() => setParam('status', null)}>
              <span className="flex-1">Any status</span>
              {!filters.status && <Check size={14} />}
            </GlassDropdownMenuItem>
            {STATUSES.map((st) => (
              <GlassDropdownMenuItem
                key={st}
                onSelect={() => setParam('status', st.toLowerCase())}
              >
                <span className="flex-1">{st}</span>
                {filters.status.toLowerCase() === st.toLowerCase() && <Check size={14} />}
              </GlassDropdownMenuItem>
            ))}
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>

        {/* Language */}
        <GlassDropdownMenu>
          <GlassDropdownMenuTrigger
            className={`browse-facet-btn is-plain !h-9 !px-3.5 ${filters.language !== 'any' ? 'has-value' : ''}`}
          >
            <span>
              {filters.language === 'sub'
                ? 'Subtitled'
                : filters.language === 'dub'
                  ? 'Dubbed'
                  : t('browse.language')}
            </span>
            <ChevronDown size={14} />
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="start">
            {[
              { v: 'any', l: 'Any language' },
              { v: 'sub', l: 'Subtitled (CC)' },
              { v: 'dub', l: 'Dubbed' },
            ].map((opt) => (
              <GlassDropdownMenuItem
                key={opt.v}
                onSelect={() => setParam('lang', opt.v === 'any' ? null : opt.v)}
              >
                <span className="flex-1">{opt.l}</span>
                {filters.language === opt.v && <Check size={14} />}
              </GlassDropdownMenuItem>
            ))}
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>

        <button
          type="button"
          className="browse-facet-btn is-plain"
          onClick={() => setShowAdvanced((p) => !p)}
        >
          <SlidersHorizontal size={13} />
          <span>{t('browse.advanced')}</span>
        </button>
      </div>

      {showAdvanced && (
        <div
          className="settings-card"
          style={{
            marginBottom: 22,
            display: 'flex',
            flexWrap: 'wrap',
            gap: 16,
            alignItems: 'center',
          }}
        >
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <span>Min score:</span>
            <GlassDropdownMenu>
              <GlassDropdownMenuTrigger className="browse-facet-btn is-plain !h-8 !px-3 !text-xs">
                <span>{filters.minScore ? `${filters.minScore}+` : 'Any'}</span>
                <ChevronDown size={13} />
              </GlassDropdownMenuTrigger>
              <GlassDropdownMenuContent align="start">
                {[
                  { v: '', l: 'Any' },
                  { v: '7', l: '7.0+' },
                  { v: '7.5', l: '7.5+' },
                  { v: '8', l: '8.0+' },
                  { v: '8.5', l: '8.5+' },
                ].map((opt) => (
                  <GlassDropdownMenuItem
                    key={opt.v || 'any'}
                    onSelect={() => setParam('minScore', opt.v || null)}
                  >
                    <span className="flex-1">{opt.l}</span>
                    {filters.minScore === opt.v && <Check size={14} />}
                  </GlassDropdownMenuItem>
                ))}
              </GlassDropdownMenuContent>
            </GlassDropdownMenu>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <span>Min episodes:</span>
            <GlassDropdownMenu>
              <GlassDropdownMenuTrigger className="browse-facet-btn is-plain !h-8 !px-3 !text-xs">
                <span>{filters.minEpisodes ? `${filters.minEpisodes}+` : 'Any'}</span>
                <ChevronDown size={13} />
              </GlassDropdownMenuTrigger>
              <GlassDropdownMenuContent align="start">
                {[
                  { v: '', l: 'Any' },
                  { v: '12', l: '12+' },
                  { v: '24', l: '24+' },
                  { v: '50', l: '50+' },
                  { v: '100', l: '100+' },
                ].map((opt) => (
                  <GlassDropdownMenuItem
                    key={opt.v || 'any'}
                    onSelect={() => setParam('minEp', opt.v || null)}
                  >
                    <span className="flex-1">{opt.l}</span>
                    {filters.minEpisodes === opt.v && <Check size={14} />}
                  </GlassDropdownMenuItem>
                ))}
              </GlassDropdownMenuContent>
            </GlassDropdownMenu>
          </label>
        </div>
      )}

      {/* Active Filter Chips */}
      {hasActiveFilters && (
        <div
          className="browse-active-chips"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            marginBottom: 20,
            alignItems: 'center',
          }}
        >
          {filters.q && (
            <span className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Search: &ldquo;{filters.q}&rdquo;</span>
              <button
                type="button"
                onClick={() => setParam('q', null)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label="Remove search filter"
              >
                <X size={12} />
              </button>
            </span>
          )}
          {filters.genres.map((g) => (
            <span key={g} className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Genre: {g}</span>
              <button
                type="button"
                onClick={() => toggleMulti('genre', filters.genres, g)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label={`Remove genre ${g}`}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          {filters.tags.map((tg) => (
            <span key={tg} className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Tag: {tg}</span>
              <button
                type="button"
                onClick={() => toggleMulti('tag', filters.tags, tg)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label={`Remove tag ${tg}`}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          {filters.studio && (
            <span className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Studio: {filters.studio}</span>
              <button
                type="button"
                onClick={() => setParam('studio', null)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label="Remove studio filter"
              >
                <X size={12} />
              </button>
            </span>
          )}
          {filters.year && (
            <span className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Year: {filters.year}</span>
              <button
                type="button"
                onClick={() => setParam('year', null)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label="Remove year filter"
              >
                <X size={12} />
              </button>
            </span>
          )}
          {filters.season && (
            <span className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Season: {filters.season}</span>
              <button
                type="button"
                onClick={() => setParam('season', null)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label="Remove season filter"
              >
                <X size={12} />
              </button>
            </span>
          )}
          {filters.format && (
            <span className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Format: {filters.format}</span>
              <button
                type="button"
                onClick={() => setParam('format', null)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label="Remove format filter"
              >
                <X size={12} />
              </button>
            </span>
          )}
          {filters.status && (
            <span className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Status: {filters.status}</span>
              <button
                type="button"
                onClick={() => setParam('status', null)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label="Remove status filter"
              >
                <X size={12} />
              </button>
            </span>
          )}
          {filters.language !== 'any' && (
            <span className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Audio: {filters.language === 'sub' ? 'Subtitled' : 'Dubbed'}</span>
              <button
                type="button"
                onClick={() => setParam('lang', null)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label="Remove language filter"
              >
                <X size={12} />
              </button>
            </span>
          )}
          {filters.minScore && (
            <span className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Min Score: {filters.minScore}+</span>
              <button
                type="button"
                onClick={() => setParam('minScore', null)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label="Remove score filter"
              >
                <X size={12} />
              </button>
            </span>
          )}
          {filters.minEpisodes && (
            <span className="watch-pill" style={{ fontSize: 12, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>Min Ep: {filters.minEpisodes}+</span>
              <button
                type="button"
                onClick={() => setParam('minEp', null)}
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center' }}
                aria-label="Remove episodes filter"
              >
                <X size={12} />
              </button>
            </span>
          )}
          <button
            type="button"
            className="watch-pill"
            style={{
              fontSize: 12,
              padding: '4px 10px',
              background: 'rgba(239, 68, 68, 0.15)',
              color: '#f87171',
              borderColor: 'rgba(239, 68, 68, 0.3)',
            }}
            onClick={() => setSearchParams(new URLSearchParams(), { replace: true })}
          >
            <X size={12} />
            <span>Clear all</span>
          </button>
        </div>
      )}

      {error && items.length === 0 ? (
        <ErrorState
          title="Failed to load AniList catalog"
          message={error}
          onRetry={fetchAnime}
        />
      ) : isLoading ? (
        <GridSkeleton count={24} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No matching anime found"
          message="Try removing one or more filters or clearing your search query."
          onReset={() => setSearchParams(new URLSearchParams(), { replace: true })}
          resetLabel="Clear all filters"
        />
      ) : (
        <>
          <div className="browse-grid">
            {items.map((anime) => (
              <AnimeCard key={anime.routeId} anime={anime} variant="grid" />
            ))}
          </div>

          {pageInfo.lastPage > 1 && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                gap: 16,
                marginTop: 36,
                marginBottom: 20,
              }}
            >
              <button
                type="button"
                className="watch-pill"
                disabled={page <= 1 || isLoading}
                onClick={() => {
                  setParam('page', String(page - 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                style={{
                  opacity: page <= 1 ? 0.35 : 1,
                  cursor: page <= 1 ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <ChevronLeft size={14} />
                <span>Previous</span>
              </button>

              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 500,
                  color: 'rgb(var(--c-text2, 160, 160, 170))',
                }}
              >
                Page <strong style={{ color: '#ffffff' }}>{pageInfo.currentPage}</strong> of{' '}
                <strong style={{ color: '#ffffff' }}>{pageInfo.lastPage}</strong>
              </span>

              <button
                type="button"
                className="watch-pill"
                disabled={!pageInfo.hasNextPage || isLoading}
                onClick={() => {
                  setParam('page', String(page + 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                style={{
                  opacity: !pageInfo.hasNextPage ? 0.35 : 1,
                  cursor: !pageInfo.hasNextPage ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span>Next</span>
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
