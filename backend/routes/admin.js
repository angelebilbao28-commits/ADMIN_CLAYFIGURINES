import { Router } from "express";
import {
  adjustRawMaterialStock,
  createCategory,
  createProduct,
  createRawMaterial,
  createStaff,
  createSupplier,
  deleteProduct,
  deleteRawMaterial,
  deleteStaff,
  deleteSupplier,
  getCategories,
  getCustomers,
  getDashboard,
  getInventory,
  getOrderPaymentProof,
  getOrders,
  getProducts,
  getReports,
  getSettings,
  getStaff,
  getSuppliers,
  recordInventoryMovement,
  toggleStaffStatus,
  toggleSupplierStatus,
  updateCategory,
  updateFinishedProductStock,
  updateManagerProfile,
  updateOrderLogistics,
  updateOrderStatus,
  updateOrganizationSettings,
  updateProduct,
  updateRawMaterial,
  updateStaff,
  updateSupplier,
  uploadOrganizationAsset,
  uploadProductImage,
  uploadRawMaterialImage,
  verifyOrderPayment,
} from "../controllers/adminController.js";
import { requireAuth, requireManager } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth, requireManager);

router.get("/dashboard", getDashboard);

router.get("/categories", getCategories);
router.post("/categories", createCategory);
router.put("/categories/:id", updateCategory);

router.get("/products", getProducts);
router.post("/products", createProduct);
router.post("/products/upload-image", uploadProductImage);
router.put("/products/:id", updateProduct);
router.delete("/products/:id", deleteProduct);

router.get("/customers", getCustomers);

router.get("/orders", getOrders);
router.patch("/orders/:id/status", updateOrderStatus);
router.patch("/orders/:id/logistics", updateOrderLogistics);
router.get("/orders/:id/payment-proof", getOrderPaymentProof);
router.patch("/orders/:id/payment-status", verifyOrderPayment);

router.get("/inventory", getInventory);
router.post("/inventory/movements", recordInventoryMovement);
router.put("/inventory/products/:id", updateFinishedProductStock);

router.post("/raw-materials", createRawMaterial);
router.post("/raw-materials/upload-image", uploadRawMaterialImage);
router.post("/raw-materials/:id/adjust-stock", adjustRawMaterialStock);
router.put("/raw-materials/:id", updateRawMaterial);
router.delete("/raw-materials/:id", deleteRawMaterial);

router.get("/suppliers", getSuppliers);
router.post("/suppliers", createSupplier);
router.put("/suppliers/:id", updateSupplier);
router.patch("/suppliers/:id/status", toggleSupplierStatus);
router.delete("/suppliers/:id", deleteSupplier);

router.get("/reports", getReports);

router.get("/staff", getStaff);
router.post("/staff", createStaff);
router.put("/staff/:id", updateStaff);
router.patch("/staff/:id/status", toggleStaffStatus);
router.delete("/staff/:id", deleteStaff);

router.get("/settings", getSettings);
router.put("/settings/profile", updateManagerProfile);
router.put("/settings/organization", updateOrganizationSettings);
router.post("/settings/upload-asset", uploadOrganizationAsset);

export default router;
