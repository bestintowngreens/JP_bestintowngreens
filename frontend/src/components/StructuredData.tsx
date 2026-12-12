import { SITE_URL } from "../lib/siteUrl";

interface ProductStructuredDataProps {
  product: {
    title: string;
    description?: string;
    slug: string;
    brand?: string;
    sku?: string;
    mrp: number;
    sale_price: number;
    stock_remaining: number;
    rating: number;
    rating_count: number;
    product_images?: { url: string }[];
    categories?: { name: string } | null;
  };
}

export default function StructuredData({ product }: ProductStructuredDataProps) {
  const schema = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    image: product.product_images?.map((img) => img.url) || [],
    description: product.description || `Buy ${product.title} online at JP's Best in Town`,
    sku: product.sku || product.slug,
    brand: {
      "@type": "Brand",
      name: product.brand || "JP's Best in Town",
    },
    category: product.categories?.name || "Groceries",
    offers: {
      "@type": "Offer",
      url: `${SITE_URL}/product/${product.slug}`,
      priceCurrency: "INR",
      price: String(product.sale_price),
      priceValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
      availability:
        product.stock_remaining > 0
          ? "https://schema.org/InStock"
          : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
    },
    ...(product.rating_count > 0 && {
      aggregateRating: {
        "@type": "AggregateRating",
        ratingValue: String(product.rating),
        reviewCount: String(product.rating_count),
        bestRating: "5",
        worstRating: "1",
      },
    }),
  };

  return (
    <script
      type="application/ld+json"
      // SECURITY FIX: JSON.stringify does NOT escape "</script>" — a
      // seller-controlled field (title, description, brand, ...)
      // containing that literal sequence would close this <script> tag
      // early and let the browser parse anything after it as live
      // HTML/script (CWE-79, "JSON embedded in HTML"). Escaping `<` to
      // `\u003c` keeps the JSON semantically identical (any real JSON
      // parser treats \u003c as `<`) while making it impossible for the
      // HTML parser to ever see a literal `<` here. Also escape U+2028/
      // U+2029 (LINE/PARAGRAPH SEPARATOR): they're valid inside a JSON
      // string but are treated as line terminators by JS, which can
      // break older/naive consumers of this script tag's content.
      dangerouslySetInnerHTML={{ __html: toSafeJsonLd(schema) }}
    />
  );
}

/** Serializes a value for safe embedding inside a <script type="application/ld+json">
 * tag. See the SECURITY FIX comment above for why plain JSON.stringify is unsafe here.
 * Shared with Home.tsx's JSON-LD block — use this anywhere JSON-LD is rendered. */
export function toSafeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}