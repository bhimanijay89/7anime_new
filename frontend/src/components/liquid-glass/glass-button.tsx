'use client'

// CrystalGlassButton (exported as both CrystalGlassButton and GlassButton) —
// Pure GPU-composited Clear Liquid Glass button system inspired by E:\liquid-glass-main's
// spring physics (cubic-bezier(0.22, 1, 0.36, 1) hover lift + scale(0.95) elastic press)
// and optical specular edge refraction, with zero black WebGL canvas fill over dark hero scrims.

import { Button } from '@ui-sdk/react/button'
import {
  Children,
  cloneElement,
  useEffect,
  useRef,
  type CSSProperties,
  type ComponentProps,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react'

import type { GlassTempo } from './engine'
import { GlassSwap, type GlassMaterial, type GlassOptics } from './glass-layer'

export type CrystalGlassVariant = 'clear' | 'frosted' | 'tinted' | 'accent'
export type CrystalGlassSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'icon'

export type GlassButtonSize = CrystalGlassSize

export type CrystalGlassButtonProps = {
  children?: ReactNode
  /** Visual glass preset (`clear`, `frosted`, `tinted`, `accent`). Defaults to `'clear'` (or `'tinted'` when `material="tinted"`). */
  variant?: CrystalGlassVariant
  /** Legacy alias preserved for compatibility (`clear` | `tinted`). */
  material?: GlassMaterial
  /** Button size preset (`xs`, `sm`, `md`, `lg`, `xl`, `icon`). */
  size?: CrystalGlassSize
  /** Glass background transparency alpha (`0` to `1`), maps to `--lg-btn-alpha` (default `0.18`). */
  transparency?: number
  /** Legacy alias for `transparency` (`0` to `1`). */
  tint?: number
  /** Custom tint color (`#rrggbb`, `#rgb`, `rgb(...)`, or `r, g, b`), maps to `--lg-btn-tint` / `--lg-btn-tint-rgb`. */
  tintColor?: string
  /** Backdrop blur radius in px (default `18`), maps to `--lg-btn-blur`. */
  blur?: number
  /** Optional icon element rendered at `iconPosition`. */
  icon?: ReactNode
  iconPosition?: 'start' | 'end'
  /** Enables elastic hover/press micro-interaction physics (`true` by default). */
  pull?: boolean
  /** Render onto single child element (e.g. `<Link>`) instead of `<button>`. */
  asChild?: boolean
  /** Preserved for API compatibility with WebGL optics callers. */
  optics?: GlassOptics
  tempo?: GlassTempo
  className?: string
  style?: CSSProperties
} & Omit<ComponentProps<typeof Button>, 'children' | 'className' | 'render' | 'style'>

export type GlassButtonProps = CrystalGlassButtonProps

const SIZE_CLASSES: Record<CrystalGlassSize, string> = {
  xs: 'h-7 gap-1 px-3 text-xs [&_svg]:size-3',
  sm: 'h-8 gap-1.5 px-4 text-[13px] [&_svg]:size-3.5',
  md: 'h-10 gap-2 px-5 text-sm [&_svg]:size-4',
  lg: 'h-12 gap-2 px-6 text-[15px] [&_svg]:size-[18px]',
  xl: 'h-14 gap-2.5 px-8 text-[17px] [&_svg]:size-5',
  icon: 'h-10 w-10 gap-0 px-0 [&_svg]:size-[18px]',
}

const DEFAULT_ALPHA_BY_VARIANT: Record<CrystalGlassVariant, number> = {
  clear: 0.18,
  frosted: 0.24,
  tinted: 0.26,
  accent: 0.3,
}

const DEFAULT_BLUR_BY_VARIANT: Record<CrystalGlassVariant, number> = {
  clear: 18,
  frosted: 24,
  tinted: 18,
  accent: 20,
}

function parseColorToRgbTriplet(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null
  const clean = raw.trim()
  if (/^\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}$/.test(clean)) {
    return clean
  }
  const rgbMatch = clean.match(/^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i)
  if (rgbMatch) {
    return `${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}`
  }
  const hex = clean.replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    const r = parseInt(hex[0] + hex[0], 16)
    const g = parseInt(hex[1] + hex[1], 16)
    const b = parseInt(hex[2] + hex[2], 16)
    return `${r}, ${g}, ${b}`
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    const r = parseInt(hex.slice(0, 2), 16)
    const g = parseInt(hex.slice(2, 4), 16)
    const b = parseInt(hex.slice(4, 6), 16)
    return `${r}, ${g}, ${b}`
  }
  return null
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.18
  return Math.max(0, Math.min(0.85, value))
}

