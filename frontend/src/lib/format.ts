/** Rupees with Indian digit grouping and no paise: 124580 -> "₹1,24,580". */
export const inr = (n: number | string | null | undefined): string =>
  `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;
