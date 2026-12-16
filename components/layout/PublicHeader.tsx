// components/layout/PublicHeader.tsx
'use client'

import Link from '@/components/navigation/IntentLink'
import { usePathname } from 'next/navigation'
import { useEffect, useId, useRef, useState } from 'react'
import GridexLogo from '@/components/brand/GridexLogo'
import LogoutForm from '@/components/account/LogoutForm'

function hasBrowserSessionCookie(): boolean {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!supabaseUrl) return false

  let cookieName: string
  try {
    const projectRef = new URL(supabaseUrl).hostname.split('.')[0]
    cookieName = `sb-${projectRef}-auth-token`
  } catch {
    return false
  }

  // Supabase SSR stores the session in the base cookie or splits it into chunks.
  return document.cookie.split(';').some((cookie) => {
    const entry = cookie.trimStart()
    return entry.startsWith(`${cookieName}=`) || entry.startsWith(`${cookieName}.0=`)
  })
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@')
  if (!local || !domain) return 'verifierat konto'
  const visibleLocal = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2)
  return `${visibleLocal}${'*'.repeat(Math.min(5, Math.max(2, local.length - visibleLocal.length)))}@${domain}`
}

const navigationMenus = [
  {
    id: 'charging',
    label: 'Laddabonnemang',
    links: [
      { href: '/foretag/flottladdning', label: 'Företag' },
      { href: '/laddning', label: 'Privat' },
    ],
  },
  {
    id: 'support',
    label: 'Kundservice',
    links: [
      { href: '/kundservice', label: 'Kontakta oss' },
      { href: '/elpriser', label: 'Priser' },
      { href: '/guider', label: 'Guider' },
      { href: '/vanliga-fragor', label: 'Vanliga frågor' },
      { href: '/elpriser/elpris-idag', label: 'Elpris idag' },
    ],
  },
] as const

type MenuId = typeof navigationMenus[number]['id']

function NavLink({
  href,
  label,
  pathname,
  onClick,
  panel = false,
}: {
  href: string
  label: string
  pathname: string
  onClick?: () => void
  panel?: boolean
}) {
  const active = pathname === href

  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={[
        'min-h-11 items-center font-medium transition-colors duration-200',
        panel
          ? 'flex rounded-lg px-3 text-sm hover:bg-white/5'
          : 'inline-flex min-w-11 justify-center whitespace-nowrap text-xs underline-offset-8 hover:underline sm:text-sm',
        active ? 'text-[var(--gx-accent)]' : 'text-[var(--gx-text-muted)] hover:text-[var(--gx-text)]',
      ].join(' ')}
    >
      {label}
    </Link>
  )
}

type PublicHeaderProps = {
  authenticatedEmail?: string | null
  resolveAuthClientSide?: boolean
}

