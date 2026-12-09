export type FontChoiceId = 'jakarta' | 'grotesk' | 'sora' | 'jp' | 'mono';

export interface FontOption {
  id: FontChoiceId;
  label: string;
  description: string;
  fontFamily: string;
  googleHref: string;
}

export const FONT_STORAGE_KEY = '7anime:font:v1';
const FONT_LINK_ID = 'sevenanime-dynamic-font-css';

export const FONT_OPTIONS: readonly FontOption[] = [
  {
    id: 'jakarta',
    label: 'Plus Jakarta Sans / Inter',
    description: 'Clean geometric UI (Default)',
    fontFamily:
      "'Plus Jakarta Sans', 'Inter', 'Geist Variable', 'Geist', system-ui, -apple-system, sans-serif",
    googleHref:
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap',
  },
  {
    id: 'grotesk',
    label: 'Space Grotesk / Outfit',
    description: 'Sculpted display & studio curves',
    fontFamily:
      "'Space Grotesk', 'Outfit', 'Geist Variable', system-ui, -apple-system, sans-serif",
    googleHref:
      'https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap',
  },
  {
    id: 'sora',
    label: 'Sora / Poppins',
    description: 'Soft modern crystal clarity',
    fontFamily:
      "'Sora', 'Poppins', 'Geist Variable', system-ui, -apple-system, sans-serif",
    googleHref:
      'https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&family=Sora:wght@500;600;700;800&display=swap',
  },
  {
    id: 'jp',
    label: 'Zen Kaku Gothic New / Noto Sans JP',
    description: 'Crisp anime editorial typography',
    fontFamily:
      "'Zen Kaku Gothic New', 'Noto Sans JP', 'Geist Variable', system-ui, sans-serif",
    googleHref:
      'https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700&family=Zen+Kaku+Gothic+New:wght@500;700;900&display=swap',
  },
  {
    id: 'mono',
    label: 'JetBrains Mono',
    description: 'Precision technical terminal',
    fontFamily:
      "'JetBrains Mono', 'Geist Variable', ui-monospace, SFMono-Regular, monospace",
    googleHref:
      'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&display=swap',
  },
];

export function isFontChoiceId(value: unknown): value is FontChoiceId {
  return FONT_OPTIONS.some((opt) => opt.id === value);
}

export function getSavedFontChoice(): FontChoiceId {
  try {
    const raw = localStorage.getItem(FONT_STORAGE_KEY);
    if (isFontChoiceId(raw)) return raw;
  } catch {
    // Ignore restricted storage access
  }
  return 'jakarta';
}

export function getFontOption(id: FontChoiceId): FontOption {
  return FONT_OPTIONS.find((opt) => opt.id === id) ?? FONT_OPTIONS[0];
}

function ensureGoogleFontStylesheet(href: string): void {
  if (typeof document === 'undefined' || !document.head) return;
  let link = document.getElementById(FONT_LINK_ID) as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.id = FONT_LINK_ID;
    link.rel = 'stylesheet';
    link.media = 'all';
    document.head.appendChild(link);
  }
  if (link.href !== href) {
    link.href = href;
  }
}

export function applyFontPreference(id: FontChoiceId, persist = true): FontOption {
  const option = getFontOption(id);
  if (persist) {
    try {
      localStorage.setItem(FONT_STORAGE_KEY, option.id);
    } catch {
      // Ignore restricted storage access
    }
  }
  if (typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--font-sans', option.fontFamily);
    document.documentElement.setAttribute('data-font', option.id);
    ensureGoogleFontStylesheet(option.googleHref);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('7anime:font-change', { detail: option.id }));
  }
  return option;
}
