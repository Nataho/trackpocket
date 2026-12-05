import { nowIso } from '../dates.js';
import { ValidationError } from '../validation.js';

export function listCategories(db, { includeArchived = false, kind = null } = {}) {
  const conditions = [];
  const params = [];
  if (!includeArchived) conditions.push('archived = 0');
  if (kind) {
    conditions.push('kind = ?');
    params.push(kind);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM records r WHERE r.category_id = c.id) AS record_count
       FROM categories c
       ${where}
       ORDER BY c.archived ASC, c.kind ASC, c.sort ASC, c.id ASC`
    )
    .all(...params);
}

export function getCategory(db, categoryId) {
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId) || null;
}

export function createCategory(db, { kind, name, icon }) {
  const stamp = nowIso();
  const sort = db
    .prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS next FROM categories WHERE kind = ?')
    .get(kind).next;
  const result = db
    .prepare(
      'INSERT INTO categories (kind, name, icon, archived, sort, created_at) VALUES (?, ?, ?, 0, ?, ?)'
    )
    .run(kind, name, icon, sort, stamp);
  return Number(result.lastInsertRowid);
}

export function updateCategory(db, categoryId, { kind, name, icon, archived }) {
  const existing = getCategory(db, categoryId);
  if (!existing) throw new ValidationError('That category does not exist.', 404);
  if (existing.kind !== kind) {
    const used = Number(
      db.prepare('SELECT COUNT(*) AS n FROM records WHERE category_id = ?').get(categoryId).n
    );
    if (used > 0) {
      throw new ValidationError('This category is used by records, so its type cannot change.');
    }
  }
  db.prepare('UPDATE categories SET kind = ?, name = ?, icon = ?, archived = ? WHERE id = ?').run(
    kind,
    name,
    icon,
    archived ? 1 : 0,
    categoryId
  );
  return getCategory(db, categoryId);
}

export function deleteCategory(db, categoryId) {
  const existing = getCategory(db, categoryId);
  if (!existing) throw new ValidationError('That category does not exist.', 404);
  const used = Number(
    db.prepare('SELECT COUNT(*) AS n FROM records WHERE category_id = ?').get(categoryId).n
  );
  if (used > 0) {
    throw new ValidationError('This category is used by records. Archive it instead.');
  }
  db.prepare('DELETE FROM categories WHERE id = ?').run(categoryId);
}
