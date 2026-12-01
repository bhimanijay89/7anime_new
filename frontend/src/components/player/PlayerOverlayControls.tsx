import React from 'react';
import {
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  Gauge,
  Maximize2,
  Minimize2,
  Monitor,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AudioTrackState, QualityState, SubtitleTrackOption } from '../../services/player/hls';
import type { BufferedRangePct, PlayerChapterMarker } from './playerUtils';
import { formatPlayerTime, PLAYER_SPEEDS } from './playerUtils';
import { PlayerProgressBar } from './PlayerProgressBar';
import { PlayerSettingsPanel, type PlayerSettingsCategory } from './PlayerSettingsPanel';

export type InVideoMenuId = 'quality' | 'speed' | 'audio' | 'subtitles' | 'settings' | null;

interface PlayerOverlayControlsProps {
  visible: boolean;
  animeTitle: string;
  episodeNumber: number;
  episodeTitle: string;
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
  theaterMode: boolean;
  onToggleTheater: () => void;
  ambientMode: boolean;
  onToggleAmbient: () => void;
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
  episodeNumber,
  episodeTitle,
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
  theaterMode,
  onToggleTheater,
  ambientMode,
  onToggleAmbient,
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
  const toggleMenu = (menu: Exclude<InVideoMenuId, null>, cat?: PlayerSettingsCategory) => {
    if (menu === 'settings' && cat) {
      if (openMenu === 'settings' && settingsCategory === cat) {
        setOpenMenu(null);
      } else {
        setSettingsCategory(cat);
        setOpenMenu('settings');
      }
      return;
    }
    setOpenMenu(openMenu === menu ? null : menu);
  };

  const activeQualityLabel = qualityState
    ? qualityState.autoMode
      ? qualityState.activeLevel >= 0
        ? qualityState.levels.find((l) => l.index === qualityState.activeLevel)?.label ?? 'Auto'
        : 'Auto'
      : qualityState.levels.find((l) => l.index === qualityState.selectedLevel)?.label ?? 'Auto'
    : 'Auto';

  const activeAudioLabel =
    audioState.tracks.length > 0
      ? audioState.tracks.find((t) => t.id === audioState.selectedTrack)?.lang?.toUpperCase() || 'Audio'
      : supportsSubDub
        ? audioMode.toUpperCase()
        : 'Audio';

  const activeSubLabel =
    selectedSubtitleTrack >= 0
      ? subtitleTracks.find((s) => s.index === selectedSubtitleTrack)?.lang?.toUpperCase() || 'CC'
      : 'Off';

