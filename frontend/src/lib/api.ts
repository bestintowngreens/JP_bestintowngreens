import axios from "axios";
import * as Sentry from "@sentry/react";
import { supabase } from "./supabaseClient";
import { Product } from "./types";

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL as string, // e.g. http://localhost:8000/api
  withCredentials: true, // required so the httpOnly trusted-device cookie
  // actually gets sent/received cross-origin (frontend and backend live
  // on different domains) — without this, the cookie silently never
  // reaches the backend even though the backend sets it correctly.
});

// attach the Supabase access token to every request so the backend
// can identify the user for cart/orders/auth-gated routes
api.interceptors.request.use(async (config) => {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Reports genuine backend failures (5xx, or the request never reaching
// the backend at all — network error/timeout) to Sentry. Deliberately
// does NOT report 4xx responses: a 400 "invalid coupon code" or a 409
// "this item is out of stock" is expected application behavior with its
// own user-facing message already, not a bug — reporting those would
// just bury real errors in noise. Always re-throws afterward so every
// existing .catch()/try-catch in the app keeps working exactly as before;
// this interceptor only adds a side-effect, it never swallows the error.
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    if (status === undefined || status >= 500) {
      Sentry.captureException(error, {
        extra: {
          url: error?.config?.url,
          method: error?.config?.method,
          status,
        },
      });
    }
    return Promise.reject(error);
  }
);

// Single search path for the storefront: the header suggestion dropdown and
// the /search results page both call this. Backend GET /products/search has
// no paging param (limit only, max 100), so callers get one capped list.
export interface ProductSearchResponse {
  items: Product[];
  total: number;
  query: string;
}

export async function searchProducts(q: string, limit: number): Promise<ProductSearchResponse> {
  const res = await api.get<ProductSearchResponse>("/products/search", { params: { q, limit } });
  return res.data;
}
