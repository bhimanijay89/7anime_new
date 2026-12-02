import React, { useMemo, useState } from 'react';
import { ExternalLink, MessageSquare, Star } from 'lucide-react';
import type { AnimeReviewsResponse, ExternalReviewItem } from '@7anime/shared';
import { AvatarBadge } from './BrandMark';
import { RichText } from './RichText';
import { normalizeRichHtml, toPlainText } from '@/src/utils/contentSanitizer';

interface ExternalReviewsSectionContentProps {
  reviewsData: AnimeReviewsResponse | null | undefined;
  loading: boolean;
  error?: string | null;
}

type SourceFilter = 'all' | 'anilist' | 'myanimelist';

function sanitizeReviewBody(raw: string): string {
  const withoutMarkdown = raw
    .replace(/~~~|___|\*\*\*|\*\*/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  return normalizeRichHtml(withoutMarkdown);
}

function formatReviewDate(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

const ReviewCard: React.FC<{ review: ExternalReviewItem }> = ({ review }) => {
  const [expanded, setExpanded] = useState(false);
  const [revealSpoiler, setRevealSpoiler] = useState(false);

  const cleanedText = useMemo(() => sanitizeReviewBody(review.body), [review.body]);
  const hasSpoilerMarkup = /~!([\s\S]*?)!~/.test(cleanedText);
  const visibleText = useMemo(() => {
    if (!hasSpoilerMarkup) return cleanedText;
    return revealSpoiler
      ? cleanedText.replace(/~!([\s\S]*?)!~/g, '$1')
      : cleanedText.replace(/~!([\s\S]*?)!~/g, '[Spoiler hidden]');
  }, [cleanedText, hasSpoilerMarkup, revealSpoiler]);

  const plainVisible = useMemo(() => toPlainText(visibleText), [visibleText]);
  const isLong = plainVisible.length > 520;
  const formattedDate = formatReviewDate(review.createdAt);

  return (
    <article className="ext-review-card" aria-label={`Review by ${review.author}`}>
      <div className="ext-review-card__row">
        <AvatarBadge username={review.author} avatar={review.authorAvatar ?? null} size={36} />

        <div className="ext-review-card__main">
          <div className="ext-review-card__head">
            <span className="ext-review-card__author">{review.author}</span>

            <span
              className={`ext-review-card__source${
                review.source === 'myanimelist' ? ' ext-review-card__source--mal' : ''
              }`}
            >
              {review.source === 'anilist' ? 'AniList Review' : 'MyAnimeList Review'}
            </span>

            {review.score !== null && (
              <span className="ext-review-card__score">
                <Star size={11} fill="currentColor" />
                <span>{review.score}/100</span>
              </span>
            )}

            {formattedDate && <span className="ext-review-card__date">{formattedDate}</span>}
          </div>

          {review.summary && (
            <RichText
              text={review.summary}
              mode="compact"
              collapseBreaks
              as="p"
              className="ext-review-card__summary"
            />
          )}

          {expanded || !isLong ? (
            <RichText
              text={visibleText}
              mode="blocks"
              className="ext-review-card__body"
            />
          ) : (
            <RichText
              text={`${plainVisible.slice(0, 520).trimEnd()}…`}
              mode="blocks"
              className="ext-review-card__body"
            />
          )}

          <div className="ext-review-card__actions">
            {isLong && (
              <button
                type="button"
                className="ext-review-card__action-btn"
                onClick={() => setExpanded((e) => !e)}
              >
                {expanded ? 'Show less' : 'Read full review'}
              </button>
            )}

            {hasSpoilerMarkup && (
              <button
                type="button"
                className="ext-review-card__action-btn"
                onClick={() => setRevealSpoiler((s) => !s)}
              >
                {revealSpoiler ? 'Hide spoilers' : 'Reveal spoilers'}
              </button>
            )}

            {review.reviewUrl && (
              <a
                href={review.reviewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ext-review-card__action-btn"
              >
                <span>Original on {review.source === 'anilist' ? 'AniList' : 'MyAnimeList'}</span>
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};

export const ExternalReviewsSectionContent: React.FC<ExternalReviewsSectionContentProps> = ({
  reviewsData,
  loading,
  error,
}) => {
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');

  const allReviews = reviewsData?.reviews ?? [];
  const filteredReviews = useMemo(() => {
    if (sourceFilter === 'all') return allReviews;
    return allReviews.filter((r) => r.source === sourceFilter);
  }, [allReviews, sourceFilter]);

  const anilistCount = reviewsData?.sources.anilist.count ?? 0;
  const malCount = reviewsData?.sources.myanimelist.count ?? 0;

  return (
    <div className="ext-reviews">
      {/* Source attribution filter pills inside the existing Comment Section */}
      <div className="ext-reviews__header">
        <h2 className="ext-reviews__count">
          <MessageSquare size={17} />
          <span>
            {loading
              ? 'Loading community reviews...'
              : `${filteredReviews.length} Community Review${filteredReviews.length === 1 ? '' : 's'}`}
          </span>
        </h2>

        <div className="ytc-controls ext-reviews__filters" role="group" aria-label="Filter reviews by source platform">
          {(
            [
              { id: 'all', label: `All (${allReviews.length})` },
              { id: 'anilist', label: `AniList (${anilistCount})` },
              { id: 'myanimelist', label: `MyAnimeList (${malCount})` },
            ] as Array<{ id: SourceFilter; label: string }>
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              className="watch-pill ext-reviews__filter-btn"
              aria-pressed={sourceFilter === pill.id}
              onClick={() => setSourceFilter(pill.id)}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {loading && (
        <div className="settings-card ext-reviews__notice">
          Fetching community reviews from AniList...
        </div>
      )}

      {!loading && sourceFilter === 'myanimelist' && (
        <div className="settings-card ext-reviews__notice">
          {reviewsData?.sources.myanimelist.limitation ||
            'Official MyAnimeList API v2 does not provide anime review text. Showing official AniList community reviews where available.'}
        </div>
      )}

      {!loading && error && allReviews.length === 0 && sourceFilter !== 'myanimelist' && (
        <div className="settings-card ext-reviews__notice">
          External community reviews are temporarily unavailable. Please try again later.
        </div>
      )}

      {!loading && !error && filteredReviews.length === 0 && sourceFilter !== 'myanimelist' && (
        <div className="settings-card ext-reviews__notice">
          {reviewsData?.sources.anilist.error
            ? `AniList reviews unavailable: ${reviewsData.sources.anilist.error}`
            : 'No written reviews are available on AniList for this anime yet.'}
        </div>
      )}

      {!loading && filteredReviews.length > 0 && (
        <div className="ext-reviews__list">
          {filteredReviews.map((review) => (
            <ReviewCard key={review.id} review={review} />
          ))}
        </div>
      )}
    </div>
  );
};