  return (
    <div
      className={`gp-overlay${visible ? ' is-visible' : ''}`}
      aria-hidden={!visible && openMenu === null}
    >
      {/* Top Overlay: Episode Identity Scrim */}
      <div className="gp-overlay__top">
        <div className="gp-overlay__top-meta">
          <span className="gp-overlay__eyebrow">
            {animeTitle} · Episode {episodeNumber}
          </span>
          <span className="gp-overlay__title">{episodeTitle}</span>
        </div>
      </div>

      {/* Center Overlay: Seek Back / Play-Pause / Seek Forward */}
      {!isBusyOverlay && openMenu === null && (
        <div
          className="gp-overlay__center"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="gp-center-btn gp-center-btn--seek"
            onClick={() => onSkipBy(-skipStepSec)}
            aria-label={`Seek backward ${skipStepSec} seconds`}
            title={`Seek -${skipStepSec}s (J)`}
          >
            <RotateCcw size={20} />
            <span className="gp-center-btn__sub">{skipStepSec}</span>
          </button>

          <button
            type="button"
            className="gp-center-btn gp-center-btn--main"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            title={isPlaying ? 'Pause (Space / K)' : 'Play (Space / K)'}
          >
            {isPlaying ? <Pause size={28} fill="currentColor" /> : <Play size={28} fill="currentColor" />}
          </button>

          <button
            type="button"
            className="gp-center-btn gp-center-btn--seek"
            onClick={() => onSkipBy(skipStepSec)}
            aria-label={`Seek forward ${skipStepSec} seconds`}
            title={`Seek +${skipStepSec}s (L)`}
          >
            <RotateCw size={20} />
            <span className="gp-center-btn__sub">{skipStepSec}</span>
          </button>
        </div>
      )}

      {/* Floating Menus & Unified Settings Strictly Inside Video Container */}
      {openMenu && openMenu !== 'settings' && (
        <div
          className="gp-invideo-menu"
          role="menu"
          aria-label={`${openMenu} options`}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {openMenu === 'quality' && (
            <>
              <div className="gp-invideo-menu__head">
                <span>Stream Quality</span>
              </div>
              {qualityState && qualityState.levels.length > 1 ? (
                <>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={qualityState.autoMode}
                    className={`gp-popover-item${qualityState.autoMode ? ' is-selected' : ''}`}
                    onClick={() => {
                      onSelectQuality(-1);
                      setOpenMenu(null);
                    }}
                  >
                    <span>Auto (ABR)</span>
                    {qualityState.autoMode && <Check size={14} />}
                  </button>
                  {[...qualityState.levels].reverse().map((lvl) => {
                    const selected = !qualityState.autoMode && qualityState.selectedLevel === lvl.index;
                    return (
                      <button
                        key={lvl.index}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className={`gp-popover-item${selected ? ' is-selected' : ''}`}
                        onClick={() => {
                          onSelectQuality(lvl.index);
                          setOpenMenu(null);
                        }}
                      >
                        <span>
                          {lvl.label}
                          {lvl.bitrate > 0 ? ` · ${Math.round(lvl.bitrate / 1000)}k` : ''}
                        </span>
                        {selected && <Check size={14} />}
                      </button>
                    );
                  })}
                </>
              ) : (
                <p className="gp-popover-menu__empty">
                  Adaptive quality managed automatically by {serverLabel}.
                </p>
              )}
            </>
          )}

          {openMenu === 'speed' && (
            <>
              <div className="gp-invideo-menu__head">
                <span>Playback Speed</span>
              </div>
              {PLAYER_SPEEDS.map((spd) => {
                const selected = Math.abs(playbackSpeed - spd) < 0.01;
                return (
                  <button
                    key={spd}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className={`gp-popover-item${selected ? ' is-selected' : ''}`}
                    onClick={() => {
                      onSelectSpeed(spd);
                      setOpenMenu(null);
                    }}
                  >
                    <span>{spd === 1 ? '1x (Normal)' : `${spd}x`}</span>
                    {selected && <Check size={14} />}
                  </button>
                );
              })}
            </>
          )}

          {openMenu === 'audio' && (
            <>
              <div className="gp-invideo-menu__head">
                <span>Audio Track</span>
              </div>
              {audioState.tracks.length > 0 ? (
                audioState.tracks.map((tr) => {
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
                })
              ) : (
                <p className="gp-popover-menu__empty">
                  {supportsSubDub
                    ? `Single muxed ${audioMode.toUpperCase()} track active. Use SUB / DUB below the player to switch versions.`
                    : `Single embedded audio track provided by ${serverLabel}.`}
                </p>
              )}
            </>
          )}

          {openMenu === 'subtitles' && (
            <>
              <div className="gp-invideo-menu__head">
                <span>Subtitles</span>
              </div>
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
                const selected = tr.index === selectedSubtitleTrack;
                return (
                  <button
                    key={`${tr.index}-${tr.label}`}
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
              <button
                type="button"
                className="gp-popover-menu__footer-btn"
                onClick={() => toggleMenu('settings', 'subtitles')}
              >
                Subtitle appearance…
              </button>
            </>
          )}
        </div>
      )}

      {openMenu === 'settings' && (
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
        />
      )}

      {/* Bottom Overlay: Timeline + Integrated Player Controls */}
      <div
        className="gp-overlay__bottom"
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

        <div className="gp-bar">
          <div className="gp-bar__group">
            <button
              type="button"
              className="gp-icon-btn gp-icon-btn--play"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title={isPlaying ? 'Pause (Space / K)' : 'Play (Space / K)'}
            >
              {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            </button>

            <button
              type="button"
              className="gp-icon-btn"
              disabled={!hasPrev}
              onClick={onPrevEpisode}
              aria-label="Previous episode"
              title="Previous episode (P)"
            >
              <ChevronLeft size={16} />
            </button>

            <button
              type="button"
              className="gp-icon-btn"
              disabled={!hasNext}
              onClick={onNextEpisode}
              aria-label="Next episode"
              title="Next episode (N)"
            >
              <ChevronRight size={16} />
            </button>

            <div className="gp-volume">
              <button
                type="button"
                className="gp-icon-btn"
                onClick={onToggleMute}
                aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                title="Mute / Unmute (M)"
              >
                {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input
                type="range"
                className="gp-volume__slider"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number.parseFloat(e.target.value))}
                aria-label="Volume"
              />
            </div>

            <div className="gp-time" aria-label="Playback time">
              <span className="gp-time__current">{formatPlayerTime(currentTime)}</span>
              <span className="gp-time__sep">/</span>
              <span className="gp-time__total">{formatPlayerTime(duration)}</span>
            </div>
          </div>

          <div className="gp-bar__group gp-bar__group--right">
            <button
              type="button"
              className={`gp-pill gp-hide-sm${openMenu === 'speed' ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'speed'}
              onClick={() => toggleMenu('speed')}
              title="Playback speed ([ / ])"
            >
              <Gauge size={13} />
              <span>{playbackSpeed === 1 ? '1x' : `${playbackSpeed}x`}</span>
            </button>

            <button
              type="button"
              className={`gp-pill gp-hide-sm${openMenu === 'quality' ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'quality'}
              onClick={() => toggleMenu('quality')}
              title="Stream quality"
            >
              <Film size={13} />
              <span>{activeQualityLabel}</span>
            </button>

            <button
              type="button"
              className={`gp-pill gp-hide-md${openMenu === 'audio' ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'audio'}
              onClick={() => toggleMenu('audio')}
              title="Audio track"
            >
              <Volume2 size={13} />
              <span>{activeAudioLabel}</span>
            </button>

            <button
              type="button"
              className={`gp-pill${selectedSubtitleTrack >= 0 ? ' is-active-soft' : ''}${openMenu === 'subtitles' ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'subtitles'}
              onClick={() => toggleMenu('subtitles')}
              title="Subtitles (C)"
            >
              <Captions size={13} />
              <span className="gp-hide-xs">{activeSubLabel}</span>
            </button>

            <button
              type="button"
              className="gp-pill gp-hide-md"
              disabled={!autoplaySupported}
              aria-pressed={autoplaySupported ? autoplayNext : false}
              onClick={onToggleAutoplay}
              title={autoplaySupported ? 'Autoplay next episode' : 'Autoplay unavailable on this server'}
            >
              <span>Autoplay</span>
            </button>

            <button
              type="button"
              className="gp-pill gp-hide-lg"
              disabled={!autoSkipSupported}
              aria-pressed={autoSkipSupported ? autoSkip : false}
              onClick={onToggleAutoSkip}
              title={autoSkipSupported ? 'Auto-skip OP / ED' : `Auto-skip unavailable on ${serverLabel}`}
            >
              <span>Skip</span>
            </button>

            <button
              type="button"
              className="gp-icon-btn gp-hide-sm"
              aria-pressed={theaterMode}
              onClick={onToggleTheater}
              aria-label="Theater mode"
              title="Theater mode (T)"
            >
              <Monitor size={15} />
            </button>

            <button
              type="button"
              className="gp-icon-btn gp-hide-sm"
              aria-pressed={ambientMode}
              onClick={onToggleAmbient}
              aria-label="Ambient mode"
              title="Ambient glow (A)"
            >
              <Sparkles size={15} />
            </button>

            <button
              type="button"
              className={`gp-icon-btn${openMenu === 'settings' ? ' is-open' : ''}`}
              aria-haspopup="dialog"
              aria-expanded={openMenu === 'settings'}
              onClick={() => toggleMenu('settings', 'overview')}
              aria-label="All player settings"
              title="Settings"
            >
              <Settings size={15} />
            </button>

            <button
              type="button"
              className="gp-icon-btn gp-icon-btn--accent"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              title="Fullscreen (F)"
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
