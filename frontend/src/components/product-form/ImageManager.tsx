import { friendlyError } from "../../lib/errorMessage";
import { Dispatch, SetStateAction } from "react";
import { X, AlertCircle, Plus } from "lucide-react";
import { api } from "../../lib/api";
import { ImageSlot } from "../../lib/types";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];

interface ImageManagerProps {
  images: ImageSlot[];
  /** Pass the raw setState function (not a derived callback) — uploads
   * for several files run concurrently, and each must update off the
   * latest state via the functional updater form, not a value captured
   * at the moment upload started. */
  onChange: Dispatch<SetStateAction<ImageSlot[]>>;
  /** e.g. "/admin/products/upload-image" or "/seller/products/upload-image" —
   * the two routers share identical validation (see
   * app/core/product_images.py) so only the URL differs. */
  uploadUrl: string;
  label?: string;
  helperText?: string;
}

/**
 * Photo picker + uploader shared by AdminProductForm and SellerProductForm.
 * Previously each form carried its own ~50-line copy of this (upload
 * queue, drag-and-drop, per-slot error state) that had already drifted
 * slightly between the two — this is the single implementation both now
 * render, parameterized only by which endpoint to upload to.
 */
export default function ImageManager({
  images,
  onChange,
  uploadUrl,
  label = "Photos (first one is the primary image)",
  helperText = "JPG, PNG, or WEBP, up to 5MB each — drag files here or click \"Add photo\".",
}: ImageManagerProps) {
  const uploadFiles = (files: FileList | File[]) => {
    const fileArr = Array.from(files);
    const newSlots: ImageSlot[] = fileArr.map((_, i) => ({
      id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2)}`,
      url: null,
      uploading: true,
    }));
    onChange((prev) => [...prev, ...newSlots]);

    fileArr.forEach(async (file, i) => {
      const slotId = newSlots[i].id;
      if (!ALLOWED_TYPES.includes(file.type)) {
        onChange((prev) =>
          prev.map((s) => (s.id === slotId ? { ...s, uploading: false, error: "JPG, PNG, or WEBP only" } : s))
        );
        return;
      }
      try {
        const formData = new FormData();
        formData.append("file", file);
        const res = await api.post(uploadUrl, formData);
        onChange((prev) => prev.map((s) => (s.id === slotId ? { ...s, url: res.data.url, uploading: false } : s)));
      } catch (err: any) {
        onChange((prev) =>
          prev.map((s) =>
            s.id === slotId
              ? { ...s, uploading: false, error: friendlyError(err, "Upload failed") }
              : s
          )
        );
      }
    });
  };

  const removeImage = (imgId: string) => onChange((prev) => prev.filter((s) => s.id !== imgId));

  const moveImage = (index: number, direction: -1 | 1) => {
    onChange((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  return (
    <div>
      <label className="mb-1 block font-body text-xs font-semibold text-ink/60">{label}</label>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files);
        }}
        className="flex flex-wrap gap-3"
      >
        {images.map((img, i) => (
          <div key={img.id} className="group relative h-24 w-24 overflow-hidden rounded-lg border border-ink/15 bg-panel">
            {img.url && <img src={img.url} alt="" className="h-full w-full object-cover" />}
            {img.uploading && (
              <div className="absolute inset-0 flex items-center justify-center bg-white/70">
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-pink border-t-transparent" />
              </div>
            )}
            {img.error && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-pink/5 p-1 text-center">
                <AlertCircle size={14} className="text-pink" />
                <span className="font-body text-[9px] leading-tight text-pink">{img.error}</span>
              </div>
            )}
            {i === 0 && img.url && (
              <span className="absolute bottom-0 left-0 right-0 bg-black/60 py-0.5 text-center font-body text-[8px] font-bold uppercase tracking-wide text-white">
                Primary
              </span>
            )}
            {img.url && images.length > 1 && (
              <div className="absolute left-1 top-1 hidden gap-0.5 group-hover:flex">
                {i > 0 && (
                  <button
                    type="button"
                    onClick={() => moveImage(i, -1)}
                    className="rounded-full bg-black/60 px-1 text-[10px] text-white hover:bg-black/80"
                    aria-label="Move earlier"
                  >
                    ←
                  </button>
                )}
                {i < images.length - 1 && (
                  <button
                    type="button"
                    onClick={() => moveImage(i, 1)}
                    className="rounded-full bg-black/60 px-1 text-[10px] text-white hover:bg-black/80"
                    aria-label="Move later"
                  >
                    →
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => removeImage(img.id)}
              className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80"
            >
              <X size={10} />
            </button>
          </div>
        ))}

        <label className="flex h-24 w-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-ink/20 text-ink/40 hover:border-pink/40 hover:text-pink">
          <Plus size={18} />
          <span className="font-body text-[10px] font-semibold">Add photo</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) uploadFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      <p className="mt-2 font-body text-[11px] text-muted">{helperText}</p>
    </div>
  );
}

export const hasPendingUploads = (images: ImageSlot[]) => images.some((img) => img.uploading);
