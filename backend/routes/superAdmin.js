import { Router } from "express";
import {
  getSuperAdminOrderPaymentProof,
  getSuperAdminOverview,
  updateSuperAdminOrganization,
} from "../controllers/superAdminController.js";
import { requireAuth, requireSuperAdmin } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth, requireSuperAdmin);

router.get("/overview", getSuperAdminOverview);
router.get("/orders/:id/payment-proof", getSuperAdminOrderPaymentProof);
router.put("/organizations/:id", updateSuperAdminOrganization);

export default router;
