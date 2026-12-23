'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { currentSection, type AdminLink, type adminNavigation } from '@/lib/admin/nav.schema'

type Menu = ReturnType<typeof adminNavigation>

export default function AdminNav(props: Menu) {
  const pathname = usePathname()
  return <Navigation key={pathname} pathname={pathname} {...props} />
}

function Navigation({ tabs, services, groups, pathname }: Menu & { pathname: string }) {
  const [open, setOpen] = useState(false)
  const more = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const active = (item: AdminLink) => currentSection(pathname, item.href)
  const inMenu = groups.some(group => group.items.some(active))

  useEffect(() => {
    if (!open) return
    const dismiss = (event: Event) => {
      if (!more.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  function tab(item: AdminLink) {
    return (
      <Link key={item.href} href={item.href} prefetch={false}
        aria-current={active(item) ? 'page' : undefined}
        className={'flex min-h-12 items-center justify-center border-b-2 px-1 text-[13px] font-medium transition sm:px-3 sm:text-sm ' +
          (active(item) ? 'border-cyan-300 text-cyan-200' : 'border-transparent text-white/70 hover:border-white/30 hover:text-white')}>
        {item.label}
      </Link>
    )
  }

  function links(items: AdminLink[]) {
    return items.map(item => (
      <Link key={item.href} href={item.href} prefetch={false} onClick={() => setOpen(false)}
        aria-current={active(item) ? 'page' : undefined}
        className={'flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-white/10 ' +
          (active(item) ? 'bg-cyan-300/10 text-cyan-200' : 'text-white/85')}>
        {item.label}
      </Link>
    ))
  }

  const title = 'mb-1 px-3 text-xs font-medium text-cyan-200/80'
  return (
    <nav aria-label="Administration" className="relative flex items-center justify-between gap-1 sm:justify-start">
      {tabs.map(tab)}
      {services.length > 0 && (
        <div className="ml-3 hidden items-center gap-1 lg:flex">
          <span aria-hidden className="mr-3 h-5 w-px bg-white/15" />
          {services.map(tab)}
        </div>
      )}
      <div ref={more} className="sm:ml-auto">
        <button ref={button} type="button" aria-expanded={open} aria-controls="admin-tools"
          onClick={() => setOpen(!open)}
          className={'flex min-h-12 items-center gap-1 border-b-2 px-1 text-[13px] font-medium sm:px-3 sm:text-sm ' +
            (inMenu || open ? 'border-cyan-300 text-cyan-200' :
              services.some(active) ? 'border-cyan-300 text-cyan-200 lg:border-transparent lg:text-white/80' :
                'border-transparent text-white/80 hover:text-white')}>
          Mer
          <svg aria-hidden viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"
            className={'size-4 transition-transform ' + (open ? 'rotate-180' : '')}><path d="m3 6 5 5 5-5" /></svg>
        </button>
        <div id="admin-tools" hidden={!open}
          className="absolute inset-x-0 top-full max-h-[calc(100dvh-8rem)] overflow-y-auto rounded-b-2xl border border-white/15 bg-[#111419] p-3 shadow-2xl sm:left-auto sm:w-[min(760px,100%)] sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {services.length > 0 && <section className="lg:hidden">
              <h2 className={title}>Tjänster</h2>{links(services)}
            </section>}
            {groups.map(group => <section key={group.label}>
              <h2 className={title}>{group.label}</h2>
              {links(group.items)}
            </section>)}
          </div>
          <div className="mt-3 border-t border-white/10 pt-2">
            <Link href="/" className="inline-flex min-h-11 items-center px-3 text-sm text-white/70 hover:text-white">Öppna gridex.se →</Link>
          </div>
        </div>
      </div>
    </nav>
  )
}
