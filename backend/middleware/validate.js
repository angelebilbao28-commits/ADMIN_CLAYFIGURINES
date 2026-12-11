import { httpError } from "./auth.js";

// Tiny schema validator: { field: { type: "string"|"number"|"boolean"|"uuid", required, min, max, enum } }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validate(schema, { partial = false } = {}) {
  return (req, _res, next) => {
    const out = {};
    const body = req.body || {};
    for (const [key, rule] of Object.entries(schema)) {
      let v = body[key];
      if (v === undefined || v === null || v === "") {
        if (rule.required && !partial) return next(httpError(400, `${key} is required.`));
        if (v === null && rule.nullable) out[key] = null;
        continue;
      }
      if (rule.type === "number") { v = Number(v); if (!Number.isFinite(v)) return next(httpError(400, `${key} must be a number.`)); }
      else if (rule.type === "boolean") { if (typeof v !== "boolean") return next(httpError(400, `${key} must be true or false.`)); }
      else if (rule.type === "uuid") { if (!UUID.test(String(v))) return next(httpError(400, `${key} must be a valid id.`)); v = String(v); }
      else { v = String(v).trim(); if (rule.max && v.length > rule.max) return next(httpError(400, `${key} is too long.`)); }
      if (rule.min !== undefined && typeof v === "number" && v < rule.min) return next(httpError(400, `${key} must be at least ${rule.min}.`));
      if (rule.enum && !rule.enum.includes(v)) return next(httpError(400, `${key} must be one of: ${rule.enum.join(", ")}.`));
      out[key] = v;
    }
    req.valid = out;
    next();
  };
}

export const validId = (req, _res, next) =>
  UUID.test(req.params.id) ? next() : next(httpError(400, "Invalid id."));
