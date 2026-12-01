import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  formatPlayerTime,
  type BufferedRangePct,
  type PlayerChapterMarker,
} from './playerUtils';

interface PlayerProgressBarProps {
  currentTime: number;
  duration: number;
  bufferedRanges: BufferedRangePct[];
  onSeek: (targetSec: number) => void;
  disabled?: boolean;
  chapters?: PlayerChapterMarker[];
  seekStepSec?: number;
}

export const PlayerProgressBar: React.FC<PlayerProgressBarProps> = ({
  currentTime,
  duration,
  bufferedRanges,
  onSeek,
  disabled = false,
  chapters,
  seekStepSec = 5,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const [draggingPct, setDraggingPct] = useState<number | null>(null);

  const calcPctFromClientX = useCallback((clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
  }, []);

  useEffect(() => {
    if (draggingPct === null) return;

    const onPointerMove = (e: PointerEvent) => {
      const pct = calcPctFromClientX(e.clientX);
      setDraggingPct(pct);
      setHoverPct(pct);
    };

    const onPointerUp = (e: PointerEvent) => {
      const pct = calcPctFromClientX(e.clientX);
      setDraggingPct(null);
      if (duration > 0) {
        onSeek((pct / 100) * duration);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp, { once: true });
    window.addEventListener('pointercancel', onPointerUp, { once: true });

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [calcPctFromClientX, draggingPct, duration, onSeek]);

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const playedPct =
    draggingPct !== null
      ? draggingPct
      : safeDuration > 0
        ? Math.max(0, Math.min(100, (currentTime / safeDuration) * 100))
        : 0;

  const previewPct = draggingPct ?? hoverPct;
  const previewSec = previewPct !== null && safeDuration > 0 ? (previewPct / 100) * safeDuration : 0;

  const activeChapter =
    chapters && chapters.length > 0 && previewPct !== null
      ? chapters.find(
          (ch) =>
            previewSec >= ch.startSec &&
            (ch.endSec === undefined || previewSec <= ch.endSec)
        )
      : undefined;

  return (
    <div
      ref={trackRef}
      className={`glassplayer__progress${draggingPct !== null ? ' is-dragging' : ''}${disabled ? ' is-disabled' : ''}`}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="Seek timeline"
      aria-valuemin={0}
      aria-valuemax={Math.floor(safeDuration)}
      aria-valuenow={Math.floor(currentTime)}
      aria-valuetext={`${formatPlayerTime(currentTime)} of ${formatPlayerTime(safeDuration)}`}
      onPointerDown={(e) => {
        if (disabled || safeDuration <= 0 || e.button > 0) return;
        e.preventDefault();
        const pct = calcPctFromClientX(e.clientX);
        setDraggingPct(pct);
        setHoverPct(pct);
      }}
      onPointerMove={(e) => {
        if (disabled || draggingPct !== null) return;
        setHoverPct(calcPctFromClientX(e.clientX));
      }}
      onPointerLeave={() => {
        if (draggingPct === null) setHoverPct(null);
      }}
      onKeyDown={(e) => {
        if (disabled || safeDuration <= 0) return;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          onSeek(Math.max(0, currentTime - seekStepSec));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          onSeek(Math.min(safeDuration, currentTime + seekStepSec));
        } else if (e.key === 'Home') {
          e.preventDefault();
          e.stopPropagation();
          onSeek(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          e.stopPropagation();
          onSeek(safeDuration);
        }
      }}
    >
      <div className="glassplayer__progress-track">
        {bufferedRanges.map((range, idx) => (
          <div
            key={idx}
            className="glassplayer__progress-buffered"
            style={{ left: `${range.startPct}%`, width: `${range.widthPct}%` }}
          />
        ))}

        {hoverPct !== null && safeDuration > 0 && (
          <div
            className="glassplayer__progress-hover-fill"
            style={{ width: `${hoverPct}%` }}
          />
        )}

        <div className="glassplayer__progress-fill" style={{ width: `${playedPct}%` }} />

        {chapters &&
          safeDuration > 0 &&
          chapters.map((ch) => (
            <span
              key={ch.id}
              className="glassplayer__progress-marker"
              style={{ left: `${Math.max(0, Math.min(100, (ch.startSec / safeDuration) * 100))}%` }}
            />
          ))}
      </div>

      <div
        className="glassplayer__progress-thumb"
        style={{ left: `${playedPct}%` }}
        aria-hidden="true"
      />

      {previewPct !== null && safeDuration > 0 && (
        <div
          className="glassplayer__progress-hover"
          style={{ left: `${Math.max(5, Math.min(95, previewPct))}%` }}
        >
          {activeChapter ? <span className="glassplayer__progress-chapter">{activeChapter.label} · </span> : null}
          <span>{formatPlayerTime(previewSec)}</span>
        </div>
      )}
    </div>
  );
};
