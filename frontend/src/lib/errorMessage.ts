/**
 * Turns any API or network error into one sentence a customer can read.
 *
 * FastAPI returns `detail` as a string for our own messages, but as a list of
 * objects for request-validation errors. Showing that raw would print
 * "[object Object]", so this handles both shapes.
 */
export function friendlyError(err: any, fallback = "Something went wrong. Please try again."): string {
  if (!err?.response) {
    if (err?.code === "ERR_NETWORK" || err?.message === "Network Error") {
      return "You seem to be offline. Check your connection and try again.";
    }
    return fallback;
  }
  const status: number = err.response.status;
  if (status === 429) return "Too many attempts. Please wait a minute and try again.";

  const detail = err.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length) {
    const first = detail[0];
    const msg = typeof first?.msg === "string" ? first.msg : "";
    const loc = Array.isArray(first?.loc) ? String(first.loc[first.loc.length - 1]) : "";
    if (msg) {
      const label = loc && loc !== "body" ? loc.replace(/_/g, " ") : "";
      return label ? `${label.charAt(0).toUpperCase()}${label.slice(1)}: ${msg}` : msg;
    }
  }
  return fallback;
}
