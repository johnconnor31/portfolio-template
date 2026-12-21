import { type NextRequest, NextResponse } from "next/server"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_DURATION_SECONDS = 86_400

type VisitPayload = {
  visitId: string
  visitorId: string
  pagePath: string
  durationSeconds: number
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
    payload.durationSeconds <= MAX_DURATION_SECONDS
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

  try {
    const response = await fetch(
      `${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/record_page_visit`,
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
          p_country_code: countryCode,
          p_duration_seconds: payload.durationSeconds,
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
