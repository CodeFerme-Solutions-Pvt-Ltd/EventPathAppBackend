import { getPresignedViewUrl } from './storageService.js';

/**
 * Base SQL query projection and joins for unified event retrieval without a database view.
 * Ensures clean YYYY-MM-DD date serialization directly from PostgreSQL.
 */
export const BASE_EVENT_SELECT = `
  SELECT
    e.id AS event_id,
    e.event_name,
    e.description,
    e.organized_by,
    e.mode_of_event,
    e.website_url,
    e.created_by,
    e.creator_role,
    e.status,
    e.created_at,
    e.updated_at,
    -- Schedule
    TO_CHAR(s.start_date, 'YYYY-MM-DD') AS start_date,
    TO_CHAR(s.end_date, 'YYYY-MM-DD') AS end_date,
    s.start_time,
    s.end_time,
    s.no_of_days,
    s.is_custom_dates,
    coalesce(s.event_dates, '[]'::jsonb) AS event_dates,
    coalesce(s.event_timings, '[]'::jsonb) AS event_timings,
    -- Location
    l.venue_name,
    l.address,
    l.maps_url,
    coalesce(l.location_preferences, '{}'::jsonb) AS location_preferences,
    -- Registration
    jsonb_build_object(
      'hasRegistration', coalesce(r.has_registration, false),
      'feeType', coalesce(r.fee_type, 'normal'),
      'amount', coalesce(r.amount, 0),
      'slabs', coalesce(r.slabs, '[]'::jsonb),
      'slabImageUrl', coalesce(r.slab_image_url, ''),
      'lastDateToRegister', TO_CHAR(r.last_date_to_register, 'YYYY-MM-DD'),
      'note', coalesce(r.additional_note, ''),
      'additionalNote', coalesce(r.additional_note, '')
    ) AS registration,
    -- Preferences
    coalesce(p.raw_preferences, '{}'::jsonb) AS preferences,
    coalesce(p.categories, '[]'::jsonb) AS categories,
    coalesce(p.skills, '[]'::jsonb) AS skills,
    coalesce(p.event_types, '[]'::jsonb) AS event_types,
    coalesce(p.interest_areas, '[]'::jsonb) AS interest_areas,
    -- Media (Primary image URL and all image URLs ordered by display_order via single LATERAL join)
    media.image_link AS image_link,
    coalesce(media.image_links, '[]'::jsonb) AS image_links,
    -- Contacts & Additional Details
    coalesce(c.contacts, '[]'::jsonb) AS contacts,
    coalesce(c.additional_details, '[]'::jsonb) AS additional_details
  FROM events e
  LEFT JOIN event_schedules s ON e.id = s.event_id
  LEFT JOIN event_locations l ON e.id = l.event_id
  LEFT JOIN event_registrations r ON e.id = r.event_id
  LEFT JOIN event_preferences p ON e.id = p.event_id
  LEFT JOIN event_contacts c ON e.id = c.event_id
  LEFT JOIN LATERAL (
    SELECT
      (array_agg(m.url ORDER BY m.is_primary DESC, m.display_order ASC))[1] AS image_link,
      jsonb_agg(m.url ORDER BY m.display_order ASC) AS image_links
    FROM event_media m
    WHERE m.event_id = e.id
  ) media ON true
`;

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 50;

/**
 * Parses and clamps pagination query parameters (`limit`, `cursor`, `page`).
 *
 * @param {Object} [options]
 * @param {number|string} [options.limit]
 * @param {string} [options.cursor]
 * @param {number|string} [options.page]
 * @returns {{ limit: number, cursor: { createdAt: string, id: string } | null, page: number | null, offset: number }}
 */
export function parsePaginationParams(options = {}) {
  const parsedLimit = parseInt(options.limit, 10);
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
    ? Math.min(parsedLimit, MAX_PAGE_LIMIT)
    : DEFAULT_PAGE_LIMIT;

  const decodedCursor = options.cursor ? decodeCursor(options.cursor) : null;
  const parsedPage = parseInt(options.page, 10);
  const page = !decodedCursor && Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : null;
  const offset = page ? (page - 1) * limit : 0;

  return {
    limit,
    cursor: decodedCursor,
    page,
    offset,
  };
}

/**
 * Encodes a stable keyset cursor from `(created_at, event_id)`.
 */
