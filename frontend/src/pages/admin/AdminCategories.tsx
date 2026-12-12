import { useEffect, useState } from "react";
import BrandedLoader from "../../components/BrandedLoader";
import EmptyState from "../../components/admin/EmptyState";
import ConfirmModal from "../../components/ConfirmModal";
import { useToast } from "../../components/admin/Toast";
import { FolderTree, Pencil, Trash2, Check, X as XIcon, Plus } from "lucide-react";
import { adminApi } from "../../lib/adminApi";

interface Category {
  id: string;
  name: string;
  slug: string;
  parent_id: string | null;
  sort_order: number;
  usage_count: number;
}

export default function AdminCategories() {
  const toast = useToast();
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);

  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = () => {
    setLoading(true);
    adminApi.get<Category[]>("/admin/categories").then((res) => {
      setCategories(res.data);
      setLoading(false);
    });
  };

  useEffect(load, []);

  const handleCreate = async () => {
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const res = await adminApi.post<Category>("/admin/categories", { name });
      const created = res.data;
      setCategories((prev) => (prev.some((c) => c.id === created.id) ? prev : [...prev, created]));
      setNewName("");
      toast.success(`Added "${created.name}"`);
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Couldn't create that category");
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (c: Category) => {
    setEditingId(c.id);
    setEditName(c.name);
  };

  const handleSaveEdit = async (id: string) => {
    const name = editName.trim();
    if (!name) return;
    setSaving(true);
    try {
      await adminApi.patch(`/admin/categories/${id}`, { name });
      setCategories((prev) => prev.map((c) => (c.id === id ? { ...c, name, slug: c.slug } : c)));
      setEditingId(null);
      toast.success("Category renamed");
      load(); // refresh slug too, which the optimistic update above can't compute
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Couldn't rename that category");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (force: boolean) => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await adminApi.delete(`/admin/categories/${deleteTarget.id}`, { params: { force } });
      setCategories((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      toast.success(`Deleted "${deleteTarget.name}"`);
      setDeleteTarget(null);
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Couldn't delete that category");
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <BrandedLoader label="Loading categories..." />;

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-1 font-display text-2xl font-bold text-ink">Categories</h1>
      <p className="mb-6 font-body text-sm text-muted">
        These are the top-level categories sellers and admins choose from when listing a product.
      </p>

      {/* Add new */}
      <div className="mb-6 flex items-center gap-2 rounded-card border border-border bg-white p-3">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleCreate();
            }
          }}
          placeholder="New category name (e.g. Homemade snacks)"
          className="w-full rounded-lg border border-border px-3 py-2 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
        />
        <button
          type="button"
          onClick={handleCreate}
          disabled={creating || !newName.trim()}
          className="flex shrink-0 items-center gap-1.5 rounded-lg bg-pink px-3.5 py-2 font-body text-xs font-semibold text-white disabled:opacity-60"
        >
          <Plus size={14} /> {creating ? "Adding..." : "Add"}
        </button>
      </div>

      {categories.length === 0 ? (
        <EmptyState icon={FolderTree} title="No categories yet." description="Add your first category above." />
      ) : (
        <div className="divide-y divide-border rounded-card border border-border bg-white">
          {categories.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-3 px-4 py-3">
              {editingId === c.id ? (
                <input
                  type="text"
                  autoFocus
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSaveEdit(c.id);
                    }
                  }}
                  className="w-full max-w-xs rounded-lg border border-border px-2.5 py-1.5 font-body text-sm text-ink outline-none focus:ring-2 focus:ring-pink/20"
                />
              ) : (
                <div className="min-w-0">
                  <p className="truncate font-body text-sm font-semibold text-ink">{c.name}</p>
                  <p className="font-body text-xs text-muted">
                    {c.slug} · {c.usage_count} product{c.usage_count === 1 ? "" : "s"}
                  </p>
                </div>
              )}

              <div className="flex shrink-0 items-center gap-2">
                {editingId === c.id ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleSaveEdit(c.id)}
                      disabled={saving}
                      className="rounded-full p-1.5 text-teal hover:bg-teal/10"
                      title="Save"
                    >
                      <Check size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      disabled={saving}
                      className="rounded-full p-1.5 text-muted hover:bg-panel"
                      title="Cancel"
                    >
                      <XIcon size={15} />
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => startEdit(c)}
                      className="rounded-full p-1.5 text-muted hover:bg-panel hover:text-ink"
                      title="Rename"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(c)}
                      className="rounded-full p-1.5 text-muted hover:bg-red-50 hover:text-red-600"
                      title="Delete"
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmModal
        isOpen={!!deleteTarget}
        title={`Delete "${deleteTarget?.name}"?`}
        message={
          deleteTarget && deleteTarget.usage_count > 0
            ? `${deleteTarget.usage_count} product(s) are currently in this category. Deleting it won't delete those products — they'll just become uncategorized until you move them somewhere else.`
            : "This category has no products in it. This can't be undone."
        }
        confirmLabel={deleting ? "Deleting..." : "Delete"}
        danger
        onConfirm={() => handleDelete(true)}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
