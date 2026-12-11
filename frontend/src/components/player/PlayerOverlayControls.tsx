import React from 'react';
import { createPortal } from 'react-dom';
import {
  Captions,
  Check,
  ChevronRight,
  Headphones,
  Maximize,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type { AudioTrackState, QualityState, SubtitleTrackOption } from '../../services/player/hls';
import type { BufferedRangePct, PlayerChapterMarker } from './playerUtils';
import {
  formatPlayerTime,
  PLAYER_SPEEDS,
  resolveDropdownMenuChange,
  resolveSettingsPortalRoot,
} from './playerUtils';
import { PlayerProgressBar } from './PlayerProgressBar';
import { PlayerSettingsPanel, type PlayerSettingsCategory } from './PlayerSettingsPanel';
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from '@/src/components/liquid-glass';

export type InVideoMenuId = 'quality' | 'speed' | 'audio' | 'subtitles' | 'settings' | 'advanced' | null;

interface PlayerOverlayControlsProps {
  visible: boolean;
  animeTitle: string;
  animeLogoUrl?: string;
  isFullscreen: boolean;
  isPlaying: boolean;
  isBusyOverlay: boolean;
  onTogglePlay: () => void;
  currentTime: number;
  duration: number;
  bufferedRanges: BufferedRangePct[];
  onSeek: (sec: number) => void;
  skipStepSec: number;
  onSkipBy: (deltaSec: number) => void;
  volume: number;
  muted: boolean;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  playbackSpeed: number;
  onSelectSpeed: (speed: number) => void;
  qualityState: QualityState | null;
  onSelectQuality: (idx: number) => void;
  audioState: AudioTrackState;
  onSelectAudioTrack: (id: number) => void;
  audioMode: 'sub' | 'dub';
  onToggleAudioMode?: (next: 'sub' | 'dub') => void;
  supportsSubDub: boolean;
  subtitleTracks: SubtitleTrackOption[];
  selectedSubtitleTrack: number;
  onSelectSubtitleTrack: (index: number) => void;
  autoplayNext: boolean;
  autoplaySupported: boolean;
  onToggleAutoplay: () => void;
  autoSkip: boolean;
  autoSkipSupported: boolean;
  onToggleAutoSkip: () => void;
  ambientMode: boolean;
  onToggleAmbient: () => void;
  onTogglePiP: () => void;
  onToggleFullscreen: () => void;
  hasPrev: boolean;
  hasNext: boolean;
  onPrevEpisode?: () => void;
  onNextEpisode?: () => void;
  openMenu: InVideoMenuId;
  setOpenMenu: (menu: InVideoMenuId) => void;
  settingsCategory: PlayerSettingsCategory;
  setSettingsCategory: (cat: PlayerSettingsCategory) => void;
  serverLabel: string;
  chapters?: PlayerChapterMarker[];
}

export const PlayerOverlayControls: React.FC<PlayerOverlayControlsProps> = ({
  visible,
  animeTitle,
  animeLogoUrl,
  isFullscreen,
  isPlaying,
  isBusyOverlay,
  onTogglePlay,
  currentTime,
  duration,
  bufferedRanges,
  onSeek,
  skipStepSec,
  onSkipBy,
  volume,
  muted,
  onVolumeChange,
  onToggleMute,
  playbackSpeed,
  onSelectSpeed,
  qualityState,
  onSelectQuality,
  audioState,
  onSelectAudioTrack,
  audioMode,
  onToggleAudioMode,
  supportsSubDub,
  subtitleTracks,
  selectedSubtitleTrack,
  onSelectSubtitleTrack,
  autoplayNext,
  autoplaySupported,
  onToggleAutoplay,
  autoSkip,
  autoSkipSupported,
  onToggleAutoSkip,
  ambientMode,
  onToggleAmbient,
  onTogglePiP,
  onToggleFullscreen,
  hasPrev,
  hasNext,
  onPrevEpisode,
  onNextEpisode,
  openMenu,
  setOpenMenu,
  settingsCategory,
  setSettingsCategory,
  serverLabel,
  chapters,
}) => {
  const isCompactViewport = useMediaQuery('(max-width: 767px), (orientation: landscape) and (max-height: 540px)');
  const useMobileSheet = isCompactViewport && !isFullscreen;
  const useGlassNeckMenus = !isFullscreen && !useMobileSheet;
  const [animeLogoError, setAnimeLogoError] = React.useState(false);
  const [brandLogoError, setBrandLogoError] = React.useState(false);
  const openingAdvancedRef = React.useRef(false);
  const advancedOpenFrameRef = React.useRef<number | null>(null);
  const advancedOpenTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    setAnimeLogoError(false);
  }, [animeLogoUrl]);

  React.useEffect(() => {
    return () => {
      if (advancedOpenFrameRef.current !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(advancedOpenFrameRef.current);
      }
      if (advancedOpenTimerRef.current !== null) {
        clearTimeout(advancedOpenTimerRef.current);
      }
    };
  }, []);

  const openAllSettingsPanel = React.useCallback(
    (cat: PlayerSettingsCategory = 'overview') => {
      openingAdvancedRef.current = true;
      setSettingsCategory(cat);
      setOpenMenu(null);

      if (advancedOpenFrameRef.current !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(advancedOpenFrameRef.current);
        advancedOpenFrameRef.current = null;
      }
      if (advancedOpenTimerRef.current !== null) {
        clearTimeout(advancedOpenTimerRef.current);
        advancedOpenTimerRef.current = null;
      }

      const openAdvanced = () => {
        openingAdvancedRef.current = false;
        advancedOpenFrameRef.current = null;
        advancedOpenTimerRef.current = null;
        setOpenMenu('advanced');
      };

      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        advancedOpenFrameRef.current = window.requestAnimationFrame(openAdvanced);
      } else {
        advancedOpenTimerRef.current = setTimeout(openAdvanced, 0);
      }
    },
    [setOpenMenu, setSettingsCategory]
  );

  const toggleMenu = (menu: Exclude<InVideoMenuId, null>, cat?: PlayerSettingsCategory) => {
    if (menu === 'advanced') {
      openAllSettingsPanel(cat ?? 'overview');
      return;
    }
    if (menu === 'settings') {
      if (isCompactViewport) {
        if (openMenu === 'advanced') {
          setOpenMenu(null);
        } else {
          setSettingsCategory('overview');
          setOpenMenu('advanced');
        }
        return;
      }
      setOpenMenu(openMenu === 'settings' || openMenu === 'advanced' ? null : 'settings');
      return;
    }
    setOpenMenu(openMenu === menu ? null : menu);
  };

  const getSettingsPortalTarget = () => {
    if (typeof document === 'undefined') return null;
    return resolveSettingsPortalRoot<Element>(document);
  };

  const renderMenuLayer = (menuNode: React.ReactNode) => {
    if (!menuNode) return null;
    const portalTarget = getSettingsPortalTarget();
    if (useMobileSheet && portalTarget) {
      return createPortal(
        <div
          className="gp-mobile-sheet-scrim"
          role="presentation"
          onClick={() => setOpenMenu(null)}
        >
          {menuNode}
        </div>,
        portalTarget
      );
    }
    return menuNode;
  };

  const renderAdvancedSettingsLayer = (panelNode: React.ReactNode) => {
    if (!panelNode) return null;
    const portalTarget = getSettingsPortalTarget();
    if (!portalTarget) return panelNode;
    if (useMobileSheet) {
      return createPortal(
        <div
          className="gp-mobile-sheet-scrim"
          role="presentation"
          onClick={() => setOpenMenu(null)}
        >
          {panelNode}
        </div>,
        portalTarget
      );
    }
    return createPortal(
      <>
        <div
          className="gp-desktop-settings-scrim"
          role="presentation"
          onClick={() => setOpenMenu(null)}
          onPointerDown={(e) => e.stopPropagation()}
        />
        {panelNode}
      </>,
      portalTarget
    );
  };

  return (
    <div
      className={`gp-overlay${visible ? ' is-visible' : ''}`}
      aria-hidden={!visible && openMenu === null}
    >
      {/* Upper Header Inside Player: Anime Title/Logo (Left) & 7Anime Logo (Right) */}
      <div className="glassplayer__top-bar">
        <div className="glassplayer__top-left">
          {animeLogoUrl && !animeLogoError ? (
            <img
              src={animeLogoUrl}
              alt={animeTitle}
              className="glassplayer__anime-logo"
              referrerPolicy="no-referrer"
              onError={() => setAnimeLogoError(true)}
            />
          ) : (
            <span className="glassplayer__anime-title">{animeTitle}</span>
          )}
        </div>
        <div className="glassplayer__top-right">
          {!brandLogoError ? (
            <img
              src="/assets/branding/7anime-logo.webp"
              alt="7Anime"
              className="glassplayer__brand-logo"
              onError={(e) => {
                const img = e.currentTarget;
                if (!img.dataset.fallback) {
                  img.dataset.fallback = '1';
                  img.src = '/assets/branding/7anime-logo.png';
                } else {
                  setBrandLogoError(true);
                }
              }}
            />
          ) : (
            <span className="glassplayer__brand-text">7ANIME</span>
          )}
        </div>
      </div>

      {/* Center Transport Cluster: single Play/Pause on desktop; -10s / Play / +10s on mobile */}
      {!isBusyOverlay && openMenu === null && (
        <div className="glassplayer__center-cluster">
          <button
            type="button"
            className="glassplayer__center-skip"
            aria-label={`Back ${skipStepSec} seconds`}
            title={`Seek -${skipStepSec}s (J)`}
            onClick={(e) => {
              e.stopPropagation();
              onSkipBy(-skipStepSec);
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <RotateCcw size={18} />
            <span className="glassplayer__center-skip-sec">{skipStepSec}</span>
          </button>

          <button
            type="button"
            className="glassplayer__center-play"
            aria-label={isPlaying ? 'Pause' : 'Play'}
            title={isPlaying ? 'Pause (Space / K)' : 'Play (Space / K)'}
            onClick={(e) => {
              e.stopPropagation();
              onTogglePlay();
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {isPlaying ? (
              <Pause size={26} fill="currentColor" />
            ) : (
              <Play size={28} fill="currentColor" style={{ marginLeft: 3 }} />
            )}
          </button>

          <button
            type="button"
            className="glassplayer__center-skip"
            aria-label={`Forward ${skipStepSec} seconds`}
            title={`Seek +${skipStepSec}s (L)`}
            onClick={(e) => {
              e.stopPropagation();
              onSkipBy(skipStepSec);
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <RotateCw size={18} />
            <span className="glassplayer__center-skip-sec">{skipStepSec}</span>
          </button>
        </div>
      )}

      {/* Compact Quick Menu matching E:\ani.pm-main glassplayer__menu (Quality + Speed + Audio + Subtitles) */}
      {!useGlassNeckMenus && openMenu === 'settings' && renderMenuLayer(
        <div
          className={`glassplayer__menu${isCompactViewport ? ' is-mobile-sheet' : ''}`}
          role="dialog"
          aria-modal={useMobileSheet}
          aria-label="Player quick settings"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="glassplayer__menu-label">Quality</div>
          {qualityState && qualityState.levels.length > 1 ? (
            <div className="glassplayer__menu-pills">
              <button
                type="button"
                className={`glassplayer__menu-pill${qualityState.autoMode ? ' is-active' : ''}`}
                onClick={() => onSelectQuality(-1)}
              >
                Auto
              </button>
              {[...qualityState.levels].reverse().map((lvl) => {
                const active = !qualityState.autoMode && qualityState.selectedLevel === lvl.index;
                return (
                  <button
                    key={lvl.index}
                    type="button"
                    className={`glassplayer__menu-pill${active ? ' is-active' : ''}`}
                    onClick={() => onSelectQuality(lvl.index)}
                  >
                    {lvl.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="glassplayer__menu-empty">Auto quality ({serverLabel})</div>
          )}

          <div className="glassplayer__menu-label">Speed</div>
          <div className="glassplayer__menu-pills">
            {([0.5, 1, 1.25, 1.5, 2] as const).map((sp) => {
              const active = playbackSpeed === sp;
              return (
                <button
                  key={sp}
                  type="button"
                  className={`glassplayer__menu-pill${active ? ' is-active' : ''}`}
                  onClick={() => onSelectSpeed(sp)}
                >
                  {sp}x
                </button>
              );
            })}
          </div>

          {audioState.tracks.length > 0 && (
            <>
              <div className="glassplayer__menu-label">Audio Track</div>
              <div className="glassplayer__menu-pills">
                {audioState.tracks.map((tr) => {
                  const active = tr.id === audioState.selectedTrack;
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      className={`glassplayer__menu-pill${active ? ' is-active' : ''}`}
                      onClick={() => onSelectAudioTrack(tr.id)}
                    >
                      {tr.name}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div className="glassplayer__menu-toggles">
            <button
              type="button"
              className={`glassplayer__menu-toggle${autoplaySupported && autoplayNext ? ' is-active' : ''}`}
              disabled={!autoplaySupported}
              onClick={onToggleAutoplay}
            >
              Autoplay
            </button>
            <button
              type="button"
              className={`glassplayer__menu-toggle${autoSkipSupported && autoSkip ? ' is-active' : ''}`}
              disabled={!autoSkipSupported}
              onClick={onToggleAutoSkip}
            >
              Auto-skip
            </button>
          </div>

          <button
            type="button"
            className="glassplayer__menu-more"
            onClick={() => openAllSettingsPanel('overview')}
          >
            <span>All settings, Subtitles &amp; Ambient</span>
            <ChevronRight size={14} />
          </button>
        </div>
      )}

      {/* Subtitles Track Selector Menu */}
      {!useGlassNeckMenus && openMenu === 'subtitles' && renderMenuLayer(
        <div
          className={`glassplayer__menu${isCompactViewport ? ' is-mobile-sheet' : ''}`}
          role="menu"
          aria-label="Subtitles options"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {isCompactViewport && <div className="gp-settings__grabber" aria-hidden="true" />}
          <div className="glassplayer__menu-head">
            <div className="glassplayer__menu-label">Subtitles</div>
            {isCompactViewport && (
              <button
                type="button"
                className="gp-settings__close"
                aria-label="Close subtitles menu"
                onClick={() => setOpenMenu(null)}
              >
                <X size={15} />
              </button>
            )}
          </div>
          <div className="glassplayer__menu-list">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={selectedSubtitleTrack < 0}
              className={`gp-popover-item${selectedSubtitleTrack < 0 ? ' is-selected' : ''}`}
              onClick={() => {
                onSelectSubtitleTrack(-1);
                setOpenMenu(null);
              }}
            >
              <span>Off</span>
              {selectedSubtitleTrack < 0 && <Check size={14} />}
            </button>
            {subtitleTracks.map((tr) => {
              const selected = selectedSubtitleTrack === tr.index;
              return (
                <button
                  key={tr.index}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className={`gp-popover-item${selected ? ' is-selected' : ''}`}
                  onClick={() => {
                    onSelectSubtitleTrack(tr.index);
                    setOpenMenu(null);
                  }}
                >
                  <span>{tr.label}</span>
                  {selected && <Check size={14} />}
                </button>
              );
            })}
          </div>
          {subtitleTracks.length === 0 && (
            <div className="glassplayer__menu-empty" style={{ marginTop: 6 }}>
              No external subtitle tracks available on {serverLabel}.
            </div>
          )}
          <button
            type="button"
            className="glassplayer__menu-more"
            onClick={() => openAllSettingsPanel('subtitles')}
          >
            <span>Subtitle appearance &amp; size</span>
            <ChevronRight size={14} />
          </button>
        </div>
      )}

      {/* Audio Track Selector Menu */}
      {!useGlassNeckMenus && openMenu === 'audio' && renderMenuLayer(
        <div
          className={`glassplayer__menu${isCompactViewport ? ' is-mobile-sheet' : ''}`}
          role="menu"
          aria-label="Audio track options"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {isCompactViewport && <div className="gp-settings__grabber" aria-hidden="true" />}
          <div className="glassplayer__menu-head">
            <div className="glassplayer__menu-label">Audio Track</div>
            {isCompactViewport && (
              <button
                type="button"
                className="gp-settings__close"
                aria-label="Close audio track menu"
                onClick={() => setOpenMenu(null)}
              >
                <X size={15} />
              </button>
            )}
          </div>
          {audioState.tracks.length > 0 ? (
            <div className="glassplayer__menu-list">
              {audioState.tracks.map((tr) => {
                const selected = tr.id === audioState.selectedTrack;
                return (
                  <button
                    key={tr.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className={`gp-popover-item${selected ? ' is-selected' : ''}`}
                    onClick={() => {
                      onSelectAudioTrack(tr.id);
                      setOpenMenu(null);
                    }}
                  >
                    <span>{tr.name}</span>
                    {selected && <Check size={14} />}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="glassplayer__menu-empty">
              {supportsSubDub
                ? `Using ${audioMode.toUpperCase()} stream on ${serverLabel}.`
                : `Single muxed audio stream on ${serverLabel}.`}
            </div>
          )}
        </div>
      )}

      {/* Quality / Speed Direct Submenus (when opened individually) */}
      {!useGlassNeckMenus && (openMenu === 'quality' || openMenu === 'speed') && renderMenuLayer(
        <div
          className={`glassplayer__menu${isCompactViewport ? ' is-mobile-sheet' : ''}`}
          role="menu"
          aria-label={`${openMenu} options`}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {isCompactViewport && <div className="gp-settings__grabber" aria-hidden="true" />}
          {openMenu === 'quality' && (
            <>
              <div className="glassplayer__menu-head">
                <div className="glassplayer__menu-label">Quality</div>
                {isCompactViewport && (
                  <button
                    type="button"
                    className="gp-settings__close"
                    aria-label="Close quality menu"
                    onClick={() => setOpenMenu(null)}
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
              {qualityState && qualityState.levels.length > 1 ? (
                <div className="glassplayer__menu-pills">
                  <button
                    type="button"
                    className={`glassplayer__menu-pill${qualityState.autoMode ? ' is-active' : ''}`}
                    onClick={() => {
                      onSelectQuality(-1);
                      setOpenMenu(null);
                    }}
                  >
                    Auto
                  </button>
                  {[...qualityState.levels].reverse().map((lvl) => {
                    const active = !qualityState.autoMode && qualityState.selectedLevel === lvl.index;
                    return (
                      <button
                        key={lvl.index}
                        type="button"
                        className={`glassplayer__menu-pill${active ? ' is-active' : ''}`}
                        onClick={() => {
                          onSelectQuality(lvl.index);
                          setOpenMenu(null);
                        }}
                      >
                        {lvl.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="glassplayer__menu-empty">Auto quality ({serverLabel})</div>
              )}
            </>
          )}

          {openMenu === 'speed' && (
            <>
              <div className="glassplayer__menu-head">
                <div className="glassplayer__menu-label">Speed</div>
                {isCompactViewport && (
                  <button
                    type="button"
                    className="gp-settings__close"
                    aria-label="Close speed menu"
                    onClick={() => setOpenMenu(null)}
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
              <div className="glassplayer__menu-pills">
                {PLAYER_SPEEDS.map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    className={`glassplayer__menu-pill${playbackSpeed === sp ? ' is-active' : ''}`}
                    onClick={() => {
                      onSelectSpeed(sp);
                      setOpenMenu(null);
                    }}
                  >
                    {sp}x
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Full 6-Category Advanced Settings Panel (Subtitles, Ambient, Shortcuts, Playback) */}
      {openMenu === 'advanced' && renderAdvancedSettingsLayer(
        <PlayerSettingsPanel
          initialCategory={settingsCategory}
          onClose={() => setOpenMenu(null)}
          qualityState={qualityState}
          onSelectQuality={onSelectQuality}
          audioState={audioState}
          onSelectAudioTrack={onSelectAudioTrack}
          audioMode={audioMode}
          supportsSubDub={supportsSubDub}
          subtitleTracks={subtitleTracks}
          selectedSubtitleTrack={selectedSubtitleTrack}
          onSelectSubtitleTrack={onSelectSubtitleTrack}
          playbackSpeed={playbackSpeed}
          onSelectSpeed={onSelectSpeed}
          autoSkipAvailable={autoSkipSupported}
          serverLabel={serverLabel}
          variant={useMobileSheet ? 'sheet' : 'desktop-portal'}
        />
      )}

      {/* Bottom Controls Gradient + Progress + Reference Icon Bar (mirrors E:\ani.pm-main glassplayer__controls) */}
      <div
        className="glassplayer__controls"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <PlayerProgressBar
          currentTime={currentTime}
          duration={duration}
          bufferedRanges={bufferedRanges}
          onSeek={onSeek}
          chapters={chapters}
          seekStepSec={5}
        />

        <div className="glassplayer__bar">
          <div className="glassplayer__group">
            <button
              type="button"
              className="glassplayer__btn"
              aria-label="Previous episode"
              title="Previous episode (P)"
              disabled={!hasPrev}
              onClick={onPrevEpisode}
              style={{ opacity: hasPrev ? 1 : 0.35 }}
            >
              <SkipBack size={16} />
            </button>

            <button
              type="button"
              className="glassplayer__btn"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title={isPlaying ? 'Pause (Space / K)' : 'Play (Space / K)'}
              onClick={onTogglePlay}
            >
              {isPlaying ? <Pause size={18} /> : <Play size={18} />}
            </button>

            <button
              type="button"
              className="glassplayer__btn"
              aria-label="Next episode"
              title="Next episode (N)"
              disabled={!hasNext}
              onClick={onNextEpisode}
              style={{ opacity: hasNext ? 1 : 0.35 }}
            >
              <SkipForward size={16} />
            </button>

            <button
              type="button"
              className="glassplayer__btn"
              aria-label={`Back ${skipStepSec} seconds`}
              title={`Seek -${skipStepSec}s (J)`}
              onClick={() => onSkipBy(-skipStepSec)}
            >
              <RotateCcw size={15} />
            </button>

            <button
              type="button"
              className="glassplayer__btn"
              aria-label={`Forward ${skipStepSec} seconds`}
              title={`Seek +${skipStepSec}s (L)`}
              onClick={() => onSkipBy(skipStepSec)}
            >
              <RotateCw size={15} />
            </button>

            <div className="glassplayer__vol">
              <button
                type="button"
                className="glassplayer__btn"
                aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                title="Mute / Unmute (M)"
                onClick={onToggleMute}
              >
                {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number.parseFloat(e.target.value))}
                aria-label="Volume"
              />
            </div>

            <span className="glassplayer__time" aria-label="Playback time">
              {formatPlayerTime(currentTime)} / {formatPlayerTime(duration)}
            </span>
          </div>

          <div className="glassplayer__group">
            {supportsSubDub && onToggleAudioMode && (
              <button
                type="button"
                className="glassplayer__dock-pill glassplayer__btn--hide-xs"
                aria-label={`Audio mode: ${audioMode.toUpperCase()}. Switch between SUB and DUB`}
                title={`Switch to ${audioMode === 'sub' ? 'DUB' : 'SUB'}`}
                onClick={() => onToggleAudioMode(audioMode === 'sub' ? 'dub' : 'sub')}
              >
                {audioMode.toUpperCase()}
              </button>
            )}

            {qualityState && qualityState.levels.length > 1 && (
              useGlassNeckMenus ? (
                <GlassDropdownMenu
                  open={openMenu === 'quality'}
                  onOpenChange={(next) => setOpenMenu(next ? 'quality' : null)}
                >
                  <GlassDropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="glassplayer__dock-pill glassplayer__btn--hide-sm"
                      aria-label="Select video quality"
                      title="Video quality"
                    >
                      {qualityState.autoMode
                        ? 'Auto'
                        : qualityState.levels.find((l) => l.index === qualityState.selectedLevel)?.label ?? 'HD'}
                    </button>
                  </GlassDropdownMenuTrigger>
                  <GlassDropdownMenuContent align="end">
                    <GlassDropdownMenuItem onSelect={() => onSelectQuality(-1)}>
                      <span className="flex-1">Auto</span>
                      {qualityState.autoMode && <Check size={14} />}
                    </GlassDropdownMenuItem>
                    {[...qualityState.levels].reverse().map((lvl) => {
                      const active = !qualityState.autoMode && qualityState.selectedLevel === lvl.index;
                      return (
                        <GlassDropdownMenuItem key={lvl.index} onSelect={() => onSelectQuality(lvl.index)}>
                          <span className="flex-1">{lvl.label}</span>
                          {active && <Check size={14} />}
                        </GlassDropdownMenuItem>
                      );
                    })}
                  </GlassDropdownMenuContent>
                </GlassDropdownMenu>
              ) : (
                <button
                  type="button"
                  className="glassplayer__dock-pill glassplayer__btn--hide-sm"
                  aria-label="Select video quality"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === 'quality'}
                  title="Video quality"
                  onClick={() => toggleMenu('quality')}
                >
                  {qualityState.autoMode
                    ? 'Auto'
                    : qualityState.levels.find((l) => l.index === qualityState.selectedLevel)?.label ?? 'HD'}
                </button>
              )
            )}

            {(audioState.tracks.length > 0 || supportsSubDub) && (
              useGlassNeckMenus ? (
                <GlassDropdownMenu
                  open={openMenu === 'audio'}
                  onOpenChange={(next) => setOpenMenu(next ? 'audio' : null)}
                >
                  <GlassDropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="glassplayer__btn glassplayer__btn--hide-xs"
                      aria-label="Audio track"
                      aria-pressed={openMenu === 'audio'}
                      title="Audio track"
                    >
                      <Headphones size={16} />
                    </button>
                  </GlassDropdownMenuTrigger>
                  <GlassDropdownMenuContent align="end">
                    {audioState.tracks.length > 0 ? (
                      audioState.tracks.map((tr) => {
                        const selected = tr.id === audioState.selectedTrack;
                        return (
                          <GlassDropdownMenuItem key={tr.id} onSelect={() => onSelectAudioTrack(tr.id)}>
                            <span className="flex-1">{tr.name}</span>
                            {selected && <Check size={14} />}
                          </GlassDropdownMenuItem>
                        );
                      })
                    ) : (
                      <div className="px-3 py-2 text-xs opacity-75">
                        {supportsSubDub
                          ? `Using ${audioMode.toUpperCase()} stream on ${serverLabel}.`
                          : `Single muxed audio stream on ${serverLabel}.`}
                      </div>
                    )}
                  </GlassDropdownMenuContent>
                </GlassDropdownMenu>
              ) : (
                <button
                  type="button"
                  className="glassplayer__btn glassplayer__btn--hide-xs"
                  aria-label="Audio track"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === 'audio'}
                  aria-pressed={openMenu === 'audio'}
                  title="Audio track"
                  onClick={() => toggleMenu('audio')}
                >
                  <Headphones size={16} />
                </button>
              )
            )}

            {useGlassNeckMenus ? (
              <GlassDropdownMenu
                open={openMenu === 'subtitles'}
                onOpenChange={(next) => {
                  const decision = resolveDropdownMenuChange({
                    nextOpen: next,
                    targetMenu: 'subtitles',
                    currentMenu: openMenu,
                    isOpeningAdvanced: openingAdvancedRef.current,
                  });
                  if (!decision.ignore) setOpenMenu(decision.nextMenu);
                }}
              >
                <GlassDropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="glassplayer__btn"
                    aria-label="Toggle captions"
                    aria-pressed={selectedSubtitleTrack >= 0 || openMenu === 'subtitles'}
                    title="Subtitles (C)"
                  >
                    <Captions size={17} />
                  </button>
                </GlassDropdownMenuTrigger>
                <GlassDropdownMenuContent align="end">
                  <GlassDropdownMenuItem onSelect={() => onSelectSubtitleTrack(-1)}>
                    <span className="flex-1">Off</span>
                    {selectedSubtitleTrack < 0 && <Check size={14} />}
                  </GlassDropdownMenuItem>
                  {subtitleTracks.map((tr) => {
                    const selected = selectedSubtitleTrack === tr.index;
                    return (
                      <GlassDropdownMenuItem key={tr.index} onSelect={() => onSelectSubtitleTrack(tr.index)}>
                        <span className="flex-1">{tr.label}</span>
                        {selected && <Check size={14} />}
                      </GlassDropdownMenuItem>
                    );
                  })}
                  <GlassDropdownMenuSeparator />
                  <GlassDropdownMenuItem onSelect={() => openAllSettingsPanel('subtitles')}>
                    <span className="flex-1">Subtitle appearance &amp; size</span>
                    <ChevronRight size={14} />
                  </GlassDropdownMenuItem>
                </GlassDropdownMenuContent>
              </GlassDropdownMenu>
            ) : (
              <button
                type="button"
                className="glassplayer__btn"
                aria-label="Toggle captions"
                aria-haspopup="menu"
                aria-expanded={openMenu === 'subtitles'}
                aria-pressed={selectedSubtitleTrack >= 0 || openMenu === 'subtitles'}
                title="Subtitles (C)"
                onClick={() => toggleMenu('subtitles')}
              >
                <Captions size={17} />
              </button>
            )}

            <button
              type="button"
              className="glassplayer__btn glassplayer__btn--hide-xs"
              aria-label="Ambient mode"
              aria-pressed={ambientMode}
              title="Ambient mode (A)"
              onClick={onToggleAmbient}
            >
              <Sparkles size={15} />
            </button>

            {useGlassNeckMenus ? (
              <GlassDropdownMenu
                open={openMenu === 'settings'}
                onOpenChange={(next) => {
                  const decision = resolveDropdownMenuChange({
                    nextOpen: next,
                    targetMenu: 'settings',
                    currentMenu: openMenu,
                    isOpeningAdvanced: openingAdvancedRef.current,
                  });
                  if (!decision.ignore) setOpenMenu(decision.nextMenu);
                }}
              >
                <GlassDropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="glassplayer__btn"
                    aria-label="Player quality & speed"
                    aria-pressed={openMenu === 'settings' || openMenu === 'advanced'}
                    title="Settings"
                  >
                    <Settings size={16} />
                  </button>
                </GlassDropdownMenuTrigger>
                <GlassDropdownMenuContent align="end" className="min-w-[230px]">
                  <div className="px-3 py-1 text-[10.5px] font-bold uppercase tracking-wider opacity-60">
                    Speed
                  </div>
                  {([0.5, 1, 1.25, 1.5, 2] as const).map((sp) => (
                    <GlassDropdownMenuItem key={sp} onSelect={() => onSelectSpeed(sp)}>
                      <span className="flex-1">{sp}x</span>
                      {playbackSpeed === sp && <Check size={14} />}
                    </GlassDropdownMenuItem>
                  ))}
                  <GlassDropdownMenuSeparator />
                  <GlassDropdownMenuItem
                    disabled={!autoplaySupported}
                    onSelect={(e) => {
                      e.preventDefault();
                      onToggleAutoplay();
                    }}
                  >
                    <span className="flex-1">Autoplay Next</span>
                    {autoplaySupported && autoplayNext && <Check size={14} />}
                  </GlassDropdownMenuItem>
                  <GlassDropdownMenuItem
                    disabled={!autoSkipSupported}
                    onSelect={(e) => {
                      e.preventDefault();
                      onToggleAutoSkip();
                    }}
                  >
                    <span className="flex-1">Auto-skip Intro</span>
                    {autoSkipSupported && autoSkip && <Check size={14} />}
                  </GlassDropdownMenuItem>
                  <GlassDropdownMenuSeparator />
                  <GlassDropdownMenuItem onSelect={() => openAllSettingsPanel('overview')}>
                    <span className="flex-1">All settings &amp; Ambient</span>
                    <ChevronRight size={14} />
                  </GlassDropdownMenuItem>
                </GlassDropdownMenuContent>
              </GlassDropdownMenu>
            ) : (
              <button
                type="button"
                className="glassplayer__btn"
                aria-label="Player quality & speed"
                aria-haspopup="dialog"
                aria-expanded={openMenu === 'settings' || openMenu === 'advanced'}
                aria-pressed={openMenu === 'settings' || openMenu === 'advanced'}
                title="Settings"
                onClick={() => toggleMenu('settings')}
              >
                <Settings size={16} />
              </button>
            )}

            <button
              type="button"
              className="glassplayer__btn glassplayer__btn--hide-sm"
              aria-label="Picture in picture"
              title="Picture in picture"
              onClick={onTogglePiP}
            >
              <PictureInPicture2 size={16} />
            </button>

            <button
              type="button"
              className="glassplayer__btn"
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              title="Fullscreen (F)"
              onClick={onToggleFullscreen}
            >
              {isFullscreen ? <Minimize2 size={16} /> : <Maximize size={16} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
