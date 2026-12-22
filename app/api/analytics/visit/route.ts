import { type NextRequest, NextResponse } from "next/server"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_DURATION_SECONDS = 86_400

type VisitPayload = {
  visitId: string
  visitorId: string
  pagePath: string
  durationSeconds: number
  referrer?: string | null
  browser?: string | null
  deviceType?: string | null
  operatingSystem?: string | null
  language?: string | null
  timezone?: string | null
  viewportWidth?: number
  viewportHeight?: number
  screenWidth?: number
  screenHeight?: number
}

function isOptionalString(value: unknown, maxLength: number) {
  return value === undefined || value === null || (typeof value === "string" && value.length <= maxLength)
}

function isPositiveDimension(value: unknown) {
  return value === undefined || (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100_000)
}

function parseHeaderLocation(header: string | null) {
  if (!header) return null
  try {
    return decodeURIComponent(header).slice(0, 256)
  } catch {
    return header.slice(0, 256)
  }
}

function formatLocation(countryCode: string | null, region: string | null, city: string | null) {
  return [city, region, countryCode].filter(Boolean).join(", ") || null
}

function isVisitPayload(value: unknown): value is VisitPayload {
  if (!value || typeof value !== "object") {
    return false
  }

  const payload = value as Record<string, unknown>
  return (
    typeof payload.visitId === "string" &&
    UUID_PATTERN.test(payload.visitId) &&
    typeof payload.visitorId === "string" &&
    UUID_PATTERN.test(payload.visitorId) &&
    typeof payload.pagePath === "string" &&
    payload.pagePath.startsWith("/") &&
    payload.pagePath.length <= 2048 &&
    typeof payload.durationSeconds === "number" &&
    Number.isInteger(payload.durationSeconds) &&
    payload.durationSeconds >= 0 &&
    payload.durationSeconds <= MAX_DURATION_SECONDS &&
    isOptionalString(payload.referrer, 2048) &&
    isOptionalString(payload.browser, 64) &&
    isOptionalString(payload.deviceType, 32) &&
    isOptionalString(payload.operatingSystem, 64) &&
    isOptionalString(payload.language, 64) &&
    isOptionalString(payload.timezone, 64) &&
    isPositiveDimension(payload.viewportWidth) &&
    isPositiveDimension(payload.viewportHeight) &&
    isPositiveDimension(payload.screenWidth) &&
    isPositiveDimension(payload.screenHeight)
  )
}

export async function POST(request: NextRequest) {
  let payload: unknown

  try {
    payload = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (!isVisitPayload(payload)) {
    return NextResponse.json({ error: "Invalid page visit data" }, { status: 400 })
  }

  const supabaseUrl = process.env.SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Page visit tracking requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY")
    return NextResponse.json({ error: "Page visit tracking is not configured" }, { status: 503 })
  }

  const countryHeader = request.headers.get("x-vercel-ip-country")
  const countryCode = countryHeader && /^[A-Za-z]{2}$/.test(countryHeader) ? countryHeader.toUpperCase() : null
  const region = parseHeaderLocation(request.headers.get("x-vercel-ip-country-region"))
  const city = parseHeaderLocation(request.headers.get("x-vercel-ip-city"))
  const location = formatLocation(countryCode, region, city)

  try {
    const response = await fetch(
      `${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/record_page_visit_v2`,
      {
        method: "POST",
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_visit_id: payload.visitId,
          p_visitor_id: payload.visitorId,
          p_page_path: payload.pagePath,
          p_location: location,
          p_duration_seconds: payload.durationSeconds,
          p_referrer: payload.referrer,
          p_device_type: payload.deviceType,
          p_browser: payload.browser,
          p_operating_system: payload.operatingSystem,
          p_language: payload.language,
          p_timezone: payload.timezone,
          p_viewport_width: payload.viewportWidth ?? null,
          p_viewport_height: payload.viewportHeight ?? null,
          p_screen_width: payload.screenWidth ?? null,
          p_screen_height: payload.screenHeight ?? null,
        }),
        cache: "no-store",
      },
    )

    if (!response.ok) {
      console.error("Supabase page visit write failed:", response.status, await response.text())
      return NextResponse.json({ error: "Could not record page visit" }, { status: 502 })
    }

    return new NextResponse(null, { status: 204 })
  } catch (error) {
    console.error("Page visit tracking request failed:", error)
    return NextResponse.json({ error: "Could not record page visit" }, { status: 502 })
  }
}
