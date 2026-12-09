'use client'

import Link from 'next/link'
import { useState } from 'react'
import { customerAppLinkPath, customerAppTargetLabels, notificationAppTarget } from '@/packages/mobile-foundation/src/customerAppLink'
import { formatCustomerDate } from '@/lib/customerPortal/display'
import type { CustomerNotification } from '@/lib/customerPortal/types'
import NotificationReadButton from './NotificationReadButton'

export default function CustomerInbox({ notifications, unread, userId, hasMore }: {
  notifications: CustomerNotification[]; unread: boolean; userId: string; hasMore: boolean
}) {
  const [readAt, setReadAt] = useState(new Map<string, string>())
  const rows = unread ? notifications.filter(row => row.read_status === 'unread' && !readAt.has(row.id)) : notifications
  function confirmRead(reference: string, timestamp: string) {
    setReadAt(current => new Map(current).set(reference, timestamp))
  }

  return <div className="space-y-4">
    <p className="sr-only" role="status">{readAt.size > 1 ? `${readAt.size} meddelanden har markerats som lästa.` : readAt.size ? 'Meddelandet är markerat som läst.' : ''}</p>
    {rows.length === 0 && <p className="rounded-2xl border border-white/10 bg-white/5 p-5 text-sm text-white/70" role="status">
      {unread ? 'Inga olästa meddelanden på den här sidan.' : hasMore ? 'Inga meddelanden på den här sidan.' : 'Inga meddelanden att visa.'}
    </p>}
    {rows.map(row => {
      const timestamp = readAt.get(row.id) ?? row.read_at
      const read = Boolean(timestamp || row.is_read)
      const status = read ? 'Läst' : row.read_status === 'unread' ? 'Oläst' : 'Lässtatus saknas'
      const target = notificationAppTarget(row.related_entity_type, row.related_entity_id)
      return <article key={row.id} className="space-y-4 rounded-3xl border border-white/10 bg-white/5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{row.title}</h2>
            {row.created_at && <time dateTime={row.created_at} className="text-sm text-white/65">{formatCustomerDate(row.created_at, true)}</time>}
          </div>
          <span className="rounded-full border border-white/20 px-3 py-1 text-sm">{status}</span>
        </div>
        {row.body && <p className="whitespace-pre-wrap break-words text-white/85">{row.body}</p>}
        {timestamp && <p className="text-sm text-white/65">Läst <time dateTime={timestamp}>{formatCustomerDate(timestamp, true)}</time></p>}
        <div className="flex flex-wrap items-center gap-4">
          {target && <Link prefetch={false} href={customerAppLinkPath(target)} className="inline-flex min-h-11 items-center text-cyan-200 underline">
            {customerAppTargetLabels[target.section]}
          </Link>}
          {!read && <NotificationReadButton reference={row.notification_reference} userId={userId} onRead={time => confirmRead(row.id, time)} />}
        </div>
      </article>
    })}
  </div>
}
