/** The few pages of the website: plain HTML, no scripts of their own except the signed-in page's `app.js`. */
export function page(title: string, body: string, status = 200): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title.replace(/</g, "&lt;")}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;color:#1c1c1e}.btn,button{display:inline-block;padding:.55rem 1rem;border-radius:.5rem;border:0;background:#1f6feb;color:#fff;font:inherit;text-decoration:none;cursor:pointer}code{background:#f0f0f3;padding:.1rem .35rem;border-radius:.25rem}@media(prefers-color-scheme:dark){body{background:#101014;color:#e8e8ea}code{background:#25252b}}</style></head>
<body><h1>${title.replace(/</g, "&lt;")}</h1>${body}</body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'", "x-content-type-options": "nosniff" } });
}
