'use client'

import LogoutForm from '@/components/account/LogoutForm'

export default function LogoutButton({
  fullWidth = false,
}: {
  fullWidth?: boolean
}) {
  return (
    <LogoutForm
      redirectTo="/login?next=%2Fadmin"
      variant="ghost"
      label="Logga ut"
      className={fullWidth ? 'w-full' : undefined}
    />
  )
}