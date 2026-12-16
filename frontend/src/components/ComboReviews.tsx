// Reviews for combo packs. Combo orders aren't live yet, so no one can have bought a combo.
// Until a combo order exists, this shows an empty state rather than unverified reviews.
export default function ComboReviews({ comboId: _comboId }: { comboId: string }) {
  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm md:p-6">
      <h2 className="font-body text-lg font-bold text-gray-900">Reviews</h2>
      <p className="mt-2 text-sm text-gray-600">
        Reviews open after your first order of this pack. Only verified buyers can review.
      </p>
    </section>
  );
}
