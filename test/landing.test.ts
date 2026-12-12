import { describe, expect, it } from 'vitest';
import { landingHtml } from '../src/landing.js';
import worker from '../src/worker.js';

const get = (accept?: string) =>
  worker.fetch(new Request('https://example.com/', { headers: accept ? { Accept: accept } : {} }) as never, {});

describe('trang chủ', () => {
  it('điền hết dữ liệu, số liệu lấy từ lõi tính toán', () => {
    const html = landingHtml('https://example.com');
    expect(html).not.toContain('{{');
    expect(html).toContain('https://example.com/mcp');
    expect(html).toContain('Chi chuyển cho An</dt><dd>600.000₫');
    expect(html).toContain('Bình chuyển cho An</dt><dd>375.000₫');
  });

  it('trình duyệt nhận HTML, client khác nhận text', async () => {
    const page = await get('text/html,application/xhtml+xml,*/*;q=0.8');
    expect(page.headers.get('Content-Type')).toContain('text/html');
    const text = await get();
    expect(text.headers.get('Content-Type')).toContain('text/plain');
    expect(await text.text()).toContain('https://example.com/mcp');
  });
});
