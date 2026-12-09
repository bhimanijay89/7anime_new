import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, BookmarkCheck, Mic, Play, Sparkles, X } from 'lucide-react';
import {
  dismissDynamicIsland,
  subscribeDynamicIsland,
  type DynamicIslandEvent,
} from '@/src/utils/dynamicIslandBus';

/**
 * Floating top-center Liquid Glass Dynamic Island inspired by opencoredev/islandcn.
 * Compact pill/hidden when idle (never blocking navbar clicks); spring-morphs into
 * a rich interactive notification card on live events and auto-collapses afterward.
 */
export const DynamicIsland: React.FC = () => {
  const navigate = useNavigate();
  const [event, setEvent] = useState<DynamicIslandEvent | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let expandTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeDynamicIsland((next) => {
      if (expandTimer) {
        clearTimeout(expandTimer);
        expandTimer = null;
      }
      if (!next) {
        setExpanded(false);
        setEvent(null);
        return;
      }
      setEvent(next);
      // Brief compact pill phase before spring-expanding to card
      setExpanded(false);
      expandTimer = setTimeout(() => {
        setExpanded(true);
      }, 95);
    });

    return () => {
      if (expandTimer) clearTimeout(expandTimer);
      unsubscribe();
    };
  }, []);

  const renderGlyph = () => {
    if (!event) return <Sparkles size={15} />;
    switch (event.kind) {
      case 'episode':
        return <Bell size={15} />;
      case 'library':
        return <BookmarkCheck size={15} />;
      case 'voice':
        return <Mic size={15} />;
      default:
        return <Sparkles size={15} />;
    }
  };

  return (
    <div className="lg-island-root" aria-live="polite" aria-atomic="true">
      {event && (
        <div
          key={event.id}
          className={`lg-island${expanded ? ' is-expanded' : ' is-compact'}`}
          data-kind={event.kind}
          role="status"
          onMouseEnter={() => setExpanded(true)}
        >
          <div className="lg-island__compact-row">
            <span className="lg-island__icon">{renderGlyph()}</span>
            {event.badge && <span className="lg-island__badge">{event.badge}</span>}
            <span className="lg-island__compact-title">{event.title}</span>
          </div>

          {expanded && (
            <div className="lg-island__expanded-body">
              {event.posterUrl && (
                <img
                  src={event.posterUrl}
                  alt=""
                  width={44}
                  height={62}
                  className="lg-island__poster"
                  loading="eager"
                />
              )}

              <div className="lg-island__meta">
                <div className="lg-island__meta-head">
                  <span className="lg-island__icon-sm">{renderGlyph()}</span>
                  {event.badge && <span className="lg-island__badge">{event.badge}</span>}
                </div>
                <div className="lg-island__title">{event.title}</div>
                {event.subtitle && <div className="lg-island__subtitle">{event.subtitle}</div>}
              </div>

              <div className="lg-island__actions">
                {event.to && (
                  <button
                    type="button"
                    className="lg-island__action-btn"
                    onClick={() => {
                      const target = event.to!;
                      dismissDynamicIsland(event.id);
                      navigate(target);
                    }}
                  >
                    {event.kind === 'episode' && <Play size={12} fill="currentColor" />}
                    <span>{event.actionLabel || 'Open'}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="lg-island__close-btn"
                  aria-label="Dismiss notification"
                  onClick={() => dismissDynamicIsland(event.id)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default DynamicIsland;
