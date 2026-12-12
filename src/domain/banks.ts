export const BANK_NAMES: Record<string, string> = {
  'ICB': 'VietinBank',
  'VCB': 'Vietcombank',
  'BIDV': 'BIDV',
  'VBA': 'Agribank',
  'OCB': 'OCB',
  'MB': 'MBBank',
  'TCB': 'Techcombank',
  'ACB': 'ACB',
  'VPB': 'VPBank',
  'TPB': 'TPBank',
  'STB': 'Sacombank',
  'HDB': 'HDBank',
  'VCCB': 'VietCapitalBank',
  'SCB': 'SCB',
  'VIB': 'VIB',
  'SHB': 'SHB',
  'EIB': 'Eximbank',
  'MSB': 'MSB',
  'CAKE': 'CAKE',
  'Ubank': 'Ubank',
  'VTLMONEY': 'ViettelMoney',
  'TIMO': 'Timo',
  'VNPTMONEY': 'VNPTMoney',
  'SGICB': 'SaigonBank',
  'BAB': 'BacABank',
  'momo': 'MoMo',
  'PVDB': 'PVcomBank Pay',
  'PVCB': 'PVcomBank',
  'MBV': 'MBV',
  'NCB': 'NCB',
  'SHBVN': 'ShinhanBank',
  'ABB': 'ABBANK',
  'VAB': 'VietABank',
  'NAB': 'NamABank',
  'PGB': 'PGBank',
  'VIETBANK': 'VietBank',
  'BVB': 'BaoVietBank',
  'SEAB': 'SeABank',
  'COOPBANK': 'COOPBANK',
  'LPB': 'LPBank',
  'KLB': 'KienLongBank',
  'KBank': 'KBank',
  'MAFC': 'MAFC',
  'HLBVN': 'HongLeong',
  'KEBHANAHN': 'KEBHANAHN',
  'KEBHANAHCM': 'KEBHanaHCM',
  'CITIBANK': 'Citibank',
  'CBB': 'CBBank',
  'CIMB': 'CIMB',
  'DBS': 'DBSBank',
  'Vikki': 'Vikki',
  'VBSP': 'VBSP',
  'GPB': 'GPBank',
  'KBHCM': 'KookminHCM',
  'KBHN': 'KookminHN',
  'WVN': 'Woori',
  'VRB': 'VRB',
  'HSBC': 'HSBC',
  'IBK - HN': 'IBKHN',
  'IBK - HCM': 'IBKHCM',
  'IVB': 'IndovinaBank',
  'UOB': 'UnitedOverseas',
  'NHB HN': 'Nonghyup',
  'SCVN': 'StandardChartered',
  'PBVN': 'PublicBank',
};

export interface BankInfo {
  code: string;
  name: string;
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Danh sách ngân hàng, có thể lọc theo mã hoặc tên (không phân biệt hoa thường). */
export function listBanks(query?: string): BankInfo[] {
  const all = Object.entries(BANK_NAMES).map(([code, name]) => ({ code, name }));
  if (!query?.trim()) return all;
  const q = normalize(query);
  const rank = (b: BankInfo): number => {
    const code = normalize(b.code);
    const name = normalize(b.name);
    if (code === q || name === q) return 0;
    if (code.startsWith(q) || name.startsWith(q)) return 1;
    if (code.includes(q) || name.includes(q)) return 2;
    return -1;
  };
  return all
    .map((b) => ({ b, r: rank(b) }))
    .filter(({ r }) => r >= 0)
    .sort((x, y) => x.r - y.r)
    .map(({ b }) => b);
}

/**
 * Tìm mã ngân hàng từ mã hoặc tên người dùng nhập ("vcb", "Vietcombank", "techcombank").
 * Trả về undefined nếu không khớp hoặc khớp nhiều ngân hàng.
 */
export function resolveBankCode(input: string): string | undefined {
  const q = normalize(input);
  if (!q) return undefined;
  const all = Object.entries(BANK_NAMES);
  const exact = all.find(([code, name]) => normalize(code) === q || normalize(name) === q);
  if (exact) return exact[0];
  const partial = all.filter(([code, name]) => normalize(code).includes(q) || normalize(name).includes(q));
  return partial.length === 1 ? partial[0][0] : undefined;
}

export function bankName(code: string | undefined): string | undefined {
  return code ? BANK_NAMES[code] : undefined;
}
