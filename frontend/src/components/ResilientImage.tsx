import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  buildSelfHostedImageRelayUrl,
  isImageUrlFailed,
  isRelayableCdnUrl,
  markImageUrlFailed,
  upgradeHighResImageUrl,
} from '@/src/utils/optimizeImage';

export interface UseResilientImageResult {
  src: string | null;
  exhausted: boolean;
  onError: () => void;
}

/**
 * Multi-stage resilient image cascade hook:
 * Direct Full-HD CDN URL -> Self-hosted `/api/img` relay fallback -> Next ordered candidate -> Placeholder.
 */
export function useResilientImage(
  rawCandidates: Array<string | null | undefined>
): UseResilientImageResult {
  const candidateSignature = rawCandidates.map((c) => c || '').join('|');

  const orderedSteps = useMemo(() => {
    const steps: string[] = [];
    const seen = new Set<string>();

    for (const raw of rawCandidates) {
      const upgraded = upgradeHighResImageUrl(raw);
      if (!upgraded) continue;

      if (!isImageUrlFailed(upgraded) && !seen.has(upgraded)) {
        seen.add(upgraded);
        steps.push(upgraded);
      }

      if (isRelayableCdnUrl(upgraded)) {
        const relayUrl = buildSelfHostedImageRelayUrl(upgraded);
        if (relayUrl && !isImageUrlFailed(relayUrl) && !seen.has(relayUrl)) {
          seen.add(relayUrl);
          steps.push(relayUrl);
        }
      }
    }

    return steps;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidateSignature]);

  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    setStepIdx(0);
  }, [candidateSignature]);

  const currentSrc = stepIdx < orderedSteps.length ? orderedSteps[stepIdx] : null;

  const onError = () => {
    if (currentSrc) {
      markImageUrlFailed(currentSrc);
    }
    setStepIdx((prev) => prev + 1);
  };

  return {
    src: currentSrc,
    exhausted: currentSrc === null,
    onError,
  };
}

export interface ResilientImageProps
  extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> {
  candidates: Array<string | null | undefined>;
  onExhausted?: () => void;
}

/**
 * Renders direct high-resolution CDN artwork without external compression proxies,
 * automatic `/api/img` fallback on CDN blocks, ordered candidate cascade,
 * and automatic hiding when exhausted so broken alt text never renders.
 */
export const ResilientImage: React.FC<ResilientImageProps> = memo(
  ({
    candidates,
    onExhausted,
    alt = '',
    referrerPolicy = 'no-referrer',
    ...rest
  }) => {
    const { src, exhausted, onError } = useResilientImage(candidates);

    useEffect(() => {
      if (exhausted) {
        onExhausted?.();
      }
    }, [exhausted, onExhausted]);

    if (!src) {
      return null;
    }

    return (
      <img
        {...rest}
        src={src}
        alt={alt}
        referrerPolicy={referrerPolicy}
        onError={onError}
      />
    );
  }
);
ResilientImage.displayName = 'ResilientImage';