export function CrystalGlassButton({
  children,
  variant,
  material = 'clear',
  size = 'md',
  transparency,
  tint,
  tintColor,
  blur,
  icon,
  iconPosition = 'end',
  pull = true,
  asChild = false,
  optics: _optics,
  tempo,
  className = '',
  style,
  type = 'button',
  ...rest
}: CrystalGlassButtonProps) {
  const resolvedVariant: CrystalGlassVariant = variant ?? (material === 'tinted' ? 'tinted' : 'clear')
  const rawAlpha = transparency ?? tint ?? DEFAULT_ALPHA_BY_VARIANT[resolvedVariant]
  const resolvedAlpha = clamp01(rawAlpha)
  const resolvedBlur = Number.isFinite(blur) ? Math.max(0, Number(blur)) : DEFAULT_BLUR_BY_VARIANT[resolvedVariant]
  const defaultTintRgb = resolvedVariant === 'accent' ? '178, 156, 224' : '255, 255, 255'
  const resolvedRgb = parseColorToRgbTriplet(tintColor) ?? defaultTintRgb

  const ownClassName = asChild
    ? `${(Children.only(children) as ReactElement<{ className?: string }>).props.className ?? ''} ${className}`
    : className
  const corners = /(^|\s)!?rounded-/.test(ownClassName) ? '' : 'rounded-full'

  const classes = [
    'lg-crystal-btn',
    `lg-crystal-btn--${resolvedVariant}`,
    size === 'icon' ? 'lg-crystal-btn--icon' : '',
    pull ? 'lg-crystal-btn--pull' : '',
    'inline-flex shrink-0 cursor-pointer items-center justify-center font-semibold whitespace-nowrap select-none outline-none focus-visible:ring-2 focus-visible:ring-[#3291FF] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:opacity-40 [&_svg]:shrink-0',
    corners,
    SIZE_CLASSES[size],
  ]
    .filter(Boolean)
    .join(' ')

  const glassStyle = {
    '--lg-btn-alpha': String(resolvedAlpha),
    '--lg-btn-blur': `${resolvedBlur}px`,
    '--lg-btn-tint-rgb': resolvedRgb,
    '--lg-btn-tint': tintColor || `rgb(${resolvedRgb})`,
    ...style,
  } as CSSProperties

  const {
    onPointerDown: restOnPointerDown,
    onPointerUp: restOnPointerUp,
    onPointerCancel: restOnPointerCancel,
    onPointerMove: restOnPointerMove,
    onPointerLeave: restOnPointerLeave,
    ...buttonRest
  } = rest

  const dragCleanupRef = useRef<(() => void) | null>(null)
  const reboundTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
      dragCleanupRef.current = null
      if (reboundTimerRef.current !== null) {
        window.clearTimeout(reboundTimerRef.current)
        reboundTimerRef.current = null
      }
    }
  }, [])

  const updatePointerCausticAt = (el: HTMLElement, clientX: number, clientY: number) => {
    const rect = el.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      const px = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100))
      const py = Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100))
      el.style.setProperty('--lg-ptr-x', `${px.toFixed(1)}%`)
      el.style.setProperty('--lg-ptr-y', `${py.toFixed(1)}%`)
    }
  }

  const updatePointerCaustic = (e: PointerEvent<HTMLElement>) => {
    updatePointerCausticAt(e.currentTarget, e.clientX, e.clientY)
  }

  const resetPointerCaustic = (e: PointerEvent<HTMLElement>) => {
    const el = e.currentTarget
    el.style.setProperty('--lg-ptr-x', '50%')
    el.style.setProperty('--lg-ptr-y', '50%')
  }

  const startElasticPull = (e: PointerEvent<HTMLElement>) => {
    const el = e.currentTarget
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return
    updatePointerCausticAt(el, e.clientX, e.clientY)
    if (reboundTimerRef.current !== null) {
      window.clearTimeout(reboundTimerRef.current)
      reboundTimerRef.current = null
    }
    delete el.dataset.lgRebound
    el.dataset.lgPressed = 'true'
    dragCleanupRef.current?.()

    const startX = e.clientX
    const startY = e.clientY
    const pointerId = e.pointerId

    const releasePull = () => {
      delete el.dataset.lgPressed
      el.style.setProperty('--lg-pull-x', '0px')
      el.style.setProperty('--lg-pull-y', '0px')
      el.style.setProperty('--lg-pull-sx', '1')
      el.style.setProperty('--lg-pull-sy', '1')
      el.dataset.lgRebound = 'true'
      reboundTimerRef.current = window.setTimeout(() => {
        delete el.dataset.lgRebound
        reboundTimerRef.current = null
      }, 380)
      dragCleanupRef.current?.()
      dragCleanupRef.current = null
    }

    const onWindowMove = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      updatePointerCausticAt(el, ev.clientX, ev.clientY)
      if (!pull) return
      const pullX = Math.max(-6, Math.min(6, (ev.clientX - startX) * 0.28))
      const pullY = Math.max(-6, Math.min(6, (ev.clientY - startY) * 0.28))
      const stretchX = Math.max(
        0.97,
        Math.min(1.03, 1 + (Math.abs(pullX) / 6) * 0.03 - (Math.abs(pullY) / 6) * 0.015)
      )
      const stretchY = Math.max(
        0.97,
        Math.min(1.03, 1 + (Math.abs(pullY) / 6) * 0.03 - (Math.abs(pullX) / 6) * 0.015)
      )
      el.style.setProperty('--lg-pull-x', `${pullX.toFixed(2)}px`)
      el.style.setProperty('--lg-pull-y', `${pullY.toFixed(2)}px`)
      el.style.setProperty('--lg-pull-sx', stretchX.toFixed(4))
      el.style.setProperty('--lg-pull-sy', stretchY.toFixed(4))
    }

    const onWindowEnd = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      releasePull()
    }

    window.addEventListener('pointermove', onWindowMove, { passive: true })
    window.addEventListener('pointerup', onWindowEnd, { passive: true })
    window.addEventListener('pointercancel', onWindowEnd, { passive: true })
    dragCleanupRef.current = () => {
      window.removeEventListener('pointermove', onWindowMove)
      window.removeEventListener('pointerup', onWindowEnd)
      window.removeEventListener('pointercancel', onWindowEnd)
    }
  }

  const renderInner = (label: ReactNode) => (
    <>
      {icon && iconPosition === 'start' && <GlassSwap>{icon}</GlassSwap>}
      <GlassSwap>{label}</GlassSwap>
      {icon && iconPosition === 'end' && <GlassSwap>{icon}</GlassSwap>}
    </>
  )

  if (asChild) {
    const child = Children.only(children) as ReactElement<{
      className?: string
      children?: ReactNode
      style?: CSSProperties
      onPointerDown?: (e: PointerEvent<HTMLElement>) => void
      onPointerUp?: (e: PointerEvent<HTMLElement>) => void
      onPointerCancel?: (e: PointerEvent<HTMLElement>) => void
      onPointerMove?: (e: PointerEvent<HTMLElement>) => void
      onPointerLeave?: (e: PointerEvent<HTMLElement>) => void
    }>
    const handleChildPointerDown = (e: PointerEvent<HTMLElement>) => {
      startElasticPull(e)
      child.props.onPointerDown?.(e)
      restOnPointerDown?.(e as PointerEvent<HTMLButtonElement>)
    }
    const handleChildPointerMove = (e: PointerEvent<HTMLElement>) => {
      updatePointerCaustic(e)
      child.props.onPointerMove?.(e)
      restOnPointerMove?.(e as PointerEvent<HTMLButtonElement>)
    }
    const handleChildPointerLeave = (e: PointerEvent<HTMLElement>) => {
      resetPointerCaustic(e)
      child.props.onPointerLeave?.(e)
      restOnPointerLeave?.(e as PointerEvent<HTMLButtonElement>)
    }
    const handleChildPointerUp = (e: PointerEvent<HTMLElement>) => {
      child.props.onPointerUp?.(e)
      restOnPointerUp?.(e as PointerEvent<HTMLButtonElement>)
    }
    const handleChildPointerCancel = (e: PointerEvent<HTMLElement>) => {
      child.props.onPointerCancel?.(e)
      restOnPointerCancel?.(e as PointerEvent<HTMLButtonElement>)
    }
    return cloneElement(
      child,
      {
        ...buttonRest,
        'data-glass-crystal': resolvedVariant,
        'data-glass-tempo': tempo,
        className: `${classes} ${child.props.className ?? ''} ${className}`.trim(),
        style: { ...glassStyle, ...child.props.style },
        onPointerDown: handleChildPointerDown,
        onPointerUp: handleChildPointerUp,
        onPointerCancel: handleChildPointerCancel,
        onPointerMove: handleChildPointerMove,
        onPointerLeave: handleChildPointerLeave,
      } as Record<string, unknown>,
      renderInner(child.props.children)
    )
  }

  const handleButtonPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    startElasticPull(e)
    restOnPointerDown?.(e)
  }

  const handleButtonPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    updatePointerCaustic(e)
    restOnPointerMove?.(e)
  }

  const handleButtonPointerLeave = (e: PointerEvent<HTMLButtonElement>) => {
    resetPointerCaustic(e)
    restOnPointerLeave?.(e)
  }

  return (
    <Button
      data-glass-crystal={resolvedVariant}
      data-glass-tempo={tempo}
      type={type}
      className={`${classes} ${className}`.trim()}
      style={glassStyle}
      onPointerDown={handleButtonPointerDown}
      onPointerUp={restOnPointerUp}
      onPointerCancel={restOnPointerCancel}
      onPointerMove={handleButtonPointerMove}
      onPointerLeave={handleButtonPointerLeave}
      {...buttonRest}
    >
      {renderInner(children)}
    </Button>
  )
}

export const GlassButton = CrystalGlassButton
export default CrystalGlassButton
