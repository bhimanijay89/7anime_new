import React from 'react';
import { RotateCcw, X, Type } from 'lucide-react';
import { useApp } from '@/src/context/AppContext';
import { DEFAULT_CAPTION_PREFS } from '@/src/context/AppContext';
import type { CaptionSettings } from '@/src/types/settings';

export interface ExtendedCaptionSettings extends CaptionSettings {
  fontSizePercent?: number;
  bgOpacityPercent?: number;
  textOutline?: 'none' | 'drop' | 'outline' | 'raised' | 'glow';
  verticalOffsetPercent?: number;
  lineHeightRatio?: number;
  textAlign?: 'center' | 'left' | 'right';
}

interface SubtitleSettingsControlsProps {
  variant?: 'card' | 'popover' | 'sheet';
  onClose?: () => void;
  hideHeader?: boolean;
}

const FONT_FAMILIES: { id: CaptionSettings['fontFamily']; label: string }[] = [
  { id: 'default', label: 'Default Sans' },
  { id: 'sans', label: 'Modern Sans' },
  { id: 'serif', label: 'Serif' },
  { id: 'mono', label: 'Monospace' },
];

const FONT_SIZES: { id: CaptionSettings['fontSize']; label: string; pct: number }[] = [
  { id: 'small', label: 'Small', pct: 75 },
  { id: 'normal', label: 'Normal', pct: 100 },
  { id: 'large', label: 'Large', pct: 125 },
  { id: 'xlarge', label: 'Extra Large', pct: 150 },
];

const OPACITIES: { id: CaptionSettings['bgOpacity']; label: string; alpha: number }[] = [
  { id: 'none', label: 'Off', alpha: 0 },
  { id: 'subtle', label: '35%', alpha: 0.35 },
  { id: 'medium', label: '65%', alpha: 0.65 },
  { id: 'strong', label: '85%', alpha: 0.85 },
];

const OUTLINE_STYLES: { id: CaptionSettings['edgeStyle']; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'drop', label: 'Drop shadow' },
  { id: 'outline', label: 'Outline' },
  { id: 'raised', label: 'Raised' },
];

const COLOR_SWATCHES = [
  { color: '#FFFFFF', name: 'White' },
  { color: '#FACC15', name: 'Anime Yellow' },
  { color: '#38BDF8', name: 'Sky Cyan' },
  { color: '#4ADE80', name: 'Spring Green' },
  { color: '#F472B6', name: 'Sakura Pink' },
  { color: '#000000', name: 'Black' },
];

export function resolveSubtitleStyles(prefs: CaptionSettings) {
  let fontFam = 'var(--font-sans, system-ui, -apple-system, sans-serif)';
  if (prefs.fontFamily === 'serif') fontFam = "Georgia, Cambria, 'Times New Roman', serif";
  if (prefs.fontFamily === 'mono') fontFam = "'JetBrains Mono', 'Fira Code', 'Courier New', monospace";

  let fontScale = 1;
  if (prefs.fontSize === 'small') fontScale = 0.8;
  else if (prefs.fontSize === 'large') fontScale = 1.25;
  else if (prefs.fontSize === 'xlarge') fontScale = 1.5;

  let bgAlpha = 0.85;
  if (prefs.bgOpacity === 'none') bgAlpha = 0;
  else if (prefs.bgOpacity === 'subtle') bgAlpha = 0.35;
  else if (prefs.bgOpacity === 'medium') bgAlpha = 0.65;
  else if (prefs.bgOpacity === 'strong') bgAlpha = 0.85;

  let bgRgba = 'transparent';
  if (bgAlpha > 0) {
    const hex = prefs.bgColor.replace('#', '');
    const r = parseInt(hex.substring(0, 2), 16) || 0;
    const g = parseInt(hex.substring(2, 4), 16) || 0;
    const b = parseInt(hex.substring(4, 6), 16) || 0;
    bgRgba = `rgba(${r}, ${g}, ${b}, ${bgAlpha})`;
  }

  let textShadow = 'none';
  if (prefs.edgeStyle === 'drop') {
    textShadow = '2px 2px 3px rgba(0, 0, 0, 0.95), 1px 1px 2px rgba(0, 0, 0, 0.95)';
  } else if (prefs.edgeStyle === 'outline') {
    textShadow = '-1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000, 0 2px 5px rgba(0,0,0,0.9)';
  } else if (prefs.edgeStyle === 'raised') {
    textShadow = '0 -1px 0 rgba(0,0,0,0.8), 0 1px 2px rgba(0,0,0,0.9), 0 3px 6px rgba(0,0,0,0.95)';
  }

  const verticalPercent = prefs.verticalPosition === 'lifted' ? 18 : 8;

  return {
    fontFam,
    fontScale,
    bgRgba,
    textShadow,
    verticalPercent,
  };
}

