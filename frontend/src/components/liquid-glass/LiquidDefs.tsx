import React from 'react';

/**
 * Global hidden SVG filter definitions enabling subtle Chromium liquid refraction
 * and specular highlights across Liquid Glass controls without impacting layout.
 */
export const LiquidDefs: React.FC = () => (
  <svg
    aria-hidden="true"
    width="0"
    height="0"
    style={{ position: 'absolute', width: 0, height: 0, pointerEvents: 'none', overflow: 'hidden' }}
  >
    <defs>
      <filter id="lg-refraction" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.012 0.018"
          numOctaves="2"
          seed="7"
          result="noise"
        />
        <feGaussianBlur in="noise" stdDeviation="2.5" result="smoothNoise" />
        <feDisplacementMap
          in="SourceGraphic"
          in2="smoothNoise"
          scale="8"
          xChannelSelector="R"
          yChannelSelector="G"
        />
      </filter>

      <filter id="lg-gooey" x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur in="SourceGraphic" stdDeviation="6" result="blur" />
        <feColorMatrix
          in="blur"
          mode="matrix"
          values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -8"
          result="goo"
        />
        <feBlend in="SourceGraphic" in2="goo" />
      </filter>
    </defs>
  </svg>
);
