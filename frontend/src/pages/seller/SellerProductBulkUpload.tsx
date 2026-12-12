import { Link } from "react-router-dom";
import CsvImportPanel from "../../components/product-form/CsvImportPanel";

/**
 * Seller CSV upload. The file is sent to the server as-is and goes through the
 * exact same parser, validation and product-creation service as the admin CSV
 * import and both product forms — see CSV_FORMAT.md. (This page used to parse
 * the CSV in the browser with its own column names and rules.)
 */
export default function SellerProductBulkUpload() {
  return (
    <div className="max-w-3xl">
      <div className="mb-1 flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold text-ink">Bulk Upload Products</h1>
        <Link to="/seller/products/new" className="font-body text-xs font-semibold text-pink">
          Add one product instead →
        </Link>
      </div>
      <p className="mb-6 font-body text-xs text-muted">
        Upload a CSV with your products. Each row becomes a new product submitted for approval — same as adding one by one.
      </p>
      <CsvImportPanel apiBase="/seller" />
      <p className="mt-4 font-body text-xs text-muted">
        Categories must already exist (use the name exactly as shown in the product form). Images must be
        public https links, separated by |. Each pack size is its own row.
      </p>
    </div>
  );
}
