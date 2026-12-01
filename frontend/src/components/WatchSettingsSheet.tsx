import React, { useEffect, useState } from 'react';
import {
  Check,
  Film,
  Lightbulb,
  Monitor,
  Sliders,
  Sparkles,
  Type,
  X,
  Zap,
} from 'lucide-react';
import { useApp } from '@/src/context/AppContext';
import { AmbientSettingsControls } from './AmbientSettingsControls';
import { SubtitleSettingsControls } from './SubtitleSettingsControls';
import type { QualityState } from '@/src/services/player/hls';

export type SettingsTabId = 'quality' | 'ambient' | 'subtitles' | 'playback';

interface WatchSettingsSheetProps {
  variant: 'popover' | 'sheet';
  initialTab?: SettingsTabId;
  onClose: () => void;
  qualityState?: QualityState | null;
  onSelectQuality?: (index: number) => void;
  autoSkipAvailable?: boolean;
  serverLabel?: string;
}

export const WatchSettingsSheet: React.FC<WatchSettingsSheetProps> = ({
  variant,
  initialTab = 'quality',
  onClose,
  qualityState,
  onSelectQuality,
  autoSkipAvailable = false,
  serverLabel = 'MegaPlay',
}) => {
  const { playerPrefs, setPlayerPrefs } = useApp();
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  return (
    <div
      className={variant === 'sheet' ? 'watch-settings-sheet' : 'watch-settings-popover'}
      role="dialog"
      aria-modal="true"
      aria-label="Player settings"
    >
      {/* Sheet Drag Handle on Mobile */}
      {variant === 'sheet' && <div className="ambient-tune-sheet__handle" aria-hidden="true" />}

      {/* Header */}
      <div className="watch-settings-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sliders size={16} className="watch-settings-head__icon" />
          <h3 className="watch-settings-head__title">Player Settings</h3>
        </div>
        <button
          type="button"
          className="watch-settings-head__close"
          onClick={onClose}
          aria-label="Close settings"
        >
          {variant === 'sheet' ? <span>Done</span> : <X size={15} />}
        </button>
      </div>

      {/* Navigation Segmented Tab Bar */}
      <div className="watch-settings-nav" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'quality'}
          className={`watch-settings-tab ${activeTab === 'quality' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('quality')}
        >
          <Film size={13} />
          <span>Quality</span>
          {qualityState && (
            <span className="watch-settings-tab__badge">
              {qualityState.autoMode
                ? 'Auto'
                : qualityState.levels.find((l) => l.index === qualityState.selectedLevel)?.label ?? 'Auto'}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ambient'}
          className={`watch-settings-tab ${activeTab === 'ambient' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('ambient')}
        >
          <Sparkles size={13} />
          <span>Ambient</span>
          {playerPrefs.ambientMode && <span className="watch-settings-tab__dot" />}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'subtitles'}
          className={`watch-settings-tab ${activeTab === 'subtitles' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('subtitles')}
        >
          <Type size={13} />
          <span>Subtitles</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'playback'}
          className={`watch-settings-tab ${activeTab === 'playback' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('playback')}
        >
          <Zap size={13} />
          <span>Playback</span>
        </button>
      </div>

      {/* Content Area */}
      <div className="watch-settings-body">
        {/* QUALITY TAB */}
        {activeTab === 'quality' && (
          <div className="watch-settings-section">
            <div className="watch-settings-group-header">
              <span className="watch-settings-group-title">Playback Quality</span>
              <span className="watch-settings-group-hint">
                {qualityState && qualityState.levels.length > 0
                  ? 'Adaptive streaming powered by HLS.js'
                  : 'Source video stream'}
              </span>
            </div>

            {qualityState && qualityState.levels.length > 1 ? (
              <div className="watch-settings-quality-list">
                <button
                  type="button"
                  className={`watch-settings-quality-item ${qualityState.autoMode ? 'is-selected' : ''}`}
                  onClick={() => onSelectQuality?.(-1)}
                >
                  <div className="watch-settings-quality-info">
                    <span className="watch-settings-quality-label">Auto (Adaptive)</span>
                    <span className="watch-settings-quality-meta">
                      Dynamic resolution based on your bandwidth
                      {qualityState.activeLevel >= 0 && (
                        <> · currently {qualityState.levels.find((l) => l.index === qualityState.activeLevel)?.label}</>
                      )}
                    </span>
                  </div>
                  {qualityState.autoMode && <Check size={16} className="watch-settings-check" />}
                </button>

                {[...qualityState.levels].reverse().map((lvl) => {
                  const isSelected = !qualityState.autoMode && qualityState.selectedLevel === lvl.index;
                  return (
                    <button
                      key={lvl.index}
                      type="button"
                      className={`watch-settings-quality-item ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => onSelectQuality?.(lvl.index)}
                    >
                      <div className="watch-settings-quality-info">
                        <span className="watch-settings-quality-label">{lvl.label}</span>
                        {lvl.bitrate > 0 && (
                          <span className="watch-settings-quality-meta">
                            {Math.round(lvl.bitrate / 1000).toLocaleString()} kbps
                          </span>
                        )}
                      </div>
                      {isSelected && <Check size={16} className="watch-settings-check" />}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="watch-settings-empty">
                <Film size={28} style={{ opacity: 0.4, margin: '0 auto 8px' }} />
                <p style={{ margin: 0, fontWeight: 600 }}>Highest Available Quality</p>
                <p style={{ margin: '4px 0 0', fontSize: 12, opacity: 0.65 }}>
                  {serverLabel} streams automatically at the highest quality available for your device.
                </p>
              </div>
            )}
          </div>
        )}

        {/* AMBIENT TAB */}
        {activeTab === 'ambient' && (
          <div className="watch-settings-section">
            <div style={{ marginBottom: 12 }}>
              <label className="watch-settings-toggle-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                  <Sparkles size={16} style={{ color: playerPrefs.ambientMode ? '#a78bfa' : 'inherit' }} />
                  <div>
                    <span style={{ fontWeight: 600, fontSize: 13.5, display: 'block' }}>Ambient Mode</span>
                    <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.56)' }}>
                      Synchronized real-time cinematic glow behind player
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={playerPrefs.ambientMode}
                  onChange={(e) => setPlayerPrefs((p) => ({ ...p, ambientMode: e.target.checked }))}
                />
              </label>
            </div>

            <AmbientSettingsControls
              variant={variant === 'sheet' ? 'sheet' : 'popover'}
              hideHeader
            />
          </div>
        )}

        {/* SUBTITLES TAB */}
        {activeTab === 'subtitles' && (
          <div className="watch-settings-section">
            <SubtitleSettingsControls
              variant={variant === 'sheet' ? 'sheet' : 'popover'}
              hideHeader
            />
          </div>
        )}

        {/* PLAYBACK TAB */}
        {activeTab === 'playback' && (
          <div className="watch-settings-section">
            <div className="watch-settings-group-header">
              <span className="watch-settings-group-title">Playback Automation</span>
              <span className="watch-settings-group-hint">Customize viewing behavior</span>
            </div>

            <div className="watch-settings-toggles-card">
              <label className="watch-settings-toggle-row">
                <div>
                  <span style={{ fontWeight: 600, fontSize: 13.5, display: 'block' }}>Autoplay Next Episode</span>
                  <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.56)' }}>
                    Advance to next episode automatically upon completion
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={playerPrefs.autoplayNext}
                  onChange={(e) => setPlayerPrefs((p) => ({ ...p, autoplayNext: e.target.checked }))}
                />
              </label>

              <label
                className="watch-settings-toggle-row"
                style={{
                  opacity: autoSkipAvailable ? 1 : 0.45,
                  cursor: autoSkipAvailable ? 'pointer' : 'not-allowed',
                }}
              >
                <div>
                  <span style={{ fontWeight: 600, fontSize: 13.5, display: 'block' }}>Auto-Skip Intro / Outro</span>
                  <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.56)' }}>
                    {autoSkipAvailable
                      ? 'Seamlessly skip OP and ED sequences'
                      : `Not supported by current server (${serverLabel})`}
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

              <label className="watch-settings-toggle-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Monitor size={15} style={{ opacity: 0.7 }} />
                  <div>
                    <span style={{ fontWeight: 600, fontSize: 13.5, display: 'block' }}>Theater Mode</span>
                    <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.56)' }}>
                      Wide-aspect cinematic stage expansion
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={playerPrefs.theaterMode}
                  onChange={(e) => setPlayerPrefs((p) => ({ ...p, theaterMode: e.target.checked }))}
                />
              </label>

              <label className="watch-settings-toggle-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Lightbulb size={15} style={{ opacity: 0.7 }} />
                  <div>
                    <span style={{ fontWeight: 600, fontSize: 13.5, display: 'block' }}>Lights Off</span>
                    <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.56)' }}>
                      Dim the surrounding page elements while watching
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={playerPrefs.lightsOff}
                  onChange={(e) => setPlayerPrefs((p) => ({ ...p, lightsOff: e.target.checked }))}
                />
              </label>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