export const SubtitleSettingsControls: React.FC<SubtitleSettingsControlsProps> = ({
  variant = 'card',
  onClose,
  hideHeader = false,
}) => {
  const { captionPrefs, setCaptionPrefs } = useApp();
  const isCompact = variant === 'popover';
  const isSheet = variant === 'sheet';

  const update = (patch: Partial<CaptionSettings>) => {
    setCaptionPrefs((prev) => ({
      ...prev,
      ...patch,
    }));
  };

  const { fontFam, fontScale, bgRgba, textShadow } = resolveSubtitleStyles(captionPrefs);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: isSheet ? 18 : isCompact ? 12 : 16,
      }}
    >
      {isSheet && !hideHeader && (
        <div
          style={{
            width: 38,
            height: 4,
            borderRadius: 999,
            background: 'rgba(255, 255, 255, 0.28)',
            margin: '0 auto 4px',
          }}
          aria-hidden="true"
        />
      )}

      {/* Header */}
      {!hideHeader ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Type size={18} style={{ color: 'rgb(var(--c-accent, 178 156 224))' }} />
            <div>
              <h3
                style={{
                  margin: 0,
                  fontSize: isSheet ? 17 : isCompact ? 13.5 : 16,
                  fontWeight: 700,
                  color: '#ffffff',
                }}
              >
                Subtitle appearance
              </h3>
              {!isCompact && (
                <div
                  style={{
                    fontSize: isSheet ? 12 : 12.5,
                    color: 'rgb(var(--c-text2))',
                    marginTop: 2,
                  }}
                >
                  Customize size, colors, font, and positioning with live preview
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="watch-pill"
              style={{
                minHeight: isSheet ? 34 : 28,
                padding: isSheet ? '0 12px' : '0 10px',
                fontSize: isSheet ? 12 : 11.5,
                touchAction: 'manipulation',
              }}
              title="Reset subtitle styles to default"
              onClick={() => setCaptionPrefs(DEFAULT_CAPTION_PREFS)}
            >
              <RotateCcw size={12} />
              <span>Reset</span>
            </button>

            {isSheet && onClose && (
              <button
                type="button"
                className="yt-icon-button"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: '50%',
                  background: 'rgba(255, 255, 255, 0.08)',
                  color: '#ffffff',
                  touchAction: 'manipulation',
                }}
                aria-label="Close subtitle settings"
                onClick={onClose}
              >
                <X size={18} />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: -4 }}>
          <button
            type="button"
            className="watch-pill"
            style={{
              height: 26,
              padding: '0 8px',
              fontSize: 11,
              touchAction: 'manipulation',
            }}
            title="Reset subtitle styles to default"
            onClick={() => setCaptionPrefs(DEFAULT_CAPTION_PREFS)}
          >
            <RotateCcw size={11} />
            <span>Reset</span>
          </button>
        </div>
      )}

      {/* Live Preview Box */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio: '16 / 5.5',
          minHeight: 88,
          borderRadius: 14,
          background: 'linear-gradient(180deg, #0e121e 0%, #060810 100%)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          boxShadow: 'inset 0 2px 10px rgba(0, 0, 0, 0.5)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '12px 16px',
        }}
        aria-label="Live Subtitle Preview"
      >
        <span
          style={{
            position: 'absolute',
            top: 6,
            left: 10,
            fontSize: 9.5,
            fontWeight: 700,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            color: 'rgba(255, 255, 255, 0.42)',
          }}
        >
          Live Preview
        </span>

        <div
          style={{
            display: 'inline-block',
            maxWidth: '92%',
            textAlign: 'center',
            backgroundColor: bgRgba,
            padding: bgRgba !== 'transparent' ? '4px 10px' : '2px 6px',
            borderRadius: 6,
            lineHeight: 1.35,
          }}
        >
          <div
            style={{
              fontFamily: fontFam,
              fontSize: `clamp(13px, ${2.2 * fontScale}vw, ${20 * fontScale}px)`,
              color: captionPrefs.fontColor,
              fontWeight: captionPrefs.fontWeight === 'bold' ? 700 : 500,
              fontStyle: captionPrefs.italic ? 'italic' : 'normal',
              textTransform: captionPrefs.uppercase ? 'uppercase' : 'none',
              textShadow,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            「海賊王に、おれはなる！」
          </div>
          <div
            style={{
              fontFamily: fontFam,
              fontSize: `clamp(11px, ${1.8 * fontScale}vw, ${17 * fontScale}px)`,
              color: captionPrefs.fontColor,
              fontWeight: captionPrefs.fontWeight === 'bold' ? 700 : 500,
              fontStyle: captionPrefs.italic ? 'italic' : 'normal',
              textTransform: captionPrefs.uppercase ? 'uppercase' : 'none',
              textShadow,
              marginTop: 2,
            }}
          >
            I will become the King of the Pirates!
          </div>
        </div>
      </div>

      {/* Font Size */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: isSheet ? 14 : 12.5 }}>
          <span style={{ fontWeight: 600 }}>Font size</span>
          <span style={{ color: 'rgb(var(--c-text2))', textTransform: 'capitalize' }}>
            {captionPrefs.fontSize}
          </span>
        </div>
        <div className="watch-audio-switch" style={{ width: '100%', justifyContent: 'space-between' }}>
          {FONT_SIZES.map((fs) => (
            <button
              key={fs.id}
              type="button"
              aria-pressed={captionPrefs.fontSize === fs.id}
              onClick={() => update({ fontSize: fs.id })}
              style={{
                flex: '1 1 auto',
                justifyContent: 'center',
                minHeight: isSheet ? 38 : 28,
                fontSize: isSheet ? 13 : 12,
                touchAction: 'manipulation',
              }}
            >
              {fs.label}
            </button>
          ))}
        </div>
      </div>

      {/* Font Family */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: isSheet ? 14 : 12.5 }}>
          <span style={{ fontWeight: 600 }}>Font family</span>
        </div>
        <div className="watch-audio-switch" style={{ width: '100%', justifyContent: 'space-between' }}>
          {FONT_FAMILIES.map((ff) => (
            <button
              key={ff.id}
              type="button"
              aria-pressed={captionPrefs.fontFamily === ff.id}
              onClick={() => update({ fontFamily: ff.id })}
              style={{
                flex: '1 1 auto',
                justifyContent: 'center',
                minHeight: isSheet ? 38 : 28,
                fontSize: isSheet ? 13 : 11.5,
                padding: '0 6px',
                touchAction: 'manipulation',
              }}
            >
              {ff.label}
            </button>
          ))}
        </div>
      </div>

      {/* Text Color Swatches */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: isSheet ? 14 : 12.5 }}>
          <span style={{ fontWeight: 600 }}>Text color</span>
          <span style={{ color: 'rgb(var(--c-text2))' }}>{captionPrefs.fontColor}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {COLOR_SWATCHES.map((sw) => {
            const isSelected = captionPrefs.fontColor.toUpperCase() === sw.color.toUpperCase();
            return (
              <button
                key={sw.color}
                type="button"
                aria-label={`Color ${sw.name}`}
                aria-pressed={isSelected}
                onClick={() => update({ fontColor: sw.color })}
                style={{
                  width: isSheet ? 36 : 28,
                  height: isSheet ? 36 : 28,
                  borderRadius: '50%',
                  background: sw.color,
                  border: isSelected
                    ? '3px solid rgb(var(--c-accent, 178 156 224))'
                    : '1px solid rgba(255, 255, 255, 0.35)',
                  boxShadow: isSelected ? '0 0 10px rgba(178, 156, 224, 0.7)' : 'none',
                  cursor: 'pointer',
                  touchAction: 'manipulation',
                }}
              />
            );
          })}
          <label
            title="Custom text color"
            style={{
              position: 'relative',
              width: isSheet ? 36 : 28,
              height: isSheet ? 36 : 28,
              borderRadius: '50%',
              background: 'conic-gradient(red, yellow, lime, aqua, blue, magenta, red)',
              border: '1px solid rgba(255, 255, 255, 0.4)',
              cursor: 'pointer',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <input
              type="color"
              value={captionPrefs.fontColor}
              onChange={(e) => update({ fontColor: e.target.value })}
              style={{
                position: 'absolute',
                inset: 0,
                opacity: 0,
                cursor: 'pointer',
                width: '100%',
                height: '100%',
              }}
            />
          </label>
        </div>
      </div>

      {/* Background Opacity */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: isSheet ? 14 : 12.5 }}>
          <span style={{ fontWeight: 600 }}>Background opacity</span>
          <span style={{ color: 'rgb(var(--c-text2))' }}>
            {OPACITIES.find((o) => o.id === captionPrefs.bgOpacity)?.label ?? '85%'}
          </span>
        </div>
        <div className="watch-audio-switch" style={{ width: '100%', justifyContent: 'space-between' }}>
          {OPACITIES.map((op) => (
            <button
              key={op.id}
              type="button"
              aria-pressed={captionPrefs.bgOpacity === op.id}
              onClick={() => update({ bgOpacity: op.id })}
              style={{
                flex: '1 1 auto',
                justifyContent: 'center',
                minHeight: isSheet ? 38 : 28,
                fontSize: isSheet ? 13 : 12,
                touchAction: 'manipulation',
              }}
            >
              {op.label}
            </button>
          ))}
        </div>
      </div>

      {/* Outline / Edge Style */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: isSheet ? 14 : 12.5 }}>
          <span style={{ fontWeight: 600 }}>Outline / Edge style</span>
        </div>
        <div className="watch-audio-switch" style={{ width: '100%', justifyContent: 'space-between' }}>
          {OUTLINE_STYLES.map((st) => (
            <button
              key={st.id}
              type="button"
              aria-pressed={captionPrefs.edgeStyle === st.id}
              onClick={() => update({ edgeStyle: st.id })}
              style={{
                flex: '1 1 auto',
                justifyContent: 'center',
                minHeight: isSheet ? 38 : 28,
                fontSize: isSheet ? 13 : 11.5,
                padding: '0 6px',
                touchAction: 'manipulation',
              }}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {/* Vertical Position */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: isSheet ? 14 : 12.5 }}>
          <span style={{ fontWeight: 600 }}>Vertical position</span>
          <span style={{ color: 'rgb(var(--c-text2))' }}>
            {captionPrefs.verticalPosition === 'lifted' ? 'Lifted (Above controls)' : 'Standard Bottom'}
          </span>
        </div>
        <div className="watch-audio-switch" style={{ width: '100%', justifyContent: 'space-between' }}>
          <button
            type="button"
            aria-pressed={captionPrefs.verticalPosition === 'bottom'}
            onClick={() => update({ verticalPosition: 'bottom' })}
            style={{
              flex: '1 1 auto',
              justifyContent: 'center',
              minHeight: isSheet ? 38 : 28,
              fontSize: isSheet ? 13 : 12,
              touchAction: 'manipulation',
            }}
          >
            Standard Bottom
          </button>
          <button
            type="button"
            aria-pressed={captionPrefs.verticalPosition === 'lifted'}
            onClick={() => update({ verticalPosition: 'lifted' })}
            style={{
              flex: '1 1 auto',
              justifyContent: 'center',
              minHeight: isSheet ? 38 : 28,
              fontSize: isSheet ? 13 : 12,
              touchAction: 'manipulation',
            }}
          >
            Lifted
          </button>
        </div>
      </div>

      {/* Font Weight, Italic, Uppercase Toggles */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
        <button
          type="button"
          className="watch-pill"
          aria-pressed={captionPrefs.fontWeight === 'bold'}
          onClick={() => update({ fontWeight: captionPrefs.fontWeight === 'bold' ? 'normal' : 'bold' })}
          style={{ minHeight: isSheet ? 34 : 28, fontSize: isSheet ? 12 : 11.5 }}
        >
          <span>Bold</span>
        </button>
        <button
          type="button"
          className="watch-pill"
          aria-pressed={captionPrefs.italic}
          onClick={() => update({ italic: !captionPrefs.italic })}
          style={{ minHeight: isSheet ? 34 : 28, fontSize: isSheet ? 12 : 11.5 }}
        >
          <span>Italic</span>
        </button>
        <button
          type="button"
          className="watch-pill"
          aria-pressed={captionPrefs.uppercase}
          onClick={() => update({ uppercase: !captionPrefs.uppercase })}
          style={{ minHeight: isSheet ? 34 : 28, fontSize: isSheet ? 12 : 11.5 }}
        >
          <span>ALL CAPS</span>
        </button>
      </div>
    </div>
  );
};
