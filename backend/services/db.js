import { httpError } from "../middleware/auth.js";

export const unwrap = ({ data, error }) => {
  if (error) throw httpError(error.code === "42501" ? 403 : error.code === "23503" ? 409 : 400, error.message);
  return data;
};

// Generic table access that runs as the signed-in user (req.db), so RLS applies.
export const list = (db, table, { select = "*", order, ascending = false } = {}) => {
  let q = db.from(table).select(select);
  if (order) q = q.order(order, { ascending });
  return q.then(unwrap);
};
export const getOne = async (db, table, idCol, id, select = "*") => {
  const row = unwrap(await db.from(table).select(select).eq(idCol, id).maybeSingle());
  if (!row) throw httpError(404, "Record not found.");
  return row;
};
export const create = async (db, table, values, select = "*") =>
  unwrap(await db.from(table).insert(values).select(select).single());
export const update = async (db, table, idCol, id, values, select = "*") => {
  const row = unwrap(await db.from(table).update(values).eq(idCol, id).select(select).maybeSingle());
  if (!row) throw httpError(404, "Record not found (or not permitted).");
  return row;
};
export const remove = async (db, table, idCol, id) => {
  unwrap(await db.from(table).delete().eq(idCol, id));
};
