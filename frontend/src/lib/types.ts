export interface Category {
  id: string;
  name: string;
  slug: string;
  tagline?: string;
  image_url?: string | null;
  /** Hex colour used to tint the category tile. */
  accent_color?: string;
  product_count?: number;
}

export interface ProductImage {
  url: string;
  is_primary?: boolean;
}

export interface Product {
  id: string;
  title: string;
  slug: string;
  description?: string;
  brand?: string | null;
  unit_label?: string | null;
  pack_size?: string | null;
  seller_name?: string | null;
  seller_id?: string | null;
  mrp: number;
  sale_price: number;
  stock_total: number;
  stock_remaining: number;
  rating: number;
  rating_count: number;
  dispatch_hours: number;
  product_images: ProductImage[];
  categories?: { slug: string; name: string };
  stock_ratio?: number;
  // Set by the seller (or admin) on the product page — see
  // SellerProductForm/AdminProductForm's "Shipping & Returns" section.
  shipping_charge?: number;
  cod_available?: boolean;
  is_returnable?: boolean;
  return_policy?: string | null;
  return_window_days?: number;
}

/** GET /api/home */
export interface HomeRail {
  category: { slug: string; name: string };
  products: Product[];
}

export interface HomeResponse {
  categories: Category[];
  bestsellers: Product[];
  rails: HomeRail[];
}

/** GET /api/products */
export interface ProductListResponse {
  items: Product[];
  total: number;
}

export interface CartItem {
  id: string;
  product_id: string | null;
  combo_id?: string | null;
  quantity: number;
  products: {
    title: string;
    slug: string;
    sale_price: number;
    mrp: number;
    unit_label?: string | null;
    pack_size?: string | null;
    seller_id?: string | null;
    shipping_charge?: number;
    product_images: ProductImage[];
  };
}

/** One product bought directly ("Buy Now"), bypassing the bag. Same shape as
 *  a bag line minus its row id, so checkout can treat both the same way. */
export type BuyNowItem = Omit<CartItem, "id">;

// ---- Shared by AdminProductForm and SellerProductForm ----

/** One photo tile in the product-form image manager: either mid-upload,
 * uploaded (has a url), or failed (has an error). */
export interface ImageSlot {
  id: string;
  url: string | null;
  uploading: boolean;
  error?: string;
}
