"use client"

import { ServiceWorkerRegistration } from "@/components/service-worker-registration"
import { listenForInstall } from "@/lib/install-prompt"
import { useEffect, type ReactNode } from "react"

export function ClientLayout({ children }: { children: ReactNode }) {
  useEffect(() => listenForInstall(), [])
  return (
    <>
      <ServiceWorkerRegistration />
      {children}
    </>
  )
}
