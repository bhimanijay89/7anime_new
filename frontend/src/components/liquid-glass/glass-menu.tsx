'use client'

// GlassMenu — Single-layer Clear Liquid Glass menu whose trigger renders directly
// via CrystalGlassButton (zero black WebGL canvas) and pours cleanly downward below .sitebar.

import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
  type MenuProps,
  type MenuRadioGroupProps,
  type MenuSubProps,
} from '@ui-sdk/react/menu'
import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ComponentProps,
  type MutableRefObject,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react'

import type { GlassTempo } from './engine'
import { CrystalGlassButton, type CrystalGlassVariant } from './glass-button'

export type GlassMenuProps = MenuProps & {
  /** `quick` (default): opens and folds back smoothly on a responsive spring. */
  tempo?: GlassTempo
}

export type GlassMenuTriggerProps = {
  children?: ReactNode
  asChild?: boolean
  variant?: CrystalGlassVariant
  transparency?: number
  blur?: number
  tintColor?: string
  className?: string
} & Omit<ComponentProps<typeof MenuTrigger>, 'children' | 'className' | 'render'>

export type GlassMenuContentProps = {
  children?: ReactNode
  className?: string
  scrollMode?: 'compact' | 'full'
} & Omit<ComponentProps<typeof MenuContent>, 'children' | 'className' | 'render'>

export type GlassMenuItemProps = {
  className?: string
} & Omit<ComponentProps<typeof MenuItem>, 'className' | 'render'>

export type GlassMenuRadioGroupProps<T extends string = string> = {
  children?: ReactNode
  className?: string
} & Omit<MenuRadioGroupProps<T>, 'className' | 'render'>

export type GlassMenuRadioItemProps = {
  children?: ReactNode
  className?: string
} & Omit<ComponentProps<typeof MenuRadioItem>, 'children' | 'className' | 'render'>

export type GlassMenuSubTriggerProps = {
  children?: ReactNode
  className?: string
} & Omit<ComponentProps<typeof MenuSubTrigger>, 'children' | 'className' | 'render'>

export type GlassMenuSubContentProps = {
  children?: ReactNode
  className?: string
} & Omit<ComponentProps<typeof MenuSubContent>, 'children' | 'className' | 'render'>

type GlassMenuMorphState = {
  triggerRef: MutableRefObject<HTMLButtonElement | null>
  tempo: GlassTempo
}

const GlassMenuMorphContext = createContext<GlassMenuMorphState | null>(null)

function assignRef<T>(target: Ref<T> | undefined, value: T | null) {
  if (!target) return
  if (typeof target === 'function') {
    target(value)
  } else {
    ;(target as MutableRefObject<T | null>).current = value
  }
}

export function GlassMenu({ children, tempo = 'quick', ...options }: GlassMenuProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  return (
    <Menu {...options}>
      <GlassMenuMorphContext.Provider value={{ triggerRef, tempo }}>{children}</GlassMenuMorphContext.Provider>
    </Menu>
  )
}

export function GlassMenuTrigger({
  children,
  asChild = false,
  variant = 'clear',
  transparency = 0.18,
  blur = 18,
  tintColor,
  className = '',
  ref: forwardedRef,
  ...rest
}: GlassMenuTriggerProps) {
  const morphCtx = useContext(GlassMenuMorphContext)
  const setTriggerRef = useCallback(
    (node: HTMLButtonElement | null) => {
      if (morphCtx) morphCtx.triggerRef.current = node
      assignRef(forwardedRef as Ref<HTMLButtonElement> | undefined, node)
    },
    [morphCtx, forwardedRef]
  )

  if (asChild) {
    return <MenuTrigger ref={setTriggerRef} render={Children.only(children) as ReactElement} {...rest} />
  }
  return (
    <MenuTrigger
      ref={setTriggerRef}
      render={
        <CrystalGlassButton
          variant={variant}
          transparency={transparency}
          blur={blur}
          tintColor={tintColor}
          pull={true}
          className={`lg-menu-trigger inline-flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-full px-0 text-white outline-none select-none focus-visible:ring-2 focus-visible:ring-[#3291FF] disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-5 [&_svg]:shrink-0 ${className}`.trim()}
        >
          {children}
        </CrystalGlassButton>
      }
      {...rest}
    />
  )
}

export function GlassMenuContent({
  children,
  className = '',
  side = 'bottom',
  align = 'end',
  sideOffset = 14,
  collisionPadding = 16,
  scrollMode = 'full',
  ref: forwardedRef,
  ...rest
}: GlassMenuContentProps) {
  const morphCtx = useContext(GlassMenuMorphContext)
  const localContentRef = useRef<HTMLDivElement | null>(null)

  const setContentRef = useCallback(
    (node: HTMLDivElement | null) => {
      localContentRef.current = node
      assignRef(forwardedRef as Ref<HTMLDivElement> | undefined, node)
    },
    [forwardedRef]
  )

  useLayoutEffect(() => {
    const el = localContentRef.current
    const triggerEl = morphCtx?.triggerRef.current
    if (!el || !triggerEl) return
    const updateOrigin = () => {
      const triggerRect = triggerEl.getBoundingClientRect()
      const panelRect = el.getBoundingClientRect()
      if (panelRect.width <= 0 || triggerRect.width <= 0) return
      const originX = triggerRect.left + triggerRect.width / 2 - panelRect.left
      const isAbove = panelRect.bottom <= triggerRect.top + 4
      const originY = isAbove ? triggerRect.top - panelRect.top : triggerRect.bottom - panelRect.top
      el.style.setProperty('--lg-pour-origin-x', `${originX.toFixed(1)}px`)
      el.style.setProperty('--lg-pour-origin-y', `${originY.toFixed(1)}px`)
    }
    updateOrigin()
    const rafId = window.requestAnimationFrame(updateOrigin)
    return () => window.cancelAnimationFrame(rafId)
  })

  return (
    <MenuContent
      ref={setContentRef}
      data-glass-popup=""
      data-glass-skip=""
      data-glass-off=""
      data-lg-frosted="true"
      data-lg-single-menu="true"
      data-glass-tempo={morphCtx?.tempo ?? 'quick'}
      side={side}
      align={align}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={`group/glass lg-dropdown-surface lg-single-glass-menu min-w-48 rounded-3xl p-1.5 text-[14.5px] text-white outline-none ${className}`}
      {...rest}
    >
      <div data-glass-list="" data-scroll-mode={scrollMode} className="lg-menu-scroll relative z-[2] flex flex-col">
        {Children.toArray(children).map((child, i) =>
          isValidElement<{ style?: CSSProperties }>(child)
            ? cloneElement(child, { style: { '--lg-item-i': i, ...child.props.style } as CSSProperties })
            : child
        )}
      </div>
    </MenuContent>
  )
}

export function GlassMenuItem({ className = '', ...rest }: GlassMenuItemProps) {
  return (
    <MenuItem
      className={`relative flex h-10 cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 font-medium whitespace-nowrap text-white outline-none select-none data-[disabled]:cursor-not-allowed data-[highlighted]:bg-white/14 data-[destructive]:text-red-400 [&_svg]:size-4 [&_svg]:shrink-0 ${className}`}
      {...rest}
    />
  )
}

export function GlassMenuGroup({ className = '', ...props }: ComponentProps<typeof MenuGroup>) {
  return <MenuGroup className={`flex flex-col ${className}`} {...props} />
}

export function GlassMenuGroupLabel({ className = '', ...props }: ComponentProps<typeof MenuGroupLabel>) {
  return (
    <MenuGroupLabel
      className={`px-3.5 pt-2 pb-1 text-[10.5px] font-bold tracking-[0.09em] text-white/45 uppercase ${className}`}
      {...props}
    />
  )
}

export function GlassMenuSeparator({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return <MenuSeparator style={style} className={`mx-3.5 my-1 h-px shrink-0 bg-white/15 ${className}`} />
}

export function GlassMenuSub({ children, ...props }: MenuSubProps) {
  return <MenuSub {...props}>{children}</MenuSub>
}

export function GlassMenuSubTrigger({ className = '', children, ...rest }: GlassMenuSubTriggerProps) {
  return (
    <MenuSubTrigger
      className={`relative flex h-10 cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 font-medium whitespace-nowrap text-white outline-none select-none data-[disabled]:cursor-not-allowed data-[highlighted]:bg-white/14 [&_svg]:size-4 [&_svg]:shrink-0 ${className}`}
      {...rest}
    >
      {children}
    </MenuSubTrigger>
  )
}

export function GlassMenuSubContent({
  children,
  className = '',
  side = 'left',
  align = 'start',
  sideOffset = 10,
  collisionPadding = 16,
  ...rest
}: GlassMenuSubContentProps) {
  return (
    <MenuSubContent
      data-glass-popup=""
      data-glass-off=""
      data-lg-frosted="true"
      side={side}
      align={align}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={`lg-single-glass-menu lg-menu-subcontent min-w-[240px] rounded-3xl p-1.5 text-[14px] text-white outline-none ${className}`}
      {...rest}
    >
      <div data-glass-list="" data-scroll-mode="compact" className="lg-menu-scroll relative z-[2] flex flex-col">
        {children}
      </div>
    </MenuSubContent>
  )
}

export function GlassMenuRadioGroup<T extends string = string>({
  children,
  className = '',
  ...props
}: GlassMenuRadioGroupProps<T>) {
  return (
    <MenuRadioGroup className={`flex flex-col ${className}`} {...props}>
      {children}
    </MenuRadioGroup>
  )
}

export function GlassMenuRadioItem({ className = '', children, ...rest }: GlassMenuRadioItemProps) {
  return (
    <MenuRadioItem
      className={`relative flex h-10 cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 font-medium whitespace-nowrap text-white outline-none select-none data-[disabled]:cursor-not-allowed data-[highlighted]:bg-white/14 [&_svg]:size-4 [&_svg]:shrink-0 ${className}`}
      {...rest}
    >
      {children}
    </MenuRadioItem>
  )
}

export default GlassMenu