export function encodeCursor(row) {
  if (!row) return null;
  const createdAt = row.created_at || row.createdAt;
  const id = row.event_id || row.id || row.eventId || row.user_id || row.userId;
  if (!createdAt || !id) return null;
  const iso = createdAt instanceof Date ? createdAt.toISOString() : String(createdAt);
  return Buffer.from(JSON.stringify({ c: iso, i: String(id) }), 'utf8').toString('base64url');
}

/**
 * Decodes a keyset cursor; returns null if malformed.
 */
export function decodeCursor(cursorStr) {
  if (!cursorStr || typeof cursorStr !== 'string') return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursorStr, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.c !== 'string' || typeof parsed.i !== 'string') {
      return null;
    }
    const ts = Date.parse(parsed.c);
    if (!Number.isFinite(ts) || !parsed.i.trim()) return null;
    return { createdAt: new Date(ts).toISOString(), id: parsed.i };
  } catch (_) {
    return null;
  }
}

/**
 * Builds pagination metadata from a `limit + 1` query result.
 */
export function buildPaginationResult(rows, limit, page = null) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const hasMore = safeRows.length > limit;
  const pageRows = hasMore ? safeRows.slice(0, limit) : safeRows;
  const nextCursor = hasMore && pageRows.length > 0
    ? encodeCursor(pageRows[pageRows.length - 1])
    : null;

  return {
    pageRows,
    pagination: {
      limit,
      count: pageRows.length,
      hasMore,
      nextCursor,
      ...(page ? { page } : {}),
    },
  };
}

async function resolveViewUrl(rawUrl, requestUrlCache) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  if (requestUrlCache.has(rawUrl)) {
    return requestUrlCache.get(rawUrl);
  }
  const promise = getPresignedViewUrl(rawUrl);
  requestUrlCache.set(rawUrl, promise);
  return promise;
}

/**
 * Formats a single PostgreSQL event record into a rich model containing both
 * camelCase (Flutter frontend) and snake_case (legacy/DB) properties, with
 * fully accessible presigned S3 URLs for event posters.
 * 
 * @param {Object} row - Raw row from PostgreSQL BASE_EVENT_SELECT
 * @param {Map<string, Promise<string>>} [requestUrlCache] - Per-request deduplication map
 * @returns {Promise<Object>} Fully hydrated event object
 */
