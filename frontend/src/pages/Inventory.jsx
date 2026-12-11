import { useCallback, useEffect, useState } from "react";
import { Header, Kpi, ProductImage, State, Status, Table, dateLabel, peso } from "../components/UI";
import adminApi from "../services/api";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;

function MaterialImage({ material }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [material?.image_url]);

  if (!material?.image_url || broken) {
    return <span className="stock-placeholder" aria-label="No material image" />;
  }
  return (
    <img
      src={material.image_url}
      alt={material.material_name || "Raw Material"}
      onError={() => setBroken(true)}
    />
  );
}

function RawMaterialModal({ material, suppliers = [], onClose, onSaved }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [imageFile, setImageFile] = useState(null);
  const [preview, setPreview] = useState(material?.image_url || null);
  const [removeImage, setRemoveImage] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    const materialId = material?.material_id ?? crypto.randomUUID();
    const selectedSupplierId = String(form.get("supplier_id") || "").trim() || null;
    const matchedSupplier = selectedSupplierId
      ? suppliers.find((s) => String(s.supplier_id) === selectedSupplierId)
      : null;

    const values = {
      material_id: materialId,
      material_name: String(form.get("material_name") || "").trim(),
      material_category: String(form.get("material_category") || "").trim(),
      description: String(form.get("description") || "").trim(),
      unit_of_measure: String(form.get("unit_of_measure") || "").trim(),
      minimum_stock_level: Number(form.get("minimum_stock_level")),
      cost_per_unit: Number(form.get("cost_per_unit")),
      quantity_available: Number(form.get("quantity_available")),
      supplier_id: selectedSupplierId,
      supplier_name: matchedSupplier?.supplier_name || null,
      image_url: removeImage ? null : material?.image_url ?? null,
      image_removed: removeImage,
    };

    try {
      if (imageFile) {
        const uploaded = await adminApi.uploadRawMaterialImage(imageFile, materialId);
        values.image_url = uploaded.url;
        values.image_removed = false;
      }
      if (material) {
        await adminApi.updateRawMaterial(material.material_id, values);
      } else {
        await adminApi.createRawMaterial(values);
      }
      onSaved();
    } catch (err) {
      setError(err?.message || "Unable to save raw material.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal" onSubmit={submit} onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>{material ? "Edit Raw Material" : "Add Raw Material"}</h2>
            <p>Saved directly to raw_materials and Supabase Storage.</p>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <label>
          Material Name
          <input name="material_name" defaultValue={material?.material_name} required />
        </label>
        <div className="form-grid">
          <label>
            Category
            <input name="material_category" defaultValue={material?.material_category} required />
          </label>
          <label>
            Unit of Measure
            <input name="unit_of_measure" defaultValue={material?.unit_of_measure} required />
          </label>
        </div>
        <label>
          Description
          <textarea
            name="description"
            defaultValue={material?.description ?? ""}
            placeholder="Material specifications, grade, or color"
          />
        </label>
        <div className="form-grid">
          <label>
            Quantity Available
            <input
              name="quantity_available"
              type="number"
              min="0"
              step=".01"
              defaultValue={material?.quantity_available ?? 0}
              required
            />
          </label>
          <label>
            Reorder Level (Minimum)
            <input
              name="minimum_stock_level"
              type="number"
              min="0"
              step=".01"
              defaultValue={material?.minimum_stock_level ?? 0}
              required
            />
          </label>
        </div>
        <div className="form-grid">
          <label>
            Unit Cost
            <input
              name="cost_per_unit"
              type="number"
              min="0"
              step=".01"
              defaultValue={material?.cost_per_unit ?? 0}
              required
            />
          </label>
          <label>
            Supplier
            <select name="supplier_id" defaultValue={material?.supplier_id ?? ""}>
              <option value="">No supplier assigned</option>
              {suppliers
                .filter((s) => s.status === "Active" || s.supplier_id === material?.supplier_id)
                .map((s) => (
                  <option key={s.supplier_id} value={s.supplier_id}>
                    {s.supplier_name}
                    {s.company ? ` (${s.company})` : ""}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <label>
          Material Image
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
            <img src={preview} alt="Material preview" />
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
          <p className="tax-note">No material picture selected yet.</p>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save Material"}
          </button>
        </div>
      </form>
    </div>
  );
}

function MaterialViewModal({ material, onClose, onAdjust, onEdit }) {
  if (!material) return null;
  const available = Number(material.quantity_available ?? 0);
  const reorder = Number(material.minimum_stock_level ?? 0);
  const unitCost = Number(material.cost_per_unit ?? 0);
  const totalCost = material.total_cost !== undefined ? Number(material.total_cost) : available * unitCost;
  const statusLabel = available <= 0 ? "Out of Stock" : available <= reorder ? "Low Stock" : "Sufficient";
  const tone = available <= 0 ? "gray" : available <= reorder ? "yellow" : "green";

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className="modal product-record" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <span className="overline">MATERIAL ID: {material.material_id}</span>
            <h2>{material.material_name}</h2>
            <p>{material.material_category}</p>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        {material.image_url ? (
          <img className="record-image" src={material.image_url} alt={material.material_name} />
        ) : (
          <div className="empty-state">No material photo uploaded yet.</div>
        )}
        <p>{material.description || "No description provided."}</p>
        <div className="order-detail-grid">
          <div>
            <small>Quantity Available</small>
            <b>
              {available} {material.unit_of_measure}
            </b>
          </div>
          <div>
            <small>Reorder Level</small>
            <b>
              {reorder} {material.unit_of_measure}
            </b>
          </div>
          <div>
            <small>Unit Cost</small>
            <b>{peso(unitCost)}</b>
          </div>
          <div>
            <small>Total Cost</small>
            <b>{peso(totalCost)}</b>
          </div>
          <div>
            <small>Stock Status</small>
            <Status tone={tone}>{statusLabel}</Status>
          </div>
          <div>
            <small>Date Added</small>
            <b>{dateLabel(material.created_at)}</b>
          </div>
          <div className="full">
            <small>Supplier</small>
            <b>{material.supplier?.supplier_name || material.supplier_name || "Unassigned"}</b>
            {material.supplier && (
              <span style={{ fontSize: "11px", color: "var(--muted)" }}>
                {material.supplier.supplier_category || "Supplier"}
                {material.supplier.contact_person ? ` · Contact: ${material.supplier.contact_person}` : ""}
                {material.supplier.contact_number ? ` · ${material.supplier.contact_number}` : ""}
                {material.supplier.payment_terms ? ` · Terms: ${material.supplier.payment_terms}` : ""}
              </span>
            )}
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={() => onAdjust("receive")}>
            + Receive Stock
          </button>
          <button type="button" className="button secondary" onClick={() => onAdjust("use")}>
            Use in Production
          </button>
          <button type="button" className="button" onClick={onEdit}>
            Edit Material
          </button>
        </div>
      </section>
    </div>
  );
}

function MaterialStockAdjustModal({ material, mode, products = [], onClose, onSaved }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [quantity, setQuantity] = useState("");
  const [productId, setProductId] = useState("");
  const [producedUnits, setProducedUnits] = useState("");
  const available = Number(material?.quantity_available ?? 0);

  const submit = async (event) => {
    event.preventDefault();
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      setError("Quantity must be greater than zero.");
      return;
    }
    if (mode === "use" && qty > available) {
      setError(
        `Cannot deduct ${qty} ${material.unit_of_measure}: only ${available} ${material.unit_of_measure} available.`
      );
      return;
    }
    if (mode === "use" && productId && (!Number.isInteger(Number(producedUnits)) || Number(producedUnits) <= 0)) {
      setError("Enter a whole number greater than 0 for produced finished units.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      await adminApi.adjustRawMaterialStock(material.material_id, {
        mode,
        quantity: qty,
        ...(mode === "use" && productId ? { product_id: productId, produced_units: Number(producedUnits) } : {}),
      });
      onSaved(mode === "receive" ? "Raw material stock received." : "Production material usage recorded.");
    } catch (err) {
      setError(err?.message || "Unable to update raw material stock.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal compact-modal" onSubmit={submit} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>{mode === "receive" ? "Receive Raw Material Stock" : "Use Raw Material in Production"}</h2>
            <p>
              {material.material_name} · Current stock: {available} {material.unit_of_measure}
            </p>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <label>
          {mode === "receive" ? `Quantity Received (${material.unit_of_measure})` : `Quantity Used (${material.unit_of_measure})`}
          <input
            type="number"
            step="0.01"
            min="0.01"
            max={mode === "use" ? available : undefined}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            required
          />
        </label>
        {mode === "use" && (
          <>
            <label>
              Link Produced Finished Product (Optional)
              <select value={productId} onChange={(e) => setProductId(e.target.value)}>
                <option value="">Deduct raw material only</option>
                {products.map((p) => (
                  <option key={p.product_id} value={p.product_id}>
                    {p.product_name} (current: {p.stock_quantity} pcs)
                  </option>
                ))}
              </select>
            </label>
            {productId && (
              <label>
                Finished Figurine Units Produced
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={producedUnits}
                  onChange={(e) => setProducedUnits(e.target.value)}
                  required
                />
              </label>
            )}
          </>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={saving}>
            {saving ? "Saving…" : mode === "receive" ? "Add Stock" : "Deduct Stock"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function Inventory() {
  const cached = adminApi.getCached("/api/admin/inventory");
  const [products, setProducts] = useState(cached?.products || []);
  const [categories, setCategories] = useState(cached?.categories || []);
  const [materials, setMaterials] = useState(cached?.raw_materials || []);
  const [suppliers, setSuppliers] = useState(cached?.suppliers || []);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null);
  const [editingMaterial, setEditingMaterial] = useState(null);
  const [viewingMaterial, setViewingMaterial] = useState(null);
  const [adjustingMaterial, setAdjustingMaterial] = useState(null);
  const [materialQuery, setMaterialQuery] = useState("");
  const [materialCategoryFilter, setMaterialCategoryFilter] = useState("All");
  const [materialStatusFilter, setMaterialStatusFilter] = useState("All");
  const [tab, setTab] = useState("products");
  const [savingStock, setSavingStock] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await adminApi.getInventory();
      setProducts(data.products || []);
      setCategories(data.categories || []);
      setMaterials(data.raw_materials || []);
      setSuppliers(data.suppliers || []);
      setError("");
    } catch (err) {
      if (!silent) setError(err?.message || "Unable to load inventory.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load({ silent: Boolean(adminApi.getCached("/api/admin/inventory")) });
  }, [load]);

  useEffect(() => {
    const onFocus = () => {
      if (!editing && !editingMaterial) {
        void load({ silent: true });
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load, editing, editingMaterial]);

  const removeMaterial = async (material) => {
    if (!window.confirm(`Delete raw material "${material.material_name}"?`)) return;
    setError("");
    setMessage("");
    try {
      await adminApi.deleteRawMaterial(material.material_id);
      setMessage("Raw material deleted.");
      void load({ silent: true });
    } catch (err) {
      setError(err?.message || "Unable to delete raw material.");
    }
  };

  const toggle = async (product) => {
    setError("");
    setMessage("");
    try {
      await adminApi.updateProduct(product.product_id, {
        product_name: product.product_name,
        sku: product.sku,
        is_available: !product.is_available,
      });
      setMessage("Product status updated.");
      void load({ silent: true });
    } catch (err) {
      setError(err?.message || "Unable to update product availability.");
    }
  };

  const saveFinishedStock = async (event) => {
    event.preventDefault();
    if (!editing) return;
    const form = new FormData(event.currentTarget);
    const nextQuantity = Number(form.get("stock_quantity"));
    const nextThreshold = Number(form.get("low_stock_threshold"));
    if (
      !Number.isFinite(nextQuantity) ||
      nextQuantity < 0 ||
      !Number.isFinite(nextThreshold) ||
      nextThreshold < 0
    ) {
      setError("Stock and minimum stock must be valid non-negative values.");
      return;
    }

    setSavingStock(true);
    setError("");
    setMessage("");
    try {
      await adminApi.updateFinishedStock(editing.product_id, {
        stock_quantity: nextQuantity,
        low_stock_threshold: nextThreshold,
      });
      setEditing(null);
      setMessage("Finished product stock saved and synchronized.");
      void load({ silent: true });
    } catch (err) {
      setError(err?.message || "Unable to update finished stock.");
    } finally {
      setSavingStock(false);
    }
  };

  if (loading) {
    return (
      <>
        <Header title="Inventory & Raw Materials" subtitle="Track ready-to-ship clay figurines alongside air dry clay, resin, paint, and studio supplies." />
        <State title="Loading inventory…" detail="Reading existing product records." />
      </>
    );
  }

  const categoryMap = new Map(categories.map((item) => [item.category_id, item.category_name]));
  const lowStock = products.filter((product) => product.stock_quantity <= product.low_stock_threshold);
  const availableProductsCount = products.filter((product) => Number(product.stock_quantity || 0) > 0).length;
  const rawWithStock = materials.map((material) => {
    const available = Number(material.quantity_available ?? 0);
    const reorder = Number(material.minimum_stock_level ?? 0);
    const unitCost = Number(material.cost_per_unit ?? 0);
    const totalCost = material.total_cost !== undefined ? Number(material.total_cost) : Number((available * unitCost).toFixed(2));
    const stockStatus = available <= 0 ? "Out of Stock" : available <= reorder ? "Low Stock" : "Sufficient";
    return {
      ...material,
      available,
      unitCost,
      totalCost,
      stockStatus,
    };
  });
  const totalMaterialValue = rawWithStock.reduce((sum, m) => sum + m.totalCost, 0);
  const materialCategories = ["All", ...new Set(rawWithStock.map((m) => m.material_category).filter(Boolean))];
  const filteredMaterials = rawWithStock.filter((m) => {
    const matchesCat = materialCategoryFilter === "All" || m.material_category === materialCategoryFilter;
    const matchesStatus = materialStatusFilter === "All" || m.stockStatus === materialStatusFilter;
    const matchesQuery = `${m.material_id} ${m.material_name} ${m.material_category} ${m.description ?? ""} ${m.supplier_name ?? ""}`
      .toLowerCase()
      .includes(materialQuery.toLowerCase());
    return matchesCat && matchesStatus && matchesQuery;
  });
  const lowMaterials = rawWithStock.filter(
    (material) => material.available <= Number(material.minimum_stock_level ?? 0)
  );

  return (
    <>
      <Header
        title="Inventory & Raw Materials"
        subtitle="Track ready-to-ship clay figurines alongside air dry clay, resin, paint, and studio supplies."
        action={
          <div className="header-actions">
            <button className="button secondary" type="button" onClick={() => void load()}>
              Refresh
            </button>
          </div>
        }
      />
      {error && <State title="Inventory error" detail={error} error retry={() => void load()} />}
      {message && <div className="form-success module-message">{message}</div>}

      <div className="kpi-row three">
        <Kpi
          label="Finished Product Units"
          value={String(products.reduce((sum, item) => sum + Number(item.stock_quantity || 0), 0))}
          detail={`${lowStock.length} products low in stock`}
        />
        <Kpi
          label="Available Products"
          value={String(availableProductsCount)}
          detail={`Out of ${products.length} catalog items`}
        />
        <Kpi
          label="Raw Materials"
          value={String(materials.length)}
          detail={`${lowMaterials.length} low · Total value ${peso(totalMaterialValue)}`}
        />
      </div>

      <div className="inventory-subnav">
        <button className={tab === "products" ? "active" : ""} onClick={() => setTab("products")}>
          Finished Products
        </button>
        <button className={tab === "materials" ? "active" : ""} onClick={() => setTab("materials")}>
          Raw Materials
        </button>
      </div>

      {tab === "products" && (
        <>
          {lowStock.length > 0 && (
            <div className="material-alert-panel">
              <div>
                <b>Finished Product Low Stock</b>
                <span>{lowStock.length} products need attention</span>
              </div>
              {lowStock.map((product) => (
                <button key={product.product_id} onClick={() => setEditing(product)}>
                  <strong>{product.product_name}</strong>
                  <small>
                    {product.stock_quantity} units remaining · threshold {product.low_stock_threshold}
                  </small>
                  <Status tone="yellow">
                    {product.stock_quantity <= 0 ? "Out of Stock" : "Low Stock"}
                  </Status>
                </button>
              ))}
            </div>
          )}
          <Table
            headers={[
              "PRODUCT ID",
              "PRODUCT",
              "SKU",
              "CATEGORY",
              "ON HAND",
              "LOW STOCK AT",
              "STATUS",
              "LEVEL",
              "ACTIONS",
            ]}
            rows={products.map((product) => [
              product.product_id,
              <span className="table-product">
                <ProductImage product={product} />
                <b>{product.product_name}</b>
              </span>,
              product.sku,
              categoryMap.get(product.category_id ?? "") ?? "Uncategorized",
              product.stock_quantity,
              product.low_stock_threshold,
              <Status
                tone={
                  Number(product.stock_quantity || 0) <= 0
                    ? "gray"
                    : Number(product.stock_quantity || 0) <= Number(product.low_stock_threshold ?? 0)
                      ? "yellow"
                      : "green"
                }
              >
                {Number(product.stock_quantity || 0) <= 0
                  ? "Out of Stock"
                  : Number(product.stock_quantity || 0) <= Number(product.low_stock_threshold ?? 0)
                    ? "Available (Low Stock)"
                    : "Available"}
              </Status>,
              <div className="stock-meter">
                <div>
                  <span
                    className={product.stock_quantity <= product.low_stock_threshold ? "low" : ""}
                    style={{
                      width: `${Math.min(
                        100,
                        (product.stock_quantity / Math.max(1, product.low_stock_threshold * 2)) * 100
                      )}%`,
                    }}
                  />
                </div>
                <small>{product.stock_quantity} units</small>
              </div>,
              <span className="row-actions">
                <button onClick={() => setEditing(product)}>Edit Stock</button>
                <button onClick={() => void toggle(product)}>
                  {product.is_available ? "Disable" : "Enable"}
                </button>
              </span>,
            ])}
          />
        </>
      )}

      {tab === "materials" && (
        <>
          {lowMaterials.length > 0 && (
            <div className="material-alert-panel">
              <div>
                <b>Raw Material Low Stock</b>
                <span>{lowMaterials.length} materials need attention</span>
              </div>
              {lowMaterials.map((material) => (
                <button key={material.material_id} onClick={() => setEditingMaterial(material)}>
                  <strong>{material.material_name}</strong>
                  <small>
                    {material.available} {material.unit_of_measure} available · minimum{" "}
                    {material.minimum_stock_level}
                  </small>
                  <Status tone="yellow">
                    {material.available <= 0 ? "Out of Stock" : "Low Stock"}
                  </Status>
                </button>
              ))}
            </div>
          )}
          <div className="section-title">
            <div>
              <h2>Raw Materials</h2>
              <p>Live raw material quantities, photos, costs, and supplier links synced with Supabase.</p>
            </div>
            <button className="button" onClick={() => setEditingMaterial("new")}>
              + Add Material
            </button>
          </div>
          <div className="material-toolbar">
            <input
              value={materialQuery}
              onChange={(e) => setMaterialQuery(e.target.value)}
              placeholder="Search material ID, name, description, or supplier..."
            />
            <select value={materialCategoryFilter} onChange={(e) => setMaterialCategoryFilter(e.target.value)}>
              {materialCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === "All" ? "All Categories" : cat}
                </option>
              ))}
            </select>
            <select value={materialStatusFilter} onChange={(e) => setMaterialStatusFilter(e.target.value)}>
              <option value="All">All Stock Status</option>
              <option value="Sufficient">Sufficient</option>
              <option value="Low Stock">Low Stock</option>
              <option value="Out of Stock">Out of Stock</option>
            </select>
          </div>
          <Table
            headers={[
              "MATERIAL ID & NAME",
              "PHOTO",
              "DESCRIPTION & CATEGORY",
              "QUANTITY & UNIT",
              "UNIT COST",
              "TOTAL COST",
              "REORDER LEVEL",
              "STOCK STATUS",
              "SUPPLIER",
              "DATE ADDED",
              "ACTIONS",
            ]}
            rows={filteredMaterials.map((material) => [
              <span>
                <b>{material.material_name}</b>
                <small className="block" style={{ color: "var(--muted)" }}>
                  ID: {String(material.material_id).slice(0, 8)}
                </small>
              </span>,
              <span className="table-product">
                <MaterialImage material={material} />
              </span>,
              <span>
                <b>{material.material_category}</b>
                {material.description && (
                  <small className="block" style={{ color: "var(--muted)" }}>
                    {material.description}
                  </small>
                )}
              </span>,
              `${material.available} ${material.unit_of_measure}`,
              peso(material.unitCost),
              <b>{peso(material.totalCost)}</b>,
              `${material.minimum_stock_level} ${material.unit_of_measure}`,
              <Status
                tone={
                  material.stockStatus === "Out of Stock"
                    ? "gray"
                    : material.stockStatus === "Low Stock"
                      ? "yellow"
                      : "green"
                }
              >
                {material.stockStatus}
              </Status>,
              material.supplier?.supplier_name || material.supplier_name || "Unassigned",
              dateLabel(material.created_at),
              <span className="row-actions">
                <button type="button" onClick={() => setViewingMaterial(material)}>
                  View
                </button>
                <button type="button" onClick={() => setAdjustingMaterial({ material, mode: "receive" })}>
                  Receive
                </button>
                <button type="button" onClick={() => setAdjustingMaterial({ material, mode: "use" })}>
                  Use
                </button>
                <button type="button" onClick={() => setEditingMaterial(material)}>
                  Edit
                </button>
                <button type="button" onClick={() => void removeMaterial(material)}>
                  Delete
                </button>
              </span>,
            ])}
          />
        </>
      )}

      {editing && (
        <div className="modal-backdrop" onMouseDown={() => setEditing(null)}>
          <form
            className="modal compact-modal"
            onSubmit={saveFinishedStock}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h2>Update Finished Stock</h2>
                <p>
                  {editing.product_name} · {editing.sku}
                </p>
              </div>
              <button type="button" onClick={() => setEditing(null)}>
                ×
              </button>
            </div>
            <label>
              Stock Quantity
              <input
                name="stock_quantity"
                type="number"
                min="0"
                defaultValue={editing.stock_quantity}
                required
              />
            </label>
            <label>
              Low Stock Threshold
              <input
                name="low_stock_threshold"
                type="number"
                min="0"
                defaultValue={editing.low_stock_threshold}
                required
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="button secondary" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button className="button" type="submit" disabled={savingStock}>
                {savingStock ? "Saving…" : "Save Stock"}
              </button>
            </div>
          </form>
        </div>
      )}

      {editingMaterial && (
        <RawMaterialModal
          material={editingMaterial === "new" ? null : editingMaterial}
          suppliers={suppliers}
          onClose={() => setEditingMaterial(null)}
          onSaved={() => {
            setEditingMaterial(null);
            setMessage("Raw material saved and synchronized.");
            void load({ silent: true });
          }}
        />
      )}

      {viewingMaterial && (
        <MaterialViewModal
          material={viewingMaterial}
          onClose={() => setViewingMaterial(null)}
          onAdjust={(mode) => {
            const target = viewingMaterial;
            setViewingMaterial(null);
            setAdjustingMaterial({ material: target, mode });
          }}
          onEdit={() => {
            const target = viewingMaterial;
            setViewingMaterial(null);
            setEditingMaterial(target);
          }}
        />
      )}

      {adjustingMaterial && (
        <MaterialStockAdjustModal
          material={adjustingMaterial.material}
          mode={adjustingMaterial.mode}
          products={products}
          onClose={() => setAdjustingMaterial(null)}
          onSaved={(msg) => {
            setAdjustingMaterial(null);
            setMessage(msg);
            void load({ silent: true });
          }}
        />
      )}
    </>
  );
}
