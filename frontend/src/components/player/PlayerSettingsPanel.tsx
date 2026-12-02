import React, { useEffect, useState } from 'react';
import {
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  Gauge,
  Keyboard,
  Lightbulb,
  Monitor,
  Sliders,
  Sparkles,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { AudioTrackState, QualityState, SubtitleTrackOption } from '../../services/player/hls';
import { AmbientSettingsControls } from '../AmbientSettingsControls';
import { SubtitleSettingsControls } from '../SubtitleSettingsControls';
import { PLAYER_SHORTCUTS, PLAYER_SPEEDS } from './playerUtils';

export type PlayerSettingsCategory =
  | 'overview'
  | 'playback'
  | 'quality'
  | 'audio'
  | 'subtitles'
  | 'display'
  | 'shortcuts';

interface PlayerSettingsPanelProps {
  initialCategory?: PlayerSettingsCategory;
  onClose: () => void;
  qualityState: QualityState | null;
  onSelectQuality: (index: number) => void;
  audioState: AudioTrackState;
  onSelectAudioTrack: (trackId: number) => void;
  audioMode: 'sub' | 'dub';
  supportsSubDub: boolean;
  subtitleTracks: SubtitleTrackOption[];
  selectedSubtitleTrack: number;
  onSelectSubtitleTrack: (index: number) => void;
  playbackSpeed: number;
  onSelectSpeed: (speed: number) => void;
  autoSkipAvailable: boolean;
  serverLabel: string;
  variant?: 'popover' | 'sheet';
}

const CATEGORY_ITEMS: Array<{
  id: Exclude<PlayerSettingsCategory, 'overview'>;
  label: string;
  icon: React.FC<{ size?: number }>;
}> = [
  { id: 'playback', label: 'Playback', icon: Zap },
  { id: 'quality', label: 'Quality', icon: Film },
  { id: 'audio', label: 'Audio', icon: Volume2 },
  { id: 'subtitles', label: 'Subtitles', icon: Captions },
  { id: 'display', label: 'Ambient', icon: Sparkles },
  { id: 'shortcuts', label: 'Keys', icon: Keyboard },
];

export const PlayerSettingsPanel: React.FC<PlayerSettingsPanelProps> = ({
  initialCategory = 'overview',
  onClose,
  qualityState,
  onSelectQuality,
  audioState,
  onSelectAudioTrack,
  audioMode,
  supportsSubDub,
  subtitleTracks,
  selectedSubtitleTrack,
  onSelectSubtitleTrack,
  playbackSpeed,
  onSelectSpeed,
  autoSkipAvailable,
  serverLabel,
  variant = 'popover',
}) => {
  const { playerPrefs, setPlayerPrefs } = useApp();
  const [category, setCategory] = useState<PlayerSettingsCategory>(initialCategory);
  const isSheet = variant === 'sheet';

  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const activeQualitySummary = qualityState
    ? qualityState.autoMode
      ? qualityState.activeLevel >= 0
        ? `Auto · ${qualityState.levels.find((l) => l.index === qualityState.activeLevel)?.label ?? 'ABR'}`
        : 'Auto'
      : qualityState.levels.find((l) => l.index === qualityState.selectedLevel)?.label ?? 'Auto'
    : 'Source';

  const activeAudioSummary =
    audioState.tracks.length > 0
      ? audioState.tracks.find((tr) => tr.id === audioState.selectedTrack)?.name ?? 'Default'
      : supportsSubDub
        ? audioMode.toUpperCase()
        : 'Default';

  const activeSubSummary =
    selectedSubtitleTrack < 0
      ? 'Off'
      : subtitleTracks.find((t) => t.index === selectedSubtitleTrack)?.label ?? 'On';

  const activeTitle =
    category === 'overview'
      ? 'Player Settings'
      : CATEGORY_ITEMS.find((c) => c.id === category)?.label ?? 'Player Settings';

  return (
    <div
      className={`gp-invideo-settings${isSheet ? ' is-mobile-sheet' : ''}`}
      role="dialog"
      aria-modal={isSheet}
      aria-label={activeTitle}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {isSheet && <div className="gp-settings__grabber" aria-hidden="true" />}
      <div className="gp-settings__header">
        <div className="gp-settings__header-left">
          {category !== 'overview' ? (
            <button
              type="button"
              className="gp-settings__back"
              onClick={() => setCategory('overview')}
              aria-label="Back to settings categories"
            >
              <ChevronLeft size={15} />
              <span>All</span>
            </button>
          ) : (
            <Sliders size={14} className="gp-settings__icon" aria-hidden="true" />
          )}
          <h3 className="gp-settings__title">{activeTitle}</h3>
        </div>
        <button
          type="button"
          className="gp-settings__close"
          onClick={onClose}
          aria-label="Close player settings"
        >
          <X size={14} />
        </button>
      </div>

      <div className="gp-settings__tabs" role="tablist" aria-label="Settings categories">
        {CATEGORY_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = category === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`gp-settings__tab${active ? ' is-active' : ''}`}
              onClick={() => setCategory(item.id)}
              title={item.label}
            >
              <Icon size={12} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="gp-settings__body">
        {category === 'overview' && (
          <div className="gp-settings__list">
            <button type="button" className="gp-settings__nav-row" onClick={() => setCategory('playback')}>
              <span className="gp-settings__nav-label">
                <Gauge size={14} />
                <span>Playback &amp; Speed</span>
              </span>
              <span className="gp-settings__nav-val">
                <span>{playbackSpeed === 1 ? '1x Normal' : `${playbackSpeed}x`}</span>
                <ChevronRight size={14} />
              </span>
            </button>
            <button type="button" className="gp-settings__nav-row" onClick={() => setCategory('quality')}>
              <span className="gp-settings__nav-label">
                <Film size={14} />
                <span>Quality</span>
              </span>
              <span className="gp-settings__nav-val">
                <span>{activeQualitySummary}</span>
                <ChevronRight size={14} />
              </span>
            </button>
            <button type="button" className="gp-settings__nav-row" onClick={() => setCategory('audio')}>
              <span className="gp-settings__nav-label">
                <Volume2 size={14} />
                <span>Audio Track</span>
              </span>
              <span className="gp-settings__nav-val">
                <span>{activeAudioSummary}</span>
                <ChevronRight size={14} />
              </span>
            </button>
            <button type="button" className="gp-settings__nav-row" onClick={() => setCategory('subtitles')}>
              <span className="gp-settings__nav-label">
                <Captions size={14} />
                <span>Subtitles &amp; Style</span>
              </span>
              <span className="gp-settings__nav-val">
                <span>{activeSubSummary}</span>
                <ChevronRight size={14} />
              </span>
            </button>
            <button type="button" className="gp-settings__nav-row" onClick={() => setCategory('display')}>
              <span className="gp-settings__nav-label">
                <Sparkles size={14} />
                <span>Display &amp; Ambient</span>
              </span>
              <span className="gp-settings__nav-val">
                <span>{playerPrefs.ambientMode ? 'On' : 'Off'}</span>
                <ChevronRight size={14} />
              </span>
            </button>
            <button type="button" className="gp-settings__nav-row" onClick={() => setCategory('shortcuts')}>
              <span className="gp-settings__nav-label">
                <Keyboard size={14} />
                <span>Keyboard Shortcuts</span>
              </span>
              <span className="gp-settings__nav-val">
                <span>{PLAYER_SHORTCUTS.length} keys</span>
                <ChevronRight size={14} />
              </span>
            </button>
          </div>
        )}

        {category === 'playback' && (
          <div className="gp-settings__stack">
            <div className="gp-settings__section-label">Playback Speed</div>
            <div className="gp-speed-grid" role="radiogroup" aria-label="Playback speed">
              {PLAYER_SPEEDS.map((spd) => {
                const active = Math.abs(playbackSpeed - spd) < 0.01;
                return (
                  <button
                    key={spd}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`gp-chip${active ? ' is-selected' : ''}`}
                    onClick={() => onSelectSpeed(spd)}
                  >
                    {spd === 1 ? '1x Normal' : `${spd}x`}
                  </button>
                );
              })}
            </div>

            <div className="gp-settings__card">
              <label className="gp-toggle-row">
                <div>
                  <span className="gp-toggle-row__title">Autoplay Next Episode</span>
                  <span className="gp-toggle-row__hint">Advance automatically when finished</span>
                </div>
                <input
                  type="checkbox"
                  checked={playerPrefs.autoplayNext}
                  onChange={(e) => setPlayerPrefs((p) => ({ ...p, autoplayNext: e.target.checked }))}
                />
              </label>

              <label className={`gp-toggle-row${!autoSkipAvailable ? ' is-disabled' : ''}`}>
                <div>
                  <span className="gp-toggle-row__title">Auto-Skip Intro / Outro</span>
                  <span className="gp-toggle-row__hint">
                    {autoSkipAvailable ? 'Skip OP/ED markers automatically' : `Unavailable on ${serverLabel}`}
                  </span>
                </div>
                <input
                  type="checkbox"
                  disabled={!autoSkipAvailable}
                  checked={autoSkipAvailable ? playerPrefs.autoSkip : false}
                  onChange={(e) =>
                    autoSkipAvailable && setPlayerPrefs((p) => ({ ...p, autoSkip: e.target.checked }))
                  }
                />
              </label>

              <label className="gp-toggle-row">
                <div>
                  <span className="gp-toggle-row__title">Skip Filler Episodes</span>
                  <span className="gp-toggle-row__hint">Skip filler when clicking Next</span>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(playerPrefs.skipFiller)}
                  onChange={(e) => setPlayerPrefs((p) => ({ ...p, skipFiller: e.target.checked }))}
                />
              </label>
            </div>
          </div>
        )}

        {category === 'quality' && (
          <div className="gp-settings__stack">
            <div className="gp-settings__section-label">
              {qualityState && qualityState.levels.length > 0 ? 'Stream Quality' : 'Source Quality'}
            </div>

            {qualityState && qualityState.levels.length > 1 ? (
              <div className="gp-option-list" role="radiogroup" aria-label="Video quality">
                <button
                  type="button"
                  role="radio"
                  aria-checked={qualityState.autoMode}
                  className={`gp-option${qualityState.autoMode ? ' is-selected' : ''}`}
                  onClick={() => onSelectQuality(-1)}
                >
                  <div className="gp-option__info">
                    <span className="gp-option__title">Auto (Adaptive)</span>
                    <span className="gp-option__meta">
                      Bandwidth ABR
                      {qualityState.activeLevel >= 0
                        ? ` · ${qualityState.levels.find((l) => l.index === qualityState.activeLevel)?.label ?? ''}`
                        : ''}
                    </span>
                  </div>
                  {qualityState.autoMode && <Check size={14} className="gp-option__check" />}
                </button>

                {[...qualityState.levels].reverse().map((lvl) => {
                  const selected = !qualityState.autoMode && qualityState.selectedLevel === lvl.index;
                  return (
                    <button
                      key={lvl.index}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`gp-option${selected ? ' is-selected' : ''}`}
                      onClick={() => onSelectQuality(lvl.index)}
                    >
                      <div className="gp-option__info">
                        <span className="gp-option__title">{lvl.label}</span>
                        {lvl.bitrate > 0 && (
                          <span className="gp-option__meta">
                            {Math.round(lvl.bitrate / 1000).toLocaleString()} kbps
                          </span>
                        )}
                      </div>
                      {selected && <Check size={14} className="gp-option__check" />}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="gp-empty-note">
                <Film size={20} />
                <p>
                  Manual quality selection is unavailable on this stream. Playback uses the source stream
                  from {serverLabel}.
                </p>
              </div>
            )}
          </div>
        )}

        {category === 'audio' && (
          <div className="gp-settings__stack">
            <div className="gp-settings__section-label">Audio Tracks</div>
            {audioState.tracks.length > 0 ? (
              <div className="gp-option-list" role="radiogroup" aria-label="Audio track">
                {audioState.tracks.map((tr) => {
                  const selected = tr.id === audioState.selectedTrack;
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`gp-option${selected ? ' is-selected' : ''}`}
                      onClick={() => onSelectAudioTrack(tr.id)}
                    >
                      <div className="gp-option__info">
                        <span className="gp-option__title">{tr.name}</span>
                        {tr.lang && tr.lang !== 'und' && (
                          <span className="gp-option__meta">{tr.lang.toUpperCase()}</span>
                        )}
                      </div>
                      {selected && <Check size={14} className="gp-option__check" />}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="gp-empty-note">
                <Volume2 size={20} />
                <p>
                  {supportsSubDub
                    ? `Single muxed ${audioMode.toUpperCase()} stream active. Use the SUB / DUB switcher below the player to switch versions.`
                    : `Single embedded audio track provided by ${serverLabel}.`}
                </p>
              </div>
            )}
          </div>
        )}

        {category === 'subtitles' && (
          <div className="gp-settings__stack">
            <div className="gp-settings__section-label">Subtitle Track</div>
            <div className="gp-option-list" role="radiogroup" aria-label="Subtitle track">
              <button
                type="button"
                role="radio"
                aria-checked={selectedSubtitleTrack < 0}
                className={`gp-option${selectedSubtitleTrack < 0 ? ' is-selected' : ''}`}
                onClick={() => onSelectSubtitleTrack(-1)}
              >
                <div className="gp-option__info">
                  <span className="gp-option__title">Off</span>
                  <span className="gp-option__meta">Hide captions</span>
                </div>
                {selectedSubtitleTrack < 0 && <Check size={14} className="gp-option__check" />}
              </button>

              {subtitleTracks.map((tr) => {
                const selected = tr.index === selectedSubtitleTrack;
                return (
                  <button
                    key={`${tr.index}-${tr.label}`}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`gp-option${selected ? ' is-selected' : ''}`}
                    onClick={() => onSelectSubtitleTrack(tr.index)}
                  >
                    <div className="gp-option__info">
                      <span className="gp-option__title">{tr.label}</span>
                      {tr.lang && tr.lang !== 'und' && (
                        <span className="gp-option__meta">{tr.lang.toUpperCase()}</span>
                      )}
                    </div>
                    {selected && <Check size={14} className="gp-option__check" />}
                  </button>
                );
              })}
            </div>

            {subtitleTracks.length === 0 && (
              <p className="gp-settings__hint">No separate subtitle tracks were detected on this stream.</p>
            )}

            <div className="gp-settings__divider" />
            <SubtitleSettingsControls variant={isSheet ? 'sheet' : 'popover'} hideHeader />
          </div>
        )}

        {category === 'display' && (
          <div className="gp-settings__stack">
            <div className="gp-settings__card">
              <label className="gp-toggle-row">
                <span className="gp-toggle-row__icon-label">
                  <Monitor size={14} />
                  <div>
                    <span className="gp-toggle-row__title">Theater Mode</span>
                    <span className="gp-toggle-row__hint">Expand player width</span>
                  </div>
                </span>
                <input
                  type="checkbox"
                  checked={playerPrefs.theaterMode}
                  onChange={(e) => setPlayerPrefs((p) => ({ ...p, theaterMode: e.target.checked }))}
                />
              </label>

              <label className="gp-toggle-row">
                <span className="gp-toggle-row__icon-label">
                  <Lightbulb size={14} />
                  <div>
                    <span className="gp-toggle-row__title">Lights Off</span>
                    <span className="gp-toggle-row__hint">Dim surrounding page</span>
                  </div>
                </span>
                <input
                  type="checkbox"
                  checked={playerPrefs.lightsOff}
                  onChange={(e) => setPlayerPrefs((p) => ({ ...p, lightsOff: e.target.checked }))}
                />
              </label>

              <label className="gp-toggle-row">
                <span className="gp-toggle-row__icon-label">
                  <Sparkles size={14} />
                  <div>
                    <span className="gp-toggle-row__title">Ambient Mode</span>
                    <span className="gp-toggle-row__hint">WebGL edge lighting</span>
                  </div>
                </span>
                <input
                  type="checkbox"
                  checked={playerPrefs.ambientMode}
                  onChange={(e) => setPlayerPrefs((p) => ({ ...p, ambientMode: e.target.checked }))}
                />
              </label>
            </div>

            <AmbientSettingsControls variant={isSheet ? 'sheet' : 'popover'} hideHeader />
          </div>
        )}

        {category === 'shortcuts' && (
          <div className="gp-settings__stack">
            <div className="gp-settings__section-label">Keyboard Controls</div>
            <div className="gp-shortcuts-grid">
              {PLAYER_SHORTCUTS.map((sc) => (
                <div key={sc.keys} className="gp-shortcut-row">
                  <span className="gp-shortcut-row__action">{sc.action}</span>
                  <kbd className="gp-shortcut-row__key">{sc.keys}</kbd>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