export async function formatEvent(row, requestUrlCache = new Map()) {
  if (!row) return null;

  const eventId = row.event_id || row.id || row.eventId;
  const eventName = row.event_name || row.eventName || 'Untitled Event';
  const organizedBy = row.organized_by || row.organizedBy || 'Unknown Organizer';
  const modeOfEvent = (row.mode_of_event || row.modeOfEvent || row.eventMode || 'offline').toLowerCase().trim();
  const startDate = row.start_date || row.startDate || '';
  const endDate = row.end_date || row.endDate || '';
  const startTime = row.start_time || row.startTime || '';
  const endTime = row.end_time || row.endTime || '';
  const venueName = row.venue_name || row.venueName || '';
  const address = row.address || '';
  const mapsUrl = row.maps_url || row.mapsUrl || '';
  const websiteUrl = row.website_url || row.websiteUrl || '';
  const noOfDays = Number(row.no_of_days ?? row.noOfDays ?? 1);
  const isCustomDates = row.is_custom_dates === true || row.isCustomDates === true;
  const eventDates = Array.isArray(row.event_dates) ? row.event_dates : (row.eventDates || []);
  const eventTimings = Array.isArray(row.event_timings) ? row.event_timings : (row.eventTimings || []);
  const locationPreferences = row.location_preferences || row.locationPreferences || {};
  const contacts = Array.isArray(row.contacts) ? row.contacts : [];
  const additionalDetails = Array.isArray(row.additional_details) ? row.additional_details : (row.additionalDetails || []);

  // Registration object
  const rawReg = row.registration || {};
  const registration = {
    hasRegistration: rawReg.hasRegistration === true || rawReg.has_registration === true,
    feeType: rawReg.feeType || rawReg.fee_type || 'normal',
    amount: Number(rawReg.amount || 0),
    slabs: Array.isArray(rawReg.slabs) ? rawReg.slabs : [],
    slabImageUrl: rawReg.slabImageUrl || rawReg.slab_image_url || '',
    lastDateToRegister: rawReg.lastDateToRegister || rawReg.last_date_to_register || null,
    note: rawReg.note || rawReg.additionalNote || rawReg.additional_note || '',
    additionalNote: rawReg.additionalNote || rawReg.additional_note || rawReg.note || '',
  };

  // Preferences object
  const prefs = row.preferences || row.raw_preferences || {};
  const eventTypes = row.event_types || prefs.eventTypes || prefs.eventType || [];
  const categories = row.categories || prefs.categories || prefs.category || [];
  const skills = row.skills || prefs.skills || prefs.skill || [];
  const interestAreas = row.interest_areas || prefs.interestAreas || prefs.interests || prefs.interest || [];

  // Media & Slab URLs (deduplicated per request + backed by 6-hour bounded LRU cache)
  const rawLinks = Array.isArray(row.image_links) ? row.image_links : (row.imageLinks || []);
  const rawPrimary = row.image_link || row.imageLink || (rawLinks.length > 0 ? rawLinks[0] : '');

  const [resolvedSlabUrl, imageLinks] = await Promise.all([
    registration.slabImageUrl ? resolveViewUrl(registration.slabImageUrl, requestUrlCache) : Promise.resolve(''),
    Promise.all(rawLinks.map((url) => resolveViewUrl(url, requestUrlCache))),
  ]);
  registration.slabImageUrl = resolvedSlabUrl;

  const imageLink = rawPrimary
    ? await resolveViewUrl(rawPrimary, requestUrlCache)
    : (imageLinks[0] || '');

  // Geography top-level fields for fast filtering
  const states = locationPreferences.selectedStates || [];
  const districts = locationPreferences.selectedDistricts || [];
  const state = states[0] || '';
  const district = districts[0] || '';

  return {
    // Both camelCase (Flutter) & snake_case (legacy/PostgreSQL)
    id: eventId,
    _id: eventId,
    eventId,
    event_id: eventId,

    eventName,
    event_name: eventName,

    description: row.description || '',

    organizedBy,
    organized_by: organizedBy,

    modeOfEvent,
    eventMode: modeOfEvent,
    mode_of_event: modeOfEvent,

    websiteUrl,
    website_url: websiteUrl,

    startDate,
    start_date: startDate,

    endDate,
    end_date: endDate,

    startTime,
    start_time: startTime,

    endTime,
    end_time: endTime,

    noOfDays,
    no_of_days: noOfDays,

    isCustomDates,
    is_custom_dates: isCustomDates,

    eventDates,
    event_dates: eventDates,

    eventTimings,
    event_timings: eventTimings,

    venueName,
    venue_name: venueName,

    address,

    mapsUrl,
    maps_url: mapsUrl,

    state,
    district,
    locationPreferences,
    location_preferences: locationPreferences,

    registration,
    slabImageUrl: registration.slabImageUrl || '',
    slab_image_url: registration.slabImageUrl || '',

    preferences: prefs,
    eventTypes,
    categories,
    skills,
    interestAreas,
    interests: interestAreas,

    imageLink,
    image_link: imageLink,

    imageLinks,
    image_links: imageLinks,

    contacts,
    additionalDetails,
    additional_details: additionalDetails,

    status: row.status || 'approved',
    createdBy: row.created_by || row.createdBy || null,
    created_by: row.created_by || null,
    creatorRole: row.creator_role || row.creatorRole || 'user',
    creator_role: row.creator_role || 'user',

    createdAt: row.created_at || row.createdAt,
    created_at: row.created_at || row.createdAt,
    updatedAt: row.updated_at || row.updatedAt,
    updated_at: row.updated_at || row.updatedAt,
  };
}

/**
 * Hydrates an array of PostgreSQL event rows into the canonical format.
 * 
 * @param {Array<Object>} rows - Array of raw rows from PostgreSQL BASE_EVENT_SELECT
 * @returns {Promise<Array<Object>>} Formatted events
 */
export async function formatEvents(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const requestUrlCache = new Map();
  return await Promise.all(rows.map((row) => formatEvent(row, requestUrlCache)));
}

export default {
  BASE_EVENT_SELECT,
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  parsePaginationParams,
  encodeCursor,
  decodeCursor,
  buildPaginationResult,
  formatEvent,
  formatEvents,
};
