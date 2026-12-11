import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, Check, CheckCircle2, FolderPlus, Pause, Play, Plus, Trash2, XCircle } from 'lucide-react';
import { useApp } from '@/src/context/AppContext';
import type { AnimeTitle } from '@/src/types/anime';
import type { WatchStatus } from '@/src/types/user';
import { extractNumericAnimeId, findLibraryEntry } from '@/src/utils/libraryStore';
import { triggerLiquidShockwave } from './liquid-glass/ShockwaveEffect';
import {
  CrystalGlassButton,
  GlassActionButton,
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from '@/src/components/liquid-glass';

const STATUS_OPTIONS: {
  value: WatchStatus;
  label: string;
  pillLabel: string;
  Icon: React.ComponentType<{ size?: number; className?: string }>;
}[] = [
  { value: 'watching', label: 'Watching', pillLabel: 'Watching', Icon: Play },
  { value: 'plan', label: 'Plan to Watch', pillLabel: 'Planned', Icon: Bookmark },
  { value: 'completed', label: 'Completed', pillLabel: 'Completed', Icon: CheckCircle2 },
  { value: 'on_hold', label: 'On Hold', pillLabel: 'On Hold', Icon: Pause },
  { value: 'dropped', label: 'Dropped', pillLabel: 'Dropped', Icon: XCircle },
];

interface LibraryStatusTriggerProps {
  routeId: string;
  anime?: AnimeTitle;
  variant?: 'card' | 'hero' | 'inline';
  label?: string;
  className?: string;
}

export const LibraryStatusTrigger: React.FC<LibraryStatusTriggerProps> = ({
  routeId,
  anime,
  variant = 'card',
  label,
  className = '',
}) => {
  const {
    user,
    library,
    commitAnimeStatus,
    removeAnimeFromLibrary,
    toggleAnimeInFolder,
    addLibraryFolder,
    queueAuthAction,
  } = useApp();

  const [open, setOpen] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);

  const isAuthenticated = Boolean(user);
  const animeIdHint = anime ? extractNumericAnimeId(anime.anilistId ?? anime.id ?? anime.routeId) : null;
  const entry = isAuthenticated ? findLibraryEntry(library.entries, routeId, animeIdHint) : undefined;
  const inLibrary = Boolean(entry);
  const [stagedStatus, setStagedStatus] = useState<WatchStatus>(() => entry?.status ?? 'watching');
  const [saveResetKey, setSaveResetKey] = useState(0);

  const clearAutoCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(
    () => () => {
      clearAutoCloseTimer();
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
    },
    []
  );

  useEffect(() => {
    if (!isAuthenticated && open) {
      setOpen(false);
      setCreatingFolder(false);
    }
  }, [isAuthenticated, open]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen && !isAuthenticated) {
      queueAuthAction(
        { type: 'set_status', routeId, status: 'plan' },
        'Please sign in to add anime to your list.'
      );
      return;
    }
    clearAutoCloseTimer();
    if (nextOpen) {
      setStagedStatus(entry?.status ?? 'watching');
      setSaveResetKey((k) => k + 1);
    } else {
      setCreatingFolder(false);
    }
    setOpen(nextOpen);
  };

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = folderName.trim();
    if (!clean) return;
    addLibraryFolder(clean, routeId);
    setFolderName('');
    setCreatingFolder(false);
  };

  const triggerClass = [
    'library-status-trigger',
    variant === 'card' ? 'cov-add' : '',
    variant === 'hero' ? 'hero-library-status-trigger' : '',
    inLibrary ? 'in' : '',
    inLibrary && entry?.status ? 'has-status-pill' : '',
    open ? 'library-active' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const statusMeta = entry?.status
    ? STATUS_OPTIONS.find((o) => o.value === entry.status)
    : undefined;
  const stagedOpt = STATUS_OPTIONS.find((o) => o.value === stagedStatus) ?? STATUS_OPTIONS[0];
  const isUpdatingSame = entry?.status === stagedStatus;

  const triggerLabelNode = inLibrary ? (
    <>
      <Check size={variant === 'hero' ? 16 : 13} strokeWidth={2.7} />
      <span className="library-status-trigger__text">
        {statusMeta ? (variant === 'card' ? statusMeta.pillLabel : statusMeta.label) : 'Saved'}
      </span>
    </>
  ) : (
    <>
      <Plus size={variant === 'hero' ? 20 : 15} strokeWidth={2.3} />
      {label && <span>{label}</span>}
    </>
  );

  return (
    <GlassDropdownMenu frosted tempo="quick" open={open} onOpenChange={handleOpenChange}>
      {variant === 'hero' ? (
        <GlassDropdownMenuTrigger asChild>
          <CrystalGlassButton
            ref={btnRef}
            variant="clear"
            size={inLibrary ? 'lg' : 'icon'}
            transparency={0.18}
            blur={18}
            pull={true}
            className={`${triggerClass} ${!inLibrary ? 'spot-hero-circle !w-[38px] !h-[38px] !min-w-[38px] !max-w-[38px] md:!w-[46px] md:!h-[46px] md:!min-w-[46px] md:!max-w-[46px] !px-0' : 'spot-hero-circle has-status-pill !h-[38px] !px-3.5 md:!h-[46px] md:!px-5'}`}
            aria-label={inLibrary ? `In library: ${statusMeta?.label ?? 'Saved'}` : 'Add to library list'}
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            {triggerLabelNode}
          </CrystalGlassButton>
        </GlassDropdownMenuTrigger>
      ) : variant === 'inline' ? (
        <GlassDropdownMenuTrigger asChild>
          <CrystalGlassButton
            ref={btnRef}
            variant="clear"
            transparency={0.16}
            blur={18}
            className={triggerClass}
            aria-label={inLibrary ? `In library: ${statusMeta?.label ?? 'Saved'}` : 'Add to library list'}
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            {triggerLabelNode}
          </CrystalGlassButton>
        </GlassDropdownMenuTrigger>
      ) : (
        <GlassDropdownMenuTrigger asChild>
          <button
            ref={btnRef}
            type="button"
            className={triggerClass}
            aria-label={inLibrary ? `In library: ${statusMeta?.label ?? 'Saved'}` : 'Add to library list'}
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            {triggerLabelNode}
          </button>
        </GlassDropdownMenuTrigger>
      )}

      <GlassDropdownMenuContent
        side="bottom"
        align="start"
        sideOffset={10}
        collisionPadding={16}
        className="library-status-picker !p-2"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <div ref={panelRef} className="flex flex-col gap-0.5">
          <div className="library-status-header">Choose category</div>
          {STATUS_OPTIONS.map((opt) => {
            const isSelected = stagedStatus === opt.value;
            const isSaved = entry?.status === opt.value;
            const StatusIcon = opt.Icon;
            return (
              <GlassDropdownMenuItem
                key={opt.value}
                className={`library-status-option ${isSelected ? 'selected' : ''}`}
                onSelect={(e) => {
                  e.preventDefault();
                  clearAutoCloseTimer();
                  setStagedStatus(opt.value);
                  setSaveResetKey((k) => k + 1);
                }}
              >
                <StatusIcon size={14} className="shrink-0 opacity-85" />
                <span className="flex-1">{opt.label}</span>
                {isSaved ? (
                  <Check size={14} className="library-status-check" />
                ) : isSelected ? (
                  <span className="library-status-staged-dot" aria-hidden="true" />
                ) : null}
              </GlassDropdownMenuItem>
            );
          })}

          <div className="library-status-commit-wrap">
            <GlassActionButton
              resetKey={`${routeId}:${stagedStatus}:${saveResetKey}`}
              size="md"
              material="tinted"
              icon={<Plus />}
              className="library-status-glass-btn w-full justify-between bg-[#0a6cff] text-white"
              pendingLabel="Saving"
              successLabel="Saved"
              errorLabel="Retry"
              sweep={false}
              onAction={async () => {
                clearAutoCloseTimer();
                const triggerEl = btnRef.current;
                if (triggerEl) {
                  delete triggerEl.dataset.lgCrystalPulse;
                  void triggerEl.offsetWidth;
                  triggerEl.dataset.lgCrystalPulse = 'true';
                  if (pulseTimerRef.current !== null) {
                    window.clearTimeout(pulseTimerRef.current);
                  }
                  pulseTimerRef.current = window.setTimeout(() => {
                    delete triggerEl.dataset.lgCrystalPulse;
                    pulseTimerRef.current = null;
                  }, 680);
                }
                triggerLiquidShockwave(triggerEl ?? panelRef.current, '255, 255, 255');
                await commitAnimeStatus(routeId, stagedStatus, anime);
                closeTimerRef.current = window.setTimeout(() => {
                  setOpen(false);
                  setCreatingFolder(false);
                }, 1050);
              }}
            >
              {isUpdatingSame ? `Save ${stagedOpt.label}` : `Save to ${stagedOpt.label}`}
            </GlassActionButton>
          </div>

          {library.folders.length > 0 && <GlassDropdownMenuSeparator />}
          {library.folders.map((folder) => {
            const inFolder =
              folder.itemIds.includes(routeId) ||
              (entry ? folder.itemIds.includes(entry.routeId) : false);
            return (
              <GlassDropdownMenuItem
                key={folder.id}
                className={`library-status-option ${inFolder ? 'selected' : ''}`}
                onSelect={(e) => {
                  e.preventDefault();
                  toggleAnimeInFolder(folder.id, routeId);
                }}
              >
                <span className="flex-1 truncate">{folder.name}</span>
                {inFolder && <Check size={14} className="library-status-check" />}
              </GlassDropdownMenuItem>
            );
          })}

          <GlassDropdownMenuSeparator />
          {creatingFolder ? (
            <form
              className="library-status-new"
              onSubmit={handleCreateFolder}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <input
                type="text"
                className="library-status-new__input"
                placeholder="Folder name..."
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                autoFocus
              />
              <button type="submit" className="library-status-new__go">
                Add
              </button>
            </form>
          ) : (
            <GlassDropdownMenuItem
              className="library-status-option"
              onSelect={(e) => {
                e.preventDefault();
                setCreatingFolder(true);
              }}
            >
              <FolderPlus size={14} />
              <span>Create folder</span>
            </GlassDropdownMenuItem>
          )}

          {inLibrary && (
            <>
              <GlassDropdownMenuSeparator />
              <GlassDropdownMenuItem
                destructive
                className="library-status-option remove"
                onSelect={() => {
                  removeAnimeFromLibrary(routeId, anime);
                }}
              >
                <Trash2 size={14} />
                <span>Remove from list</span>
              </GlassDropdownMenuItem>
            </>
          )}
        </div>
      </GlassDropdownMenuContent>
    </GlassDropdownMenu>
  );
};
