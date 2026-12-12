import { BANKS_SNAPSHOT } from './banks-snapshot.js';

export interface Bank {
  /** Mã ngân hàng theo VietQR, ví dụ "VCB". */
  code: string;
  /** Mã BIN NAPAS 6 số, dùng trong payload QR. */
  bin: string;
  shortName: string;
  name: string;
}

export const VIETQR_BANKS_API = 'https://api.vietqr.io/v2/banks';

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function rank(bank: Bank, q: string): number {
  const fields = [bank.code, bank.shortName, bank.bin].map(normalize);
  const name = normalize(bank.name);
  if (fields.includes(q)) return 0;
  if (fields.some((f) => f.startsWith(q))) return 1;
  if (fields.some((f) => f.includes(q))) return 2;
  if (name.includes(q)) return 3;
  return -1;
}

/** Lọc ngân hàng theo mã, tên ngắn, tên đầy đủ hoặc BIN. Khớp chính xác lên đầu. */
export function searchBanks(banks: readonly Bank[], query?: string): Bank[] {
  const q = normalize(query ?? '');
  if (!q) return [...banks];
  return banks
    .map((bank) => ({ bank, r: rank(bank, q) }))
    .filter(({ r }) => r >= 0)
    .sort((a, b) => a.r - b.r)
    .map(({ bank }) => bank);
}

/**
 * Tìm đúng một ngân hàng từ mã, tên hoặc BIN người dùng nhập ("vcb", "Vietcombank", "970436").
 * Trả về undefined nếu không khớp, hoặc khớp nhiều ngân hàng mà không có cái nào khớp chính xác.
 */
export function resolveBank(banks: readonly Bank[], input: string): Bank | undefined {
  const q = normalize(input);
  if (!q) return undefined;
  const exact = banks.find((b) => [b.code, b.shortName, b.bin, b.name].some((f) => normalize(f) === q));
  if (exact) return exact;
  const partial = searchBanks(banks, input);
  return partial.length === 1 ? partial[0] : undefined;
}

interface VietQrBankRow {
  code?: string;
  bin?: string | number;
  shortName?: string;
  short_name?: string;
  name?: string;
}

export function parseVietQrBanks(json: unknown): Bank[] {
  const rows = (json as { data?: unknown })?.data;
  if (!Array.isArray(rows)) return [];
  return (rows as VietQrBankRow[])
    .filter((b) => b && b.code && b.bin)
    .map((b) => ({
      code: String(b.code),
      bin: String(b.bin),
      shortName: String(b.shortName ?? b.short_name ?? b.code),
      name: String(b.name ?? b.shortName ?? b.code),
    }));
}

export interface BankDirectoryOptions {
  fetch?: typeof fetch;
  /** Thời gian giữ danh sách lấy từ API. Mặc định 12 giờ. */
  ttlMs?: number;
  /** Chờ API tối đa bao lâu trước khi dùng danh sách dự phòng. Mặc định 3 giây. */
  timeoutMs?: number;
  /** Sau khi API lỗi, chờ bao lâu mới thử lại. Mặc định 5 phút. */
  retryAfterMs?: number;
  now?: () => number;
}

export type BankSource = 'vietqr' | 'snapshot';

/**
 * Danh sách ngân hàng lấy trực tiếp từ API VietQR, giữ trong bộ nhớ một thời gian.
 * API lỗi hoặc chậm thì dùng danh sách dự phòng đi kèm.
 */
export class BankDirectory {
  private cache?: { banks: Bank[]; at: number };
  private failedAt?: number;
  private inflight?: Promise<Bank[] | undefined>;
  private readonly opts: Required<BankDirectoryOptions>;

  constructor(options: BankDirectoryOptions = {}) {
    this.opts = {
      fetch: options.fetch ?? ((...args) => globalThis.fetch(...args)),
      ttlMs: options.ttlMs ?? 12 * 60 * 60 * 1000,
      timeoutMs: options.timeoutMs ?? 3000,
      retryAfterMs: options.retryAfterMs ?? 5 * 60 * 1000,
      now: options.now ?? Date.now,
    };
  }

  async getBanks(): Promise<{ banks: Bank[]; source: BankSource }> {
    const now = this.opts.now();
    if (this.cache && now - this.cache.at < this.opts.ttlMs) return { banks: this.cache.banks, source: 'vietqr' };
    const recentlyFailed = this.failedAt !== undefined && now - this.failedAt < this.opts.retryAfterMs;
    if (!recentlyFailed) {
      this.inflight ??= this.fetchLive().finally(() => (this.inflight = undefined));
      const live = await this.inflight;
      if (live) return { banks: live, source: 'vietqr' };
    }
    // Danh sách cũ từ API vẫn tốt hơn bản dự phòng.
    if (this.cache) return { banks: this.cache.banks, source: 'vietqr' };
    return { banks: BANKS_SNAPSHOT, source: 'snapshot' };
  }

  private async fetchLive(): Promise<Bank[] | undefined> {
    try {
      const response = await this.opts.fetch(VIETQR_BANKS_API, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const banks = parseVietQrBanks(await response.json());
      if (banks.length === 0) throw new Error('Danh sách rỗng');
      this.cache = { banks, at: this.opts.now() };
      this.failedAt = undefined;
      return banks;
    } catch {
      this.failedAt = this.opts.now();
      return undefined;
    }
  }
}

/** Danh sách dự phòng, không cần mạng. */
export function offlineBanks(): Bank[] {
  return BANKS_SNAPSHOT;
}
