import React from 'react';
import { RefreshCw, RotateCcw, SkipForward } from 'lucide-react';
import type { AnimeTitle, EpisodeItem } from '../../types/anime';
import {
  ORDERED_SERVER_IDS,
  SERVER_DESCRIPTORS,
  type PlayerServerId,
} from '../../services/player';

interface PlayerErrorStateProps {
  mode: 'loading' | 'error' | 'ended';
  anime: AnimeTitle;
  episode: EpisodeItem;
  audioMode: 'sub' | 'dub';
  server: PlayerServerId;
  errorMessage?: string | null;
  canRetry?: boolean;
  onRetry?: () => void;
  onReplay?: () => void;
  onNextEpisode?: () => void;
  hasNext?: boolean;
  onSelectServer?: (next: PlayerServerId) => void;
}

export const PlayerErrorState: React.FC<PlayerErrorStateProps> = ({
  mode,
  anime,
  episode,
  audioMode,
  server,
  errorMessage,
  canRetry = true,
  onRetry,
  onReplay,
  onNextEpisode,
  hasNext = false,
  onSelectServer,
}) => {
  const serverMeta = SERVER_DESCRIPTORS[server];

  return (
    <div
      className={`gp-state-overlay gp-state-overlay--${mode}`}
      role={mode === 'error' ? 'alert' : undefined}
    >
      <div className="gp-state-card">
        <span className="gp-state-eyebrow">
          {anime.title} · Episode {episode.number}
          {serverMeta.capabilities.supportsSubDub ? ` · ${audioMode.toUpperCase()}` : ''} · {serverMeta.label}
        </span>

        <h2 className="gp-state-title">{episode.title}</h2>

        {mode === 'loading' && (
          <div className="gp-state-loading">
            <span className="gp-spinner" aria-hidden="true" />
            <span>Connecting to {serverMeta.label}...</span>
          </div>
        )}

        {mode === 'ended' && (
          <>
            <p className="gp-state-message">Episode finished.</p>
            <div className="gp-state-actions">
              {onReplay && (
                <button type="button" className="gp-action-btn gp-action-btn--primary" onClick={onReplay}>
                  <RotateCcw size={14} />
                  <span>Replay episode</span>
                </button>
              )}
              {hasNext && onNextEpisode && (
                <button type="button" className="gp-action-btn" onClick={onNextEpisode}>
                  <SkipForward size={14} />
                  <span>Next episode</span>
                </button>
              )}
            </div>
          </>
        )}

        {mode === 'error' && (
          <>
            <p className="gp-state-message">
              {errorMessage || "This episode isn't available right now. Please try again in a little while."}
            </p>
            <div className="gp-state-actions">
              {canRetry && onRetry && (
                <button
                  type="button"
                  className="gp-action-btn gp-action-btn--primary"
                  onClick={onRetry}
                >
                  <RefreshCw size={14} />
                  <span>Retry</span>
                </button>
              )}
              {onSelectServer &&
                ORDERED_SERVER_IDS.filter((id) => id !== server).map((altId) => (
                  <button
                    key={altId}
                    type="button"
                    className="gp-action-btn"
                    onClick={() => onSelectServer(altId)}
                  >
                    <span>Switch to {SERVER_DESCRIPTORS[altId].label}</span>
                  </button>
                ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
