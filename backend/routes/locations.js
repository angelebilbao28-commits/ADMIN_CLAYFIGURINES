import { Router } from "express";

const router = Router();
const PSGC_BASE = "https://psgc.gitlab.io/api";

// In-memory cache so cascading PSGC dropdowns stay instant and resilient
const cache = {
  provinces: null,
  citiesByProvince: new Map(),
  barangaysByCity: new Map(),
};

async function fetchPsgcJson(path) {
  const response = await fetch(`${PSGC_BASE}${path}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`PSGC source responded with status ${response.status}`);
  }
  return response.json();
}

function sortByName(list) {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, "en-PH"));
}

// GET /api/locations/provinces — all official PSA PSGC Philippine provinces + Metro Manila (NCR)
router.get("/provinces", async (_req, res, next) => {
  try {
    if (!cache.provinces) {
      const raw = await fetchPsgcJson("/provinces/");
      const normalized = sortByName(
        (raw || []).map((p) => ({
          code: String(p.code),
          name: String(p.name),
          regionCode: String(p.regionCode || ""),
          isRegion: false,
        }))
      );
      cache.provinces = [
        {
          code: "NCR",
          name: "Metro Manila (NCR)",
          regionCode: "130000000",
          isRegion: true,
        },
        ...normalized,
      ];
    }
    return res.json({ provinces: cache.provinces });
  } catch (err) {
    return next(err);
  }
});

// GET /api/locations/provinces/:code/cities — official cities & municipalities in selected province
router.get("/provinces/:code/cities", async (req, res, next) => {
  try {
    const code = String(req.params.code || "").trim();
    if (!/^(NCR|\d{6,10})$/.test(code)) {
      return res.status(400).json({ error: "Invalid PSGC province code." });
    }

    if (!cache.citiesByProvince.has(code)) {
      const endpoint =
        code === "NCR"
          ? "/regions/130000000/cities-municipalities/"
          : `/provinces/${encodeURIComponent(code)}/cities-municipalities/`;
      const raw = await fetchPsgcJson(endpoint);
      const cities = sortByName(
        (raw || []).map((c) => ({
          code: String(c.code),
          name: String(c.name),
          isCity: Boolean(c.isCity),
          isMunicipality: Boolean(c.isMunicipality),
        }))
      );
      cache.citiesByProvince.set(code, cities);
    }

    return res.json({ cities: cache.citiesByProvince.get(code) });
  } catch (err) {
    return next(err);
  }
});

// GET /api/locations/cities/:code/barangays — official barangays in selected city/municipality
router.get("/cities/:code/barangays", async (req, res, next) => {
  try {
    const code = String(req.params.code || "").trim();
    if (!/^\d{6,10}$/.test(code)) {
      return res.status(400).json({ error: "Invalid PSGC city/municipality code." });
    }

    if (!cache.barangaysByCity.has(code)) {
      const raw = await fetchPsgcJson(`/cities-municipalities/${encodeURIComponent(code)}/barangays/`);
      const barangays = sortByName(
        (raw || []).map((b) => ({
          code: String(b.code),
          name: String(b.name),
        }))
      );
      cache.barangaysByCity.set(code, barangays);
    }

    return res.json({ barangays: cache.barangaysByCity.get(code) });
  } catch (err) {
    return next(err);
  }
});

export default router;
