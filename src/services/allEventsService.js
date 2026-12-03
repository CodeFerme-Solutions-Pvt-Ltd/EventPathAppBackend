import { query } from '../config/db.js';
import {
  BASE_EVENT_SELECT,
  formatEvents,
  parsePaginationParams,
  buildPaginationResult,
} from './eventQueryHelper.js';

/**
 * Service function for All Events:
 * Fetches approved events ordered by creation date descending with DB-level pagination.
 *
 * @param {Object} [paginationOptions] - { limit, cursor, page }
 * @returns {Promise<{ events: Array<Object>, pagination: Object }>}
 */
export async function getAllEvents(paginationOptions = {}) {
  const { limit, cursor, page, offset } = parsePaginationParams(paginationOptions);

  const params = [];
  const whereClauses = [`e.status IN ('approved', 'accepted')`];

  if (cursor) {
    params.push(cursor.createdAt, cursor.id);
    whereClauses.push(`(e.created_at, e.id) < ($${params.length - 1}::timestamptz, $${params.length}::varchar)`);
  }

  params.push(limit + 1);
  const limitParam = `$${params.length}`;

  let offsetClause = '';
  if (!cursor && offset > 0) {
    params.push(offset);
    offsetClause = ` OFFSET $${params.length}`;
  }

  const sql = `
    ${BASE_EVENT_SELECT}
    WHERE ${whereClauses.join(' AND ')}
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT ${limitParam}${offsetClause};
  `;

  const res = await query(sql, params);
  const { pageRows, pagination } = buildPaginationResult(res.rows, limit, page);
  const events = await formatEvents(pageRows);

  return { events, pagination };
}

export default {
  getAllEvents,
};