export default function PublicHeader({
  authenticatedEmail = null,
  resolveAuthClientSide = false,
}: PublicHeaderProps) {
  const [openMenu, setOpenMenu] = useState<MenuId | null>(null)
  const [sessionEmail, setSessionEmail] = useState<string | null>(authenticatedEmail)
  const pathname = usePathname()
  const navigationId = useId()
  const menuButton = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!openMenu) return
    const trigger = menuButton.current

    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !trigger?.parentElement?.contains(event.target)) setOpenMenu(null)
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      setOpenMenu(null)
      trigger?.focus()
    }

    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [openMenu])

  useEffect(() => {
    if (!resolveAuthClientSide || authenticatedEmail || !hasBrowserSessionCookie()) return

    const controller = new AbortController()

    void fetch('/api/auth/public-session', {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return null
        const payload = (await response.json()) as {
          authenticatedEmail?: string | null
        }
        return payload.authenticatedEmail ?? null
      })
      .then((email) => {
        if (!controller.signal.aborted) setSessionEmail(email)
      })
      .catch(() => {
        if (!controller.signal.aborted) setSessionEmail(null)
      })

    return () => controller.abort()
  }, [authenticatedEmail, resolveAuthClientSide])

  const isAuthenticated = Boolean(sessionEmail)
  const maskedEmail = sessionEmail ? maskEmail(sessionEmail) : null
  const showCheckoutSessionNotice = isAuthenticated && pathname === '/teckna-avtal'

  const closeMenu = () => setOpenMenu(null)
  const accountActions = isAuthenticated ? (
    <>
      <div className="hidden max-w-40 truncate text-xs text-[var(--gx-text-subtle)] xl:block" title="Du är inloggad">
        <span className="sr-only">Inloggad som </span>
        {maskedEmail}
      </div>
      <Link
        href="/mina-sidor"
        className="inline-flex min-h-11 items-center whitespace-nowrap text-sm font-medium text-[var(--gx-text-muted)] hover:text-[var(--gx-text)]"
        onClick={closeMenu}
      >
        Mina sidor
      </Link>
      <LogoutForm redirectTo="/" variant="ghost" className="shrink-0 whitespace-nowrap [&_button]:min-h-11" />
    </>
  ) : (
    <Link
      href="/login"
      className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg border border-white/40 bg-[var(--gx-surface-raised)] px-4 text-sm font-semibold text-[var(--gx-text)] hover:bg-white/5"
      onClick={closeMenu}
    >
      Logga in
    </Link>
  )

  return (
    <header className="sticky top-0 z-50 border-b border-[var(--gx-border)] bg-[var(--gx-canvas)]/95 backdrop-blur-md">
      <div className="mx-auto grid max-w-6xl grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 px-2 pt-1 sm:px-6 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:gap-x-6 lg:py-2">
        <Link href="/" className="flex w-fit shrink-0 items-center" aria-label="Gridex startsida" onClick={closeMenu}>
          <GridexLogo className="h-11 w-auto max-w-none lg:h-[68px]" inverted priority />
        </Link>

        <div className="flex items-center justify-end gap-3 lg:hidden">
          {accountActions}
        </div>

        <nav className="relative col-span-2 min-w-0 lg:col-span-1" aria-label="Huvudnavigation">
          <ul className="flex items-center justify-between sm:justify-center sm:gap-6">
            <li><NavLink href="/elavtal" label="Elavtal" pathname={pathname} onClick={closeMenu} /></li>
            <li><NavLink href="/#rakna-elpris" label="Kolla pris" pathname={pathname} onClick={closeMenu} /></li>
            {navigationMenus.map(menu => {
              const expanded = openMenu === menu.id
              const panelId = `${navigationId}-${menu.id}`
              const active = menu.links.some(({ href }) => href === pathname)

              return (
                <li
                  className="sm:relative"
                  key={menu.id}
                  onBlur={event => {
                    if (expanded && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closeMenu()
                  }}
                >
                  <button
                    type="button"
                    className={[
                      'inline-flex min-h-11 min-w-11 items-center justify-center gap-1 whitespace-nowrap text-xs font-medium underline-offset-8 hover:underline sm:text-sm',
                      active ? 'text-[var(--gx-accent)]' : 'text-[var(--gx-text-muted)] hover:text-[var(--gx-text)]',
                    ].join(' ')}
                    aria-expanded={expanded}
                    aria-controls={panelId}
                    onClick={event => {
                      menuButton.current = event.currentTarget
                      setOpenMenu(expanded ? null : menu.id)
                    }}
                  >
                    {menu.label}
                    <span
                      aria-hidden="true"
                      className={['size-1.5 shrink-0 border-b border-r border-current', expanded ? 'rotate-[225deg]' : 'rotate-45'].join(' ')}
                    />
                  </button>
                  <ul
                    className="absolute inset-x-0 top-full z-10 rounded-xl border border-[var(--gx-border)] bg-[var(--gx-canvas)] p-2 shadow-lg sm:inset-x-auto sm:left-0 sm:w-max sm:min-w-44"
                    hidden={!expanded}
                    id={panelId}
                  >
                    {menu.links.map(({ href, label }) => (
                      <li key={href}>
                        <NavLink
                          href={href}
                          label={label}
                          pathname={pathname}
                          panel
                          onClick={() => {
                            closeMenu()
                            if (href === pathname) menuButton.current?.focus()
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                </li>
              )
            })}
          </ul>
        </nav>

        <div className="hidden items-center justify-end gap-3 lg:flex">
          {accountActions}
        </div>
      </div>

      {showCheckoutSessionNotice ? (
        <div className="border-t border-[var(--gx-border)] bg-[var(--gx-accent-soft)]">
          <div className="mx-auto flex max-w-6xl flex-col gap-3 px-6 py-3 text-xs leading-5 text-[var(--gx-text-muted)] sm:flex-row sm:items-center sm:justify-between">
            <p>
              Du tecknar medan du är inloggad som <span className="font-semibold text-[var(--gx-text)]">{maskedEmail}</span>. Fortsätter du medan du är inloggad kopplas teckningen till detta Mina sidor-konto även om du anger en annan kontaktadress. Logga ut först om avtalet ska kopplas till ett annat konto.
            </p>
            <LogoutForm
              redirectTo="/teckna-avtal"
              variant="ghost"
              label="Logga ut och fortsätt med annan e-post"
              className="w-full shrink-0 sm:w-72"
            />
          </div>
        </div>
      ) : null}

    </header>
  )
}
