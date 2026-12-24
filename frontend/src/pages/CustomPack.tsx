import PackBasket from "../components/PackBasket";
import { Link } from "react-router-dom";

// /build shows the same basket as the combos page, so there is one place to maintain it.
export default function CustomPack() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-44 pt-4 md:px-8 md:pb-16">
      <Link to="/combos" className="text-sm text-gray-600">← Back to combos</Link>
      <div className="mt-3">
        <PackBasket />
      </div>
    </div>
  );
}
