import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ShockwaveEvent {
  id: number;
  x: number;
  y: number;
  rgb: string;
}

const listeners = new Set<(evt: ShockwaveEvent) => void>();
let nextId = 1;

/**
 * Triggers a bilalgursen/liquid-glass Deploy-style expanding liquid-lens refraction
 * shockwave radiating from the clicked control's viewport center.
 */
export function triggerLiquidShockwave(
  target: HTMLElement | { clientX: number; clientY: number } | null | undefined,
  rgb = '178, 156, 224'
): void {
  if (typeof window === 'undefined' || !target) return;

  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;

  if ('getBoundingClientRect' in target && typeof target.getBoundingClientRect === 'function') {
    const rect = target.getBoundingClientRect();
    x = rect.left + rect.width / 2;
    y = rect.top + rect.height / 2;
  } else if ('clientX' in target && 'clientY' in target) {
    x = target.clientX;
    y = target.clientY;
  }

  const evt: ShockwaveEvent = {
    id: nextId++,
    x,
    y,
    rgb,
  };

  for (const cb of listeners) cb(evt);
}

export const ShockwaveOverlay: React.FC = () => {
  const [waves, setWaves] = useState<ShockwaveEvent[]>([]);

  useEffect(() => {
    const onWave = (evt: ShockwaveEvent) => {
      setWaves((prev) => [...prev.slice(-4), evt]);
      window.setTimeout(() => {
        setWaves((prev) => prev.filter((w) => w.id !== evt.id));
      }, 780);
    };
    listeners.add(onWave);
    return () => {
      listeners.delete(onWave);
    };
  }, []);

  if (waves.length === 0 || typeof document === 'undefined') return null;

  return createPortal(
    <div className="lg-shockwave-layer" aria-hidden="true">
      {waves.map((wave) => (
        <div
          key={wave.id}
          className="lg-shockwave-ring"
          style={
            {
              left: wave.x,
              top: wave.y,
              ['--lg-wave-rgb' as string]: wave.rgb,
            } as React.CSSProperties
          }
        >
          <span className="lg-shockwave-ring__lens" />
          <span className="lg-shockwave-ring__halo" />
        </div>
      ))}
    </div>,
    document.body
  );
};
