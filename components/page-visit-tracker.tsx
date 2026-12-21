"use client"

import { usePathname } from "next/navigation"
import { useEffect, useRef } from "react"

const TRACKING_INTERVAL_MS = 15_000

function getVisitorId() {
  const storageKey = "portfolio-visitor-id"
  const existingId = window.localStorage.getItem(storageKey)

  if (
    existingId &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(existingId)
  ) {
    return existingId
  }

  const visitorId = window.crypto.randomUUID()
  window.localStorage.setItem(storageKey, visitorId)
  return visitorId
}

export default function PageVisitTracker() {
  const pathname = usePathname()
  const activeVisit = useRef<{ pathname: string; visitId: string } | null>(null)

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_ENABLE_ANALYTICS !== "true") {
      return
    }

    let visitorId: string

    try {
      visitorId = getVisitorId()
    } catch (error) {
      console.error("Could not initialize page visit tracking:", error)
      return
    }

    if (!activeVisit.current || activeVisit.current.pathname !== pathname) {
      activeVisit.current = { pathname, visitId: window.crypto.randomUUID() }
    }

    const visitId = activeVisit.current.visitId
    let active = document.visibilityState === "visible"
    let activeSince = performance.now()
    let activeMilliseconds = 0

    const recordActiveTime = () => {
      const now = performance.now()
      if (active) {
        activeMilliseconds += now - activeSince
        activeSince = now
      }
    }

    const sendVisit = (final = false) => {
      recordActiveTime()
      const body = JSON.stringify({
        visitId,
        visitorId,
        pagePath: pathname,
        durationSeconds: Math.floor(activeMilliseconds / 1000),
      })

      if (final && navigator.sendBeacon) {
        const queued = navigator.sendBeacon(
          "/api/analytics/visit",
          new Blob([body], { type: "application/json" }),
        )
        if (queued) {
          return
        }
      }

      void fetch("/api/analytics/visit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: final,
      })
        .then((response) => {
          if (!response.ok) {
            console.error("Could not record page visit:", response.status)
          }
        })
        .catch((error: unknown) => {
          console.error("Could not record page visit:", error)
        })
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        recordActiveTime()
        active = false
        sendVisit()
        return
      }

      active = true
      activeSince = performance.now()
    }

    const handlePageHide = () => sendVisit(true)
    const intervalId = window.setInterval(() => sendVisit(), TRACKING_INTERVAL_MS)

    document.addEventListener("visibilitychange", handleVisibilityChange)
    window.addEventListener("pagehide", handlePageHide)
    sendVisit()

    return () => {
      window.clearInterval(intervalId)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      window.removeEventListener("pagehide", handlePageHide)
      sendVisit(true)
    }
  }, [pathname])

  return null
}
