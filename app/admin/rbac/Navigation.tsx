import Link from 'next/link'

const sections = [
  ['/admin/rbac', 'Översikt'],
  ['/admin/rbac/roles', 'Roller'],
  ['/admin/rbac/permissions', 'Behörigheter'],
  ['/admin/rbac/assignments', 'Tilldelning för personal'],
] as const

export default function Navigation({current,write}: {current:string; write:boolean}) {
  return <nav aria-label="Roller och behörigheter" className="flex flex-wrap gap-2">
    {sections.filter(([href])=>write || href !== '/admin/rbac/assignments').map(([href,name])=>
      <Link key={href} href={href} aria-current={current === href ? 'page' : undefined}
        className="rounded-xl border border-white/15 px-3 py-3 text-sm text-white/80 hover:border-cyan-300 aria-[current=page]:border-cyan-300 aria-[current=page]:text-cyan-200">
        {name}
      </Link>)}
  </nav>
}
