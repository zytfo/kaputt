// Vercel Routing Middleware: forwards API and photo requests to the Kaputt backend, so the
// app keeps calling relative /api and /uploads paths exactly as in local dev (Vite proxy).
// It also sets ngrok's skip header: a browser's User-Agent would otherwise get ngrok's
// warning page instead of JSON, and EventSource cannot set headers itself.
// Responses are streamed, so the live event stream (SSE) works too.

export const config = {
  matcher: ['/api/:path*', '/uploads/:path*'],
  runtime: 'nodejs',
}

const BACKEND = (process.env.BACKEND_URL ?? 'https://speechless-alyse-cyclonically.ngrok-free.dev').replace(/\/$/, '')

export default async function middleware(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const headers = new Headers(request.headers)
  for (const h of ['host', 'connection', 'content-length', 'accept-encoding']) headers.delete(h)
  headers.set('ngrok-skip-browser-warning', '1')

  const init: RequestInit = { method: request.method, headers, redirect: 'manual' }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer() // photos are resized to ~1 MB in the app
  }
  try {
    const res = await fetch(BACKEND + url.pathname + url.search, init)
    const out = new Headers(res.headers)
    out.delete('content-encoding') // fetch already decoded the body
    out.delete('content-length')
    return new Response(res.body, { status: res.status, headers: out })
  } catch {
    return Response.json({ detail: 'backend is unreachable', code: 'backend_unreachable' }, { status: 502 })
  }
}
