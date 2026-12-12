/// <reference types="@cloudflare/workers-types" />
import { createMcpHandler } from '@modelcontextprotocol/server';
import { landingHtml } from './landing.js';
import { SERVER_NAME, SERVER_VERSION, createChiaBillServer } from './server.js';

interface Env {
  /** Binding Rate Limiting của Cloudflare (tùy chọn). Không có thì không giới hạn. */
  RATE_LIMITER?: RateLimit;
}

const handler = createMcpHandler(() => createChiaBillServer(), {
  // Phục vụ cả client dùng phiên bản giao thức cũ (2025-xx) ở chế độ không trạng thái.
  legacy: 'stateless',
  maxRequestBodySize: 512 * 1024,
  onerror: (error) => console.error('[chia-bill]', error),
});

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': '*',
  'Access-Control-Max-Age': '86400',
};

function withCors(response: Response): Response {
  const res = new Response(response.body, response);
  for (const [key, value] of Object.entries(CORS_HEADERS)) res.headers.set(key, value);
  return res;
}

/** Trình duyệt nhận trang giới thiệu, còn curl và agent nhận bản text gọn. */
function landing(origin: string, accept: string): Response {
  if (accept.includes('text/html')) {
    return new Response(landingHtml(origin), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', Vary: 'Accept' },
    });
  }
  const text = `Chia Bill MCP ${SERVER_VERSION}

MCP server chia tiền bill nhóm cho AI Agent. Miễn phí, không cần tài khoản, không lưu dữ liệu.

Địa chỉ MCP (Streamable HTTP): ${origin}/mcp

Mã nguồn và hướng dẫn: https://github.com/ndanhkhoi/chia-bill-mcp
`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8', Vary: 'Accept' } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });

    if (url.pathname === '/' && request.method === 'GET') return landing(url.origin, request.headers.get('Accept') ?? '');
    if (url.pathname === '/health') return Response.json({ ok: true, name: SERVER_NAME, version: SERVER_VERSION });

    if (url.pathname !== '/mcp') return new Response('Not found', { status: 404 });

    if (env.RATE_LIMITER) {
      const key = request.headers.get('CF-Connecting-IP') ?? 'unknown';
      const { success } = await env.RATE_LIMITER.limit({ key });
      if (!success) {
        return withCors(
          Response.json(
            { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Quá nhiều yêu cầu, thử lại sau ít phút.' } },
            { status: 429, headers: { 'Retry-After': '60' } },
          ),
        );
      }
    }

    return withCors(await handler.fetch(request));
  },
} satisfies ExportedHandler<Env>;
