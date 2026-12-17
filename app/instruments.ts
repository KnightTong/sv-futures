export const instruments = {
  AL: { name: "沪铝", unit: "元/吨", quantity: "吨", tick: 5, decimals: 0 },
  CU: { name: "沪铜", unit: "元/吨", quantity: "吨", tick: 10, decimals: 0 },
  ZN: { name: "沪锌", unit: "元/吨", quantity: "吨", tick: 5, decimals: 0 },
  NI: { name: "沪镍", unit: "元/吨", quantity: "吨", tick: 10, decimals: 0 },
  RB: { name: "螺纹钢", unit: "元/吨", quantity: "吨", tick: 1, decimals: 0 },
  HC: { name: "热卷", unit: "元/吨", quantity: "吨", tick: 1, decimals: 0 },
  AU: { name: "沪金", unit: "元/克", quantity: "克", tick: 0.02, decimals: 2 },
} as const;
export type Product = keyof typeof instruments;
export const products = Object.keys(instruments) as Product[];
export function parseProduct(symbol: string | null): Product | null {
  const code = (symbol ?? "AL").toUpperCase();
  return Object.hasOwn(instruments, code) ? code as Product : null;
}
export function priceFormat(code: Product) {
  const digits = instruments[code].decimals;
  return new Intl.NumberFormat("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export function tickPrice(price: number, code: Product) {
  const {tick, decimals} = instruments[code];
  return Number((Math.round((price + price * Number.EPSILON) / tick) * tick).toFixed(decimals));
}
export function lockName(code: Product) {
  return code === "AL" ? "market-sync" : "market-sync:" + code;
}

// The original AL table and its primary key stay intact. Only an allowlisted
// table expression can be used here. All other SQL values are bound parameters.
export function quotesFor(code: Product) {
  if (!products.includes(code)) throw new Error("无效品种");
  return code === "AL" ? "continuous_daily" : `(SELECT * FROM futures_daily WHERE product='${code}')`;
}
export type QuoteSummary = {
  code: Product; date: string | null; close: number | null; previous: number | null;
  horizons: Record<number,{target:number|null;method?:string;methodName?:string;coverage?:number|null;active?:number;mae:number|null;flat:number|null;momentum:number|null;samples:number}> | null;
  quality: string | null; snapshot: string | null; points: number; expected: string;
};


export const terms = [1,3,5,10,20,30] as const;
type Fit = NonNullable<QuoteSummary["horizons"]>[number];
export function compareError(fit?: Fit | null) {
  if (!fit || fit.samples < 30 || fit.mae == null || fit.flat == null || fit.momentum == null) return null;
  // Compute at published precision to make the verdict reproducible from the table.
  return Number((fit.mae - Math.min(fit.flat,fit.momentum)).toFixed(2));
}
