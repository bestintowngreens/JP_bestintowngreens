import { Helmet } from "react-helmet-async";
import { SITE_URL } from "../lib/siteUrl";

interface SEOProps {
  title: string;
  description?: string;
  keywords?: string;
  image?: string;
  url?: string;
  type?: "website" | "product";
  price?: number;
  currency?: string;
  noindex?: boolean;
}

export default function SEO({
  title,
  description = "Shop fresh vegetables, fruits, groceries, snacks and homemade favourites at JP's Best in Town.",
  keywords = "vegetables, fruits, groceries, snacks, homemade food, local delivery",
  image = `${SITE_URL}/icon-512.png`,
  url = SITE_URL,
  type = "website",
  price,
  currency = "INR",
  noindex = false,
}: SEOProps) {
  const fullTitle = title.includes("JP") ? title : `${title} | JP's Best in Town`;

  return (
    <Helmet>
      <title>{fullTitle}</title>
      <meta name="description" content={description} />
      <meta name="keywords" content={keywords} />
      <link rel="canonical" href={url} />
      {noindex && <meta name="robots" content="noindex, nofollow" />}

      {/* Open Graph */}
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={description} />
      <meta property="og:image" content={image} />
      <meta property="og:url" content={url} />
      <meta property="og:type" content={type} />
      {type === "product" && price && (
        <>
          <meta property="product:price:amount" content={String(price)} />
          <meta property="product:price:currency" content={currency} />
        </>
      )}

      {/* Twitter */}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={image} />
    </Helmet>
  );
}