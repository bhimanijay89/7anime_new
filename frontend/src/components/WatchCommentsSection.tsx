import React from 'react';
import type { AnimeTitle } from '@/src/types/anime';
import { useAnimeCommunity } from '@/src/hooks/useAnimeCommunity';
import { ExternalReviewsSectionContent } from './ExternalReviewsSectionContent';

interface WatchCommentsSectionProps {
  anime: AnimeTitle;
  currentEp?: number;
}

export const WatchCommentsSection: React.FC<WatchCommentsSectionProps> = ({ anime }) => {
  const { community, loading, error } = useAnimeCommunity(
    anime.anilistId ?? anime.id,
    anime.malId
  );

  return (
    <section className="ytc" aria-label="Comments">
      <ExternalReviewsSectionContent
        reviewsData={community?.reviews}
        loading={loading}
        error={error}
      />
    </section>
  );
};
