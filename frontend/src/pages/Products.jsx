import { useCallback, useEffect, useState } from "react";
import { Header, ProductImage, State, Status, Table, dateLabel, peso, productImageSource } from "../components/UI";
import adminApi from "../services/api";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;

function ProductModal({ product, categories, onClose, onSaved }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [imageFile, setImageFile] = useState(null);
  const [preview, setPreview] = useState(
    productImageSource(product ?? { product_name: "", image_url: null, image_removed: false })
  );
  const [removeImage, setRemoveImage] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");

    const sku = String(form.get("sku") || "").trim().toUpperCase();
    const productName = String(form.get("product_name") || "").trim();
    if (!productName || !sku) {
      setError("Product name and SKU are required.");
      setSaving(false);
      return;
    }

    const stockQuantity = Number(form.get("stock_quantity") ?? 0);
    if (!Number.isInteger(stockQuantity) || stockQuantity < 0) {
      setError("Stock quantity must be a whole non-negative number.");
      setSaving(false);
      return;
    }

    const values = {
      product_name: productName,
      sku,
      category_id: String(form.get("category_id") || "") || null,
      description: String(form.get("description") || "") || null,
      price: Number(form.get("price")),
      stock_quantity: stockQuantity,
      low_stock_threshold: Number(form.get("low_stock_threshold")),
      image_url: removeImage ? null : product?.image_url ?? null,
      image_removed: removeImage,
      is_available: stockQuantity > 0 && form.get("is_available") === "true",
      is_new_arrival: form.get("is_new_arrival") === "on",
    };

    try {
      const productId = product?.product_id ?? crypto.randomUUID();
      if (imageFile) {
        const uploaded = await adminApi.uploadProductImage(imageFile, productId);
        values.image_url = uploaded.url;
        values.image_removed = false;
      }

      if (product) {
        await adminApi.updateProduct(product.product_id, values);
      } else {
        await adminApi.createProduct({ ...values, product_id: productId });
      }
      onSaved();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to save the product.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal" onSubmit={submit} onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>{product ? "Edit Product" : "Add Product"}</h2>
            <p>Saved directly to the existing products table.</p>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <label>
          Product Name
          <input name="product_name" defaultValue={product?.product_name} required />
        </label>
        <label>
          SKU
          <input
            name="sku"
            defaultValue={product?.sku || `ML-${Date.now().toString().slice(-8)}`}
            required
          />
        </label>
        <label>
          Category
          <select name="category_id" defaultValue={product?.category_id ?? ""}>
            <option value="">Uncategorized</option>
            {categories
              .filter((item) => item.is_active)
              .map((item) => (
                <option value={item.category_id} key={item.category_id}>
                  {item.category_name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Description
          <textarea name="description" defaultValue={product?.description ?? ""} />
        </label>
        <div className="form-grid">
          <label>
            Price
            <input
              name="price"
              type="number"
              min="0"
              step=".01"
              defaultValue={product?.price ?? 0}
              required
            />
          </label>
          <label>
            Availability
            <select name="is_available" defaultValue={String(product?.is_available ?? true)}>
              <option value="true">Available</option>
              <option value="false">Unavailable</option>
            </select>
          </label>
        </div>
        <div className="form-grid">
          <label>
            Stock Quantity
            <input
              name="stock_quantity"
              type="number"
              min="0"
              step="1"
              defaultValue={product?.stock_quantity ?? 0}
              required
            />
          </label>
          <label>
            Low Stock Threshold
            <input
              name="low_stock_threshold"
              type="number"
              min="0"
              defaultValue={product?.low_stock_threshold ?? 5}
              required
            />
          </label>
        </div>
        <label className="check-filter" style={{ width: "max-content", marginBottom: "4px" }}>
          <input
            name="is_new_arrival"
            type="checkbox"
            defaultChecked={Boolean(product?.is_new_arrival)}
          />
          Mark as New Arrival in Customer Store
        </label>
        <p className="tax-note">
          Availability automatically reflects stock quantity: quantity greater than 0 is Available, and 0 is Out of Stock across all dashboards and the Storefront.
        </p>
        <label>
          Product Image
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (!file.type.startsWith("image/") || file.size > MAX_IMAGE_SIZE) {
                setError("Choose a PNG, JPEG, or WebP image up to 5 MB.");
                return;
              }
              setImageFile(file);
              setPreview(URL.createObjectURL(file));
              setRemoveImage(false);
            }}
          />
        </label>
        {preview && !removeImage ? (
          <div className="image-preview">
            <img src={preview} alt="Product preview" />
            <span>Image preview</span>
            <button
              type="button"
              className="text-action"
              onClick={() => {
                setImageFile(null);
                setPreview(null);
                setRemoveImage(true);
              }}
            >
              Remove
            </button>
          </div>
        ) : (
          <p className="tax-note">
            No product image selected. A placeholder will be shown unless an exact original catalog photo exists.
          </p>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button className="button secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="button" type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save Product"}
          </button>
        </div>
      </form>
    </div>
  );
}

function CategoryModal({ category, onClose, onSaved }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = {
      category_name: String(form.get("category_name") || "").trim(),
      description: String(form.get("description") || "").trim() || null,
      is_active: form.get("is_active") === "true",
    };
    if (!values.category_name) {
      setError("Category name is required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (category) {
        await adminApi.updateCategory(category.category_id, values);
      } else {
        await adminApi.createCategory(values);
      }
      onSaved();
    } catch (err) {
      setError(err?.message || "Unable to save category.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal compact-modal" onSubmit={submit} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>{category ? "Edit Category" : "Add Category"}</h2>
            <p>Saved directly to the existing categories table.</p>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <label>
          Category Name
          <input name="category_name" defaultValue={category?.category_name} required />
        </label>
        <label>
          Description
          <textarea name="description" defaultValue={category?.description ?? ""} />
        </label>
        <label>
          Status
          <select name="is_active" defaultValue={String(category?.is_active ?? true)}>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </label>
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save Category"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function Products() {
  const cached = adminApi.getCached("/api/admin/products");
  const [products, setProducts] = useState(cached?.products || []);
  const [categories, setCategories] = useState(cached?.categories || []);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [tab, setTab] = useState("products");
  const [editing, setEditing] = useState(null);
  const [editingCategory, setEditingCategory] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [message, setMessage] = useState("");

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const data = await adminApi.getProducts();
      setProducts(data.products || []);
      setCategories(data.categories || []);
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load products.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load({ silent: Boolean(adminApi.getCached("/api/admin/products")) });
  }, [load]);

  useEffect(() => {
    const onFocus = () => {
      if (!editing && !editingCategory && !viewing) {
        void load({ silent: true });
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load, editing, editingCategory, viewing]);

  const categoryMap = new Map(categories.map((item) => [item.category_id, item.category_name]));
  const shown = products.filter(
    (product) =>
      (category === "All" || product.category_id === category) &&
      `${product.product_name} ${product.sku} ${product.description ?? ""}`
        .toLowerCase()
        .includes(query.toLowerCase())
  );

  const toggleNewArrival = async (product) => {
    setError("");
    setMessage("");
    try {
      await adminApi.updateProduct(product.product_id, {
        product_name: product.product_name,
        sku: product.sku,
        is_new_arrival: !product.is_new_arrival,
      });
      setMessage(
        `${product.product_name} ${!product.is_new_arrival ? "marked as New Arrival" : "removed from New Arrivals"}.`
      );
      void load({ silent: true });
    } catch (err) {
      setError(err?.message || "Unable to update New Arrival status.");
    }
  };

  const remove = async (product) => {
    if (!window.confirm(`Permanently delete ${product.product_name}? This cannot be undone.`)) {
      return;
    }
    setError("");
    setMessage("");
    try {
      await adminApi.deleteProduct(product.product_id);
      setMessage("Product deleted.");
      void load({ silent: true });
    } catch (err) {
      setError(err?.message || "Unable to delete product.");
    }
  };

  if (loading) {
    return (
      <>
        <Header title="Product Management" subtitle="Manage your handmade clay figurines, trinket trays, buddies, charms, pricing, and New Arrivals." />
        <State title="Loading products…" detail="Reading the current catalog." />
      </>
    );
  }

  return (
    <>
      <Header
        title="Product Management"
        subtitle="Manage your handmade clay figurines, trinket trays, buddies, charms, pricing, and New Arrivals."
        action={
          <div className="header-actions">
            {tab === "products" ? (
              <button className="button" onClick={() => setEditing("new")}>
                + Add Product
              </button>
            ) : (
              <button className="button" onClick={() => setEditingCategory("new")}>
                + Add Category
              </button>
            )}
          </div>
        }
      />
      {error && <State title="Product data error" detail={error} error retry={() => void load()} />}
      {message && <div className="form-success module-message">{message}</div>}

      <div className="inventory-subnav">
        <button className={tab === "products" ? "active" : ""} onClick={() => setTab("products")}>
          Products ({products.length})
        </button>
        <button className={tab === "categories" ? "active" : ""} onClick={() => setTab("categories")}>
          Categories ({categories.length})
        </button>
      </div>

      {tab === "products" ? (
        <>
          <div className="staff-tools">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search products..."
            />
            <select value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="All">All</option>
              {categories.map((item) => (
                <option value={item.category_id} key={item.category_id}>
                  {item.category_name}
                </option>
              ))}
            </select>
          </div>

          {shown.length ? (
            <Table
              headers={["PRODUCT", "SKU", "CATEGORY", "PRICE", "STOCK", "AVAILABILITY", "NEW ARRIVAL", "UPDATED", "ACTIONS"]}
              rows={shown.map((product) => {
                const qty = Number(product.stock_quantity || 0);
                const available = qty > 0;
                return [
                  <span className="table-product">
                    <ProductImage product={product} />
                    <b>{product.product_name}</b>
                  </span>,
                  product.sku,
                  categoryMap.get(product.category_id ?? "") ?? "Uncategorized",
                  peso(product.price),
                  <Status tone={qty <= 0 ? "gray" : qty <= product.low_stock_threshold ? "yellow" : "green"}>
                    {qty} units
                  </Status>,
                  <Status tone={available ? "green" : "gray"}>
                    {available ? "Available" : "Out of Stock"}
                  </Status>,
                  <Status tone={product.is_new_arrival ? "pink" : "gray"}>
                    {product.is_new_arrival ? "New Arrival" : "Standard"}
                  </Status>,
                  dateLabel(product.updated_at),
                  <span className="row-actions">
                    <button onClick={() => setViewing(product)}>View</button>
                    <button onClick={() => setEditing(product)}>Edit</button>
                    <button onClick={() => void toggleNewArrival(product)}>
                      {product.is_new_arrival ? "Unmark New" : "Mark New"}
                    </button>
                    <button onClick={() => void remove(product)}>Delete</button>
                  </span>,
                ];
              })}
            />
          ) : (
            <div className="empty-state">No products match the selected filters.</div>
          )}
        </>
      ) : (
        <Table
          headers={["CATEGORY", "DESCRIPTION", "PRODUCTS", "STATUS", "CREATED", "ACTIONS"]}
          rows={categories.map((cat) => [
            <b>{cat.category_name}</b>,
            cat.description || "—",
            products.filter((p) => p.category_id === cat.category_id).length,
            <Status tone={cat.is_active ? "green" : "gray"}>
              {cat.is_active ? "Active" : "Inactive"}
            </Status>,
            dateLabel(cat.created_at),
            <button className="text-action" onClick={() => setEditingCategory(cat)}>
              Edit
            </button>,
          ])}
        />
      )}

      {editingCategory && (
        <CategoryModal
          category={editingCategory === "new" ? null : editingCategory}
          onClose={() => setEditingCategory(null)}
          onSaved={() => {
            setEditingCategory(null);
            setMessage("Category saved successfully.");
            void load({ silent: true });
          }}
        />
      )}

      {editing && (
        <ProductModal
          product={editing === "new" ? null : editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setMessage("Product saved successfully.");
            void load({ silent: true });
          }}
        />
      )}

      {viewing && (
        <div className="modal-backdrop" onMouseDown={() => setViewing(null)}>
          <section className="modal product-record" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="overline">{viewing.sku}</span>
                <h2>{viewing.product_name}</h2>
              </div>
              <button onClick={() => setViewing(null)}>×</button>
            </div>
            <ProductImage className="record-image" product={viewing} />
            <p>{viewing.description || "No description provided."}</p>
            <div className="order-detail-grid">
              <div>
                <small>Product ID</small>
                <b>{viewing.product_id}</b>
              </div>
              <div>
                <small>Category</small>
                <b>{categoryMap.get(viewing.category_id ?? "") ?? "Uncategorized"}</b>
              </div>
              <div>
                <small>Price</small>
                <b>{peso(viewing.price)}</b>
              </div>
              <div>
                <small>Stock</small>
                <b>{viewing.stock_quantity} units</b>
              </div>
              <div>
                <small>Low Stock At</small>
                <b>{viewing.low_stock_threshold} units</b>
              </div>
              <div>
                <small>Availability</small>
                <b>{Number(viewing.stock_quantity || 0) > 0 ? "Available" : "Out of Stock"}</b>
              </div>
              <div>
                <small>Created</small>
                <b>{dateLabel(viewing.created_at)}</b>
              </div>
              <div>
                <small>Updated</small>
                <b>{dateLabel(viewing.updated_at)}</b>
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
