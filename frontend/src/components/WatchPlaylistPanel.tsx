import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownUp,
  BookOpen,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Grid,
  Layers,
  List,
  RotateCcw,
  Search,
  Sliders,
  X,
} from 'lucide-react';
import type { EpisodeItem } from '@/src/types/anime';
import { filterEpisodeList } from '@/src/utils/catalogFilter';
import { useIsMobile } from '@/src/hooks/useMediaQuery';
import { EpisodeThumbnail } from './EpisodeThumbnail';
import { RichText } from './RichText';
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger,
} from '@/src/components/liquid-glass';

interface WatchPlaylistPanelProps {
  episodes: EpisodeItem[];
  currentEp: number;
  onSelectEpisode: (epNumber: number) => void;
  skipFiller?: boolean;
  onToggleSkipFiller?: () => void;
}

export const WatchPlaylistPanel: React.FC<WatchPlaylistPanelProps> = ({
  episodes,
  currentEp,
  onSelectEpisode,
  skipFiller: skipFillerProp,
  onToggleSkipFiller,
}) => {
  const isMobile = useIsMobile();

  const [search, setSearch] = useState('');
  const [selectedArc, setSelectedArc] = useState('All arcs');
  const [selectedSeason, setSelectedSeason] = useState('all');
  const [oldestFirst, setOldestFirst] = useState(true);
  const [hideFiller, setHideFiller] = useState(false);
  const [internalSkipFiller, setInternalSkipFiller] = useState(false);
  const skipFiller = skipFillerProp !== undefined ? skipFillerProp : internalSkipFiller;
  const handleToggleSkipFiller = onToggleSkipFiller || (() => setInternalSkipFiller((p) => !p));

  const [classificationFilter, setClassificationFilter] = useState<'all' | 'canon' | 'mixed' | 'filler'>('all');
  const [audioFilter, setAudioFilter] = useState<'all' | 'sub' | 'dub'>('all');
  const [hideThumbs, setHideThumbs] = useState(false);
  const [gridView, setGridView] = useState(false);
  const [selectedChunk, setSelectedChunk] = useState<string>('all');
  const [epLimit, setEpLimit] = useState(() => Math.max(60, currentEp + 20));
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    setEpLimit((prev) => Math.max(prev, currentEp + 20));
  }, [currentEp]);

  useEffect(() => {
    setEpLimit(Math.max(60, currentEp + 20));
  }, [search, selectedArc, selectedSeason, hideFiller, classificationFilter, audioFilter, oldestFirst, selectedChunk]);

  useEffect(() => {
    if (filtersOpen && isMobile) {
      const orig = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = orig;
      };
    }
  }, [filtersOpen, isMobile]);

  const epChunks = useMemo(() => {
    if (episodes.length <= 100) return [];
    const chunks: Array<{ label: string; start: number; end: number }> = [];
    for (let i = 0; i < episodes.length; i += 100) {
      const start = i + 1;
      const end = Math.min(i + 100, episodes.length);
      chunks.push({ label: `${start}-${end}`, start, end });
    }
    return chunks;
  }, [episodes.length]);

  const seasons = useMemo(() => {
    const uniq = Array.from(new Set(episodes.map((e) => e.season))).sort((a, b) => a - b);
    return uniq;
  }, [episodes]);

  const arcs = useMemo(() => {
    const uniq = Array.from(new Set(episodes.map((e) => e.arc)));
    return ['All arcs', ...uniq];
  }, [episodes]);

  const canonCount = useMemo(() => episodes.filter((e) => e.kind === 'canon').length, [episodes]);
  const mixedCount = useMemo(() => episodes.filter((e) => e.kind === 'mixed').length, [episodes]);
  const fillerCount = useMemo(() => episodes.filter((e) => e.kind === 'filler').length, [episodes]);
  const subCount = useMemo(() => episodes.filter((e) => e.hasSub).length, [episodes]);
  const dubCount = useMemo(() => episodes.filter((e) => e.hasDub).length, [episodes]);

  const secondaryFilterCount =
    (hideFiller ? 1 : 0) +
    (skipFiller ? 1 : 0) +
    (classificationFilter !== 'all' ? 1 : 0) +
    (selectedArc !== 'All arcs' ? 1 : 0);

  const filtered = useMemo(() => {
    let list = episodes;
    if (selectedChunk !== 'all' && !search.trim()) {
      const chunk = epChunks.find((c) => c.label === selectedChunk);
      if (chunk) {
        list = list.filter((e) => e.number >= chunk.start && e.number <= chunk.end);
      }
    }
    list = filterEpisodeList(list, {
      query: search,
      arc: selectedArc === 'All arcs' ? 'all' : selectedArc,
      classificationFilter,
      hideFiller,
      audioFilter,
      sortOrder: oldestFirst ? 'oldest' : 'newest',
    });
    if (selectedSeason !== 'all') {
      list = list.filter((e) => e.season === Number(selectedSeason));
    }
    return list;
  }, [episodes, search, selectedArc, classificationFilter, hideFiller, audioFilter, oldestFirst, selectedSeason, selectedChunk, epChunks]);

  const resetAllFilters = () => {
    setSearch('');
    setSelectedArc('All arcs');
    setSelectedSeason('all');
    setHideFiller(false);
    setClassificationFilter('all');
    setAudioFilter('all');
    setSelectedChunk('all');
    setOldestFirst(true);
  };

  return (
    <aside className="watch-panel" aria-label="Episodes playlist">
      {/* SECTION A: SEASON SELECTOR */}
      {seasons.length > 1 && (
        <GlassDropdownMenu>
          <GlassDropdownMenuTrigger className="watch-pill !h-9 !px-3.5 w-full justify-between">
            <span className="inline-flex items-center gap-2 truncate">
              <Layers size={14} />
              <span>
                {selectedSeason === 'all'
                  ? `All seasons · ${episodes.length} episodes`
                  : `Season ${selectedSeason} · ${episodes.filter((ep) => String(ep.season) === selectedSeason).length} episodes`}
              </span>
            </span>
            <ChevronDown size={14} />
          </GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent align="start">
            <GlassDropdownMenuItem onSelect={() => setSelectedSeason('all')}>
              <span className="flex-1">All seasons · {episodes.length} episodes</span>
              {selectedSeason === 'all' && <Check size={14} />}
            </GlassDropdownMenuItem>
            {seasons.map((s) => {
              const count = episodes.filter((ep) => ep.season === s).length;
              return (
                <GlassDropdownMenuItem
                  key={s}
                  onSelect={() => setSelectedSeason(String(s))}
                >
                  <span className="flex-1">Season {s} · {count} episodes</span>
                  {selectedSeason === String(s) && <Check size={14} />}
                </GlassDropdownMenuItem>
              );
            })}
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>
      )}

      {/* SECTION B: EPISODE SEARCH */}
      <div className="browse-search-pill" style={{ width: '100%', height: 38, borderRadius: 12 }}>
        <Search size={15} style={{ opacity: 0.6, flexShrink: 0 }} />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search episodes by number or title..."
          style={{ width: '100%' }}
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            aria-label="Clear search"
            style={{
              display: 'grid',
              placeItems: 'center',
              width: 24,
              height: 24,
              border: 0,
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
              padding: 0,
              opacity: 0.7,
            }}
          >
            <X size={14} />
          </button>
        )}
      </div>

      {/* SECTION C & D: PRIMARY CONTROLS & AUDIO SEGMENT */}
      <div className="watch-ep-ctrl-bar">
        {/* Audio Filter Segmented Switch */}
        <div className="watch-audio-segment" role="group" aria-label="Audio filter">
          <button
            type="button"
            className={`watch-audio-seg-btn ${audioFilter === 'all' ? 'is-active' : ''}`}
            onClick={() => setAudioFilter('all')}
          >
            All
          </button>
          <button
            type="button"
            className={`watch-audio-seg-btn ${audioFilter === 'sub' ? 'is-active' : ''}`}
            onClick={() => setAudioFilter('sub')}
          >
            SUB {subCount > 0 && <span className="watch-audio-seg-count">{subCount}</span>}
          </button>
          <button
            type="button"
            className={`watch-audio-seg-btn ${audioFilter === 'dub' ? 'is-active' : ''}`}
            onClick={() => setAudioFilter('dub')}
          >
            DUB {dubCount > 0 && <span className="watch-audio-seg-count">{dubCount}</span>}
          </button>
        </div>

        {/* View & Filter Action Icons */}
        <div className="watch-ep-ctrl-actions">
          <button
            type="button"
            className="watch-ep-action-btn"
            onClick={() => setOldestFirst((p) => !p)}
            title={oldestFirst ? 'Showing oldest first' : 'Showing newest first'}
            aria-label="Toggle sort order"
          >
            <ArrowDownUp size={13} />
            <span className="watch-ep-action-label">{oldestFirst ? '1→N' : 'N→1'}</span>
          </button>

          <button
            type="button"
            className={`watch-ep-action-btn ${gridView ? 'is-active' : ''}`}
            onClick={() => setGridView((p) => !p)}
            title={gridView ? 'Switch to list view' : 'Switch to grid view'}
            aria-label="Toggle grid or list view"
          >
            {gridView ? <List size={14} /> : <Grid size={14} />}
          </button>

          <button
            type="button"
            className={`watch-ep-action-btn ${hideThumbs ? 'is-active' : ''}`}
            onClick={() => setHideThumbs((p) => !p)}
            title={hideThumbs ? 'Show thumbnails' : 'Hide thumbnails (anti-spoiler)'}
            aria-label="Toggle spoiler thumbnails"
          >
            {hideThumbs ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>

          {/* Secondary Filters Button */}
          <button
            type="button"
            className={`watch-ep-action-btn ${secondaryFilterCount > 0 ? 'is-active' : ''}`}
            onClick={() => setFiltersOpen((p) => !p)}
            title="More episode filters"
            aria-label="Episode filters"
            aria-expanded={filtersOpen}
          >
            <Sliders size={13} />
            <span className="watch-ep-action-label">Filters</span>
            {secondaryFilterCount > 0 && (
              <span className="watch-ep-filter-badge">{secondaryFilterCount}</span>
            )}
          </button>
        </div>
      </div>

      {/* SECTION E: EPISODE RANGE SELECTOR (HORIZONTALLY SCROLLABLE) */}
      {epChunks.length > 0 && !search.trim() && (
        <div className="watch-range-rail" role="tablist" aria-label="Episode range chunks">
          <button
            type="button"
            role="tab"
            aria-selected={selectedChunk === 'all'}
            className={`watch-range-pill ${selectedChunk === 'all' ? 'is-active' : ''}`}
            onClick={() => setSelectedChunk('all')}
          >
            All eps
          </button>
          {epChunks.map((chunk) => (
            <button
              key={chunk.label}
              type="button"
              role="tab"
              aria-selected={selectedChunk === chunk.label}
              className={`watch-range-pill ${selectedChunk === chunk.label ? 'is-active' : ''}`}
              onClick={() => setSelectedChunk(chunk.label)}
            >
              {chunk.label}
            </button>
          ))}
        </div>
      )}

      {/* SECTION F: EPISODE STATUS METADATA ROW */}
      <div className="watch-ep-status-row">
        <span className="watch-ep-count-text">
          {filtered.length} {filtered.length === 1 ? 'episode' : 'episodes'}
          {search && ` matching "${search}"`}
        </span>

        <div className="watch-ep-indicators">
          {canonCount > 0 && (
            <span className="watch-ep-stat-tag">
              <i style={{ color: '#4ade80' }}>●</i> {canonCount} Canon
            </span>
          )}
          {mixedCount > 0 && (
            <span className="watch-ep-stat-tag">
              <i style={{ color: '#facc15' }}>●</i> {mixedCount} Mixed
            </span>
          )}
          {fillerCount > 0 && (
            <span className="watch-ep-stat-tag">
              <i style={{ color: '#fb7185' }}>●</i> {fillerCount} Filler
            </span>
          )}
        </div>
      </div>

      {/* SECTION G: EPISODE LIST / GRID */}
      {filtered.length === 0 ? (
        <div className="watch-ep-empty">
          <p style={{ margin: 0, fontWeight: 600 }}>No episodes found</p>
          <p style={{ margin: '4px 0 12px', fontSize: 12, opacity: 0.65 }}>
            No episodes match your current search and filter settings.
          </p>
          <button
            type="button"
            className="watch-pill"
            onClick={resetAllFilters}
            style={{ margin: '0 auto', fontSize: 12 }}
          >
            <RotateCcw size={12} />
            <span>Reset filters</span>
          </button>
        </div>
      ) : gridView ? (
        <div className="ep-num-grid ep-num-grid--panel">
          {filtered.slice(0, epLimit * 2).map((ep) => {
            const active = ep.number === currentEp;
            return (
              <button
                key={ep.number}
                type="button"
                onClick={() => onSelectEpisode(ep.number)}
                className={`ep-num-btn ${active ? 'is-active' : ''}`}
                aria-label={`Episode ${ep.number}`}
              >
                <span>{ep.number}</span>
              </button>
            );
          })}
          {filtered.length > epLimit * 2 && (
            <button
              type="button"
              className="watch-pill"
              onClick={() => setEpLimit((n) => n + 60)}
              style={{ gridColumn: '1 / -1', justifyContent: 'center', height: 36, marginTop: 4 }}
            >
              Show more episodes ({(filtered.length - epLimit * 2).toLocaleString()} more)
            </button>
          )}
        </div>
      ) : (
        <div className="watch-panel__list">
          {filtered.slice(0, epLimit).map((ep) => {
            const active = ep.number === currentEp;
            return (
              <button
                key={ep.number}
                type="button"
                onClick={() => onSelectEpisode(ep.number)}
                className={`watch-ep-row ${active ? 'is-active' : ''}`}
                style={{ textAlign: 'start' }}
              >
                {!hideThumbs && (
                  <div className="watch-ep-row__thumb">
                    <EpisodeThumbnail
                      src={ep.thumbnail}
                      alt={ep.title}
                      episodeNumber={ep.number}
                    />
                    {active && <span className="watch-ep-row__now">PLAYING</span>}
                  </div>
                )}
                <div className="watch-ep-row__body">
                  <div className="watch-ep-row__head">
                    <span className="watch-ep-row__num">EP {ep.number}</span>
                    <span className="watch-ep-row__title">{ep.title}</span>
                  </div>
                  <div className="watch-ep-row__meta">
                    {ep.duration && <span>{ep.duration}</span>}
                    {ep.kind && ep.kind !== 'unknown' && (
                      <span
                        className="watch-ep-row__badge"
                        style={{
                          color: ep.kind === 'canon' ? '#4ade80' : ep.kind === 'filler' ? '#fb7185' : '#facc15',
                          borderColor: ep.kind === 'canon' ? 'rgba(74, 222, 128, 0.3)' : ep.kind === 'filler' ? 'rgba(251, 113, 133, 0.3)' : 'rgba(250, 204, 21, 0.3)',
                        }}
                      >
                        {ep.kind.toUpperCase()}
                      </span>
                    )}
                    {ep.hasSub && <span className="watch-ep-row__badge">SUB</span>}
                    {ep.hasDub && <span className="watch-ep-row__badge">DUB</span>}
                    {ep.source === 'episode_sync' && ep.isPlayable === false && (
                      <span
                        className="watch-ep-row__badge"
                        style={{ color: '#fbbf24', borderColor: 'rgba(251, 191, 36, 0.35)' }}
                      >
                        PROCESSING
                      </span>
                    )}
                  </div>
                  {ep.synopsis && (
                    <RichText
                      text={ep.synopsis}
                      mode="compact"
                      collapseBreaks
                      as="p"
                      className="watch-ep-row__syn"
                    />
                  )}
                </div>
              </button>
            );
          })}
          {filtered.length > epLimit && (
            <button
              type="button"
              className="watch-pill"
              onClick={() => setEpLimit((n) => n + 60)}
              style={{ justifyContent: 'center', height: 38, marginTop: 4 }}
            >
              Show more episodes ({(filtered.length - epLimit).toLocaleString()} remaining)
            </button>
          )}
        </div>
      )}

      {/* SECONDARY FILTERS MODAL (DESKTOP POPOVER & MOBILE BOTTOM SHEET) */}
      {filtersOpen && (
        isMobile ? (
          createPortal(
            <>
              <div
                className="sheet-mobile-scrim"
                onClick={() => setFiltersOpen(false)}
                aria-hidden="true"
              />
              <div className="ambient-tune-sheet" role="dialog" aria-modal="true" aria-label="Episode filters">
                <div className="ambient-tune-sheet__handle" aria-hidden="true" />
                <div className="watch-settings-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Sliders size={16} className="watch-settings-head__icon" />
                    <h3 className="watch-settings-head__title">Episode Filters</h3>
                  </div>
                  <button
                    type="button"
                    className="watch-settings-head__close"
                    onClick={() => setFiltersOpen(false)}
                  >
                    Done
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 12 }}>
                  {/* Story Arcs */}
                  {arcs.length > 2 && (
                    <div>
                      <span className="watch-settings-group-title" style={{ display: 'block', marginBottom: 8 }}>
                        Story Arc
                      </span>
                      <GlassDropdownMenu>
                        <GlassDropdownMenuTrigger className="watch-pill !h-9 !px-3.5 w-full justify-between">
                          <span className="inline-flex items-center gap-2 truncate">
                            <BookOpen size={14} />
                            <span>{selectedArc}</span>
                          </span>
                          <ChevronDown size={14} />
                        </GlassDropdownMenuTrigger>
                        <GlassDropdownMenuContent align="start">
                          {arcs.map((arc) => (
                            <GlassDropdownMenuItem key={arc} onSelect={() => setSelectedArc(arc)}>
                              <span className="flex-1">{arc}</span>
                              {selectedArc === arc && <Check size={14} />}
                            </GlassDropdownMenuItem>
                          ))}
                        </GlassDropdownMenuContent>
                      </GlassDropdownMenu>
                    </div>
                  )}

                  {/* Filler Options */}
                  <div>
                    <span className="watch-settings-group-title" style={{ display: 'block', marginBottom: 8 }}>
                      Filler Options
                    </span>
                    <div className="watch-settings-toggles-card">
                      <label className="watch-settings-toggle-row">
                        <div>
                          <span style={{ fontWeight: 600, fontSize: 13.5, display: 'block' }}>Hide Filler Episodes</span>
                          <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.56)' }}>
                            Remove non-canon filler from the episode list ({fillerCount} total)
                          </span>
                        </div>
                        <input
                          type="checkbox"
                          checked={hideFiller}
                          onChange={(e) => setHideFiller(e.target.checked)}
                        />
                      </label>

                      <label className="watch-settings-toggle-row">
                        <div>
                          <span style={{ fontWeight: 600, fontSize: 13.5, display: 'block' }}>Auto-Skip Filler</span>
                          <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.56)' }}>
                            Jump directly to next canon episode during playback
                          </span>
                        </div>
                        <input
                          type="checkbox"
                          checked={skipFiller}
                          onChange={handleToggleSkipFiller}
                        />
                      </label>
                    </div>
                  </div>

                  {/* Classification Filter */}
                  <div>
                    <span className="watch-settings-group-title" style={{ display: 'block', marginBottom: 8 }}>
                      Episode Type
                    </span>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                      <button
                        type="button"
                        className={`watch-pill ${classificationFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setClassificationFilter('all')}
                        style={{ height: 36, justifyContent: 'center' }}
                      >
                        All Types
                      </button>
                      <button
                        type="button"
                        className={`watch-pill ${classificationFilter === 'canon' ? 'active' : ''}`}
                        onClick={() => setClassificationFilter('canon')}
                        style={{ height: 36, justifyContent: 'center' }}
                      >
                        <i style={{ color: '#4ade80' }}>●</i> Canon ({canonCount})
                      </button>
                      <button
                        type="button"
                        className={`watch-pill ${classificationFilter === 'mixed' ? 'active' : ''}`}
                        onClick={() => setClassificationFilter('mixed')}
                        style={{ height: 36, justifyContent: 'center' }}
                      >
                        <i style={{ color: '#facc15' }}>●</i> Mixed ({mixedCount})
                      </button>
                      <button
                        type="button"
                        className={`watch-pill ${classificationFilter === 'filler' ? 'active' : ''}`}
                        onClick={() => setClassificationFilter('filler')}
                        style={{ height: 36, justifyContent: 'center' }}
                      >
                        <i style={{ color: '#fb7185' }}>●</i> Filler ({fillerCount})
                      </button>
                    </div>
                  </div>

                  {/* Actions */}
                  <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
                    <button
                      type="button"
                      className="watch-pill"
                      onClick={() => {
                        setHideFiller(false);
                        setClassificationFilter('all');
                        setSelectedArc('All arcs');
                      }}
                      style={{ flex: 1, height: 40, justifyContent: 'center' }}
                    >
                      <RotateCcw size={13} />
                      <span>Reset</span>
                    </button>
                    <button
                      type="button"
                      className="watch-pill"
                      onClick={() => setFiltersOpen(false)}
                      style={{ flex: 1, height: 40, justifyContent: 'center', background: '#ffffff', color: '#09090b', fontWeight: 700 }}
                    >
                      <span>Apply Filters</span>
                    </button>
                  </div>
                </div>
              </div>
            </>,
            document.body
          )
        ) : (
          <div className="watch-ep-filters-inline-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#ffffff' }}>Filter Episodes</span>
              <button
                type="button"
                className="yt-icon-button"
                style={{ width: 26, height: 26 }}
                onClick={() => setFiltersOpen(false)}
              >
                <X size={14} />
              </button>
            </div>

            {arcs.length > 2 && (
              <div style={{ marginBottom: 10 }}>
                <GlassDropdownMenu>
                  <GlassDropdownMenuTrigger className="watch-pill !h-8 !px-3 !text-xs w-full justify-between">
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <BookOpen size={13} />
                      <span>{selectedArc}</span>
                    </span>
                    <ChevronDown size={13} />
                  </GlassDropdownMenuTrigger>
                  <GlassDropdownMenuContent align="start">
                    {arcs.map((arc) => (
                      <GlassDropdownMenuItem key={arc} onSelect={() => setSelectedArc(arc)}>
                        <span className="flex-1">{arc}</span>
                        {selectedArc === arc && <Check size={13} />}
                      </GlassDropdownMenuItem>
                    ))}
                  </GlassDropdownMenuContent>
                </GlassDropdownMenu>
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              <button
                type="button"
                className={`watch-pill ${hideFiller ? 'active' : ''}`}
                onClick={() => setHideFiller((p) => !p)}
                style={{ height: 28, fontSize: 11.5 }}
              >
                <span>Hide Filler</span>
                {fillerCount > 0 && <span style={{ opacity: 0.65 }}>{fillerCount}</span>}
              </button>

              <button
                type="button"
                className={`watch-pill ${skipFiller ? 'active' : ''}`}
                onClick={handleToggleSkipFiller}
                style={{ height: 28, fontSize: 11.5 }}
              >
                <span>Skip Filler</span>
              </button>

              <button
                type="button"
                className={`watch-pill ${classificationFilter === 'canon' ? 'active' : ''}`}
                onClick={() => setClassificationFilter((p) => (p === 'canon' ? 'all' : 'canon'))}
                style={{ height: 28, fontSize: 11.5 }}
              >
                <i style={{ color: '#4ade80' }}>●</i> Canon
              </button>

              <button
                type="button"
                className={`watch-pill ${classificationFilter === 'filler' ? 'active' : ''}`}
                onClick={() => setClassificationFilter((p) => (p === 'filler' ? 'all' : 'filler'))}
                style={{ height: 28, fontSize: 11.5 }}
              >
                <i style={{ color: '#fb7185' }}>●</i> Filler
              </button>
            </div>
          </div>
        )
      )}
    </aside>
  );
};
