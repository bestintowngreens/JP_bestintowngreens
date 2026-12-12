// Link-preview bots (WhatsApp, Facebook, Twitter, Slack...) don't run
// JavaScript, so they only ever see index.html. For product pages, bots get a
// small HTML document with that product's own title, price, description and
// photo. Everyone else gets the normal app.

const BOT_PATTERN =
  /facebookexternalhit|facebot|whatsapp|twitterbot|linkedinbot|slackbot|telegrambot|discordbot|pinterest|skypeuripreview|googlebot/i;

const SITE_URL = "https://jpsbestintowngreens.vercel.app";
const API_URL = "https://jp-bestintowngreens.vercel.app/api";

export const config = {
  matcher: ["/product/:slug*"],
};

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export default async function middleware(request) {
  const ua = request.headers.get("user-agent") || "";
  if (!BOT_PATTERN.test(ua)) return;

  const slug = new URL(request.url).pathname.split("/")[2];
  if (!slug) return;

  let product;
  try {
    const res = await fetch(`${API_URL}/products/${encodeURIComponent(slug)}`, {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return; // unknown product: let the app show its own "not found"
    product = await res.json();
  } catch {
    return;
  }

  const images = [...(product.product_images || [])].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
  );
  const image = images[0]?.url || `${SITE_URL}/icon-512.png`;
  const title = `${product.title} | JP's Best in Town`;
  const description =
    product.description ||
    `Buy ${product.title} online at JP's Best in Town. Fresh, delivered locally.`;
  const pageUrl = `${SITE_URL}/product/${product.slug}`;
  const price = product.sale_price != null ? String(product.sale_price) : "";

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <link rel="canonical" href="${esc(pageUrl)}" />
  <meta property="og:type" content="product" />
  <meta property="og:site_name" content="JP's Best in Town" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="${esc(pageUrl)}" />
  <meta property="og:image" content="${esc(image)}" />
  ${price ? `<meta property="product:price:amount" content="${esc(price)}" />
  <meta property="product:price:currency" content="INR" />` : ""}
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(description)}" />
  <meta name="twitter:image" content="${esc(image)}" />
</head>
<body>
  <a href="${esc(pageUrl)}">${esc(product.title)}</a>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, s-maxage=600, stale-while-revalidate=3600",
    },
  });
}
