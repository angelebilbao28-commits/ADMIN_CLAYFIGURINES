import "./config/supabase.js";
import cors from "cors";
import express from "express";
import { supabaseAdmin } from "./config/supabase.js";
import adminRouter from "./routes/admin.js";
import adminAuthRouter from "./routes/adminAuth.js";
import locationsRouter from "./routes/locations.js";
import storeAuthRouter from "./routes/storeAuth.js";
import storeCatalogRouter from "./routes/storeCatalog.js";
import storeOrdersRouter from "./routes/storeOrders.js";
import superAdminRouter from "./routes/superAdmin.js";
import superAdminAuthRouter from "./routes/superAdminAuth.js";

const app = express();
const port = Number(process.env.PORT || 3001);

const configuredOrigins = [process.env.FRONTEND_URL, process.env.STOREFRONT_URL]
  .filter(Boolean)
  .flatMap((value) => value.split(","))
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const allowedOrigins = new Set([
  ...configuredOrigins,
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5174",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:4174",
  "http://127.0.0.1:4174",
]);

function isAllowedOrigin(origin) {
  if (!origin || allowedOrigins.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol === "https:" &&
      parsed.hostname.endsWith(".vercel.app") &&
      (parsed.hostname.includes("store-clayfigurines") ||
        parsed.hostname.includes("miniliha") ||
        parsed.hostname.includes("minilikha"))
    ) {
      return true;
    }
  } catch {
    // Ignore malformed origin
  }
  return false;
}

app.use(
  cors({
    origin(origin, callback) {
      if (isAllowedOrigin(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Origin not allowed by CORS."));
    },
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization"],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  })
);

app.use(express.json({ limit: "8mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", service: "minilikha-unified-server" });
});

app.get("/api/health/db", async (_req, res) => {
  const { error } = await supabaseAdmin
    .from("categories")
    .select("category_id", { head: true, count: "exact" });
  if (error) {
    return res.status(503).json({ status: "error", message: error.message });
  }
  return res.json({ status: "ok", database: "connected" });
});

// Public Philippine PSGC locations API
app.use("/api/locations", locationsRouter);

// Storefront API routes (compatible with angele frontend)
app.use("/api", storeCatalogRouter);
app.use("/api/auth", storeAuthRouter);
app.use("/api/orders", storeOrdersRouter);

// Admin API routes (ORG management system, manager-only)
app.use("/api/admin/auth", adminAuthRouter);
app.use("/api/admin", adminRouter);

// Super Admin API routes (MINILIKHA parent system)
app.use("/api/super-admin/auth", superAdminAuthRouter);
app.use("/api/super-admin", superAdminRouter);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found." });
});

// Centralized JSON error handler
app.use((err, _req, res, _next) => {
  console.error("[MINILIKHA Server Error]", err);
  const status = err.status || 500;
  res.status(status).json({
    error: err.message || "Internal server error.",
    ...(err.details ? { details: err.details } : {}),
  });
});

app.listen(port, () => {
  console.log(`MINILIKHA Unified API server running at http://localhost:${port}`);
});
