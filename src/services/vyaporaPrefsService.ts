// -----------------------------------------------------------------------------
// src/services/vyaporaPrefsService.ts — each user's OWN Vyapora view.
//
// Nothing here changes the shared marketplace: hiding a category only hides
// it for you, deleting a folder never touches anyone's listings, and a
// category suggestion waits for the team before anything goes public.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { getTaxonomy, normLang, requireCategory } from "./vyaporaTaxonomy.js";
import { findBannedWord } from "./vyaporaCatalog.js";
import { logAudit } from "../logger.js";

export type Role = "buyer" | "seller";
export class PrefsError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const fail = (status: number, message: string): never => { throw new PrefsError(status, message); };

export const PREF_LIMITS = { pinned: 12, folders: 50, folderItems: 500, suggestionsPerDay: 5 };

interface PrefRow { category_id: string; visible: boolean; pinned: boolean; position: number }

/** One role's list: every active category in display order (pinned first), with shown/pinned flags. */
async function roleView(userId: string, role: Role, setUpAt: string | null) {
  const t = await getTaxonomy();
  const active = t.categories.filter((c) => c.is_active);
  const rows = (await pool.query<PrefRow>(`SELECT category_id, visible, pinned, position FROM vyapora_category_prefs WHERE user_id=$1 AND role=$2`, [userId, role])).rows;
  const custom = rows.length > 0;
  const by = new Map(rows.map((r) => [r.category_id, r]));
  const items = active.map((c, i) => {
    const r = by.get(c.id);
    // No saved choice yet: everything shown in catalogue order. With saved choices,
    // a category the platform adds later starts hidden until you pick it.
    return { categoryId: c.id, visible: r ? r.visible : !custom, pinned: r?.pinned ?? false, position: r ? r.position : 10_000 + i };
  });
  items.sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.position - b.position);
  return { setUp: !!setUpAt || custom, customised: custom, items: items.map(({ position: _p, ...x }) => x) };
}

export async function getMySettings(userId: string) {
  const s = (await pool.query<{ language: string; buyer_setup_at: string | null; seller_setup_at: string | null }>(
    `SELECT language, buyer_setup_at, seller_setup_at FROM vyapora_user_settings WHERE user_id=$1`, [userId])).rows[0];
  return {
    language: s?.language || null,
    buyer: await roleView(userId, "buyer", s?.buyer_setup_at ?? null),
    seller: await roleView(userId, "seller", s?.seller_setup_at ?? null),
  };
}

export async function setLanguage(userId: string, language: string) {
  const lang = normLang(language);
  await pool.query(
    `INSERT INTO vyapora_user_settings (user_id, language) VALUES ($1,$2)
     ON CONFLICT (user_id) DO UPDATE SET language=EXCLUDED.language, updated_at=now()`, [userId, lang]);
  return lang;
}

async function markSetUp(userId: string, role: Role) {
  const col = role === "buyer" ? "buyer_setup_at" : "seller_setup_at";
  await pool.query(
    `INSERT INTO vyapora_user_settings (user_id, ${col}) VALUES ($1, now())
     ON CONFLICT (user_id) DO UPDATE SET ${col}=COALESCE(vyapora_user_settings.${col}, now()), updated_at=now()`, [userId]);
}

/**
 * Save a role's choices. `items` order = display order; categories not
 * listed are hidden. Only this user's view changes.
 */
export async function saveCategoryPrefs(userId: string, role: Role, items: { categoryId: string; visible: boolean; pinned?: boolean }[]) {
  const t = await getTaxonomy();
  const seen = new Set<string>();
  const clean = items.filter((i) => {
    const c = t.byId.get(i.categoryId);
    if (!c || !c.is_active || seen.has(i.categoryId)) return false;
    seen.add(i.categoryId);
    return true;
  });
  if (clean.filter((i) => i.pinned && i.visible).length > PREF_LIMITS.pinned) fail(400, `You can pin up to ${PREF_LIMITS.pinned} categories.`);
  if (!clean.some((i) => i.visible)) fail(400, "Pick at least one category.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM vyapora_category_prefs WHERE user_id=$1 AND role=$2`, [userId, role]);
    if (clean.length) {
      await client.query(
        `INSERT INTO vyapora_category_prefs (user_id, role, category_id, visible, pinned, position)
         SELECT $1, $2, x.c, x.v, x.p, x.o FROM unnest($3::text[], $4::bool[], $5::bool[], $6::int[]) AS x(c, v, p, o)`,
        [userId, role, clean.map((i) => i.categoryId), clean.map((i) => i.visible), clean.map((i) => !!i.pinned && i.visible), clean.map((_, n) => n)]);
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await markSetUp(userId, role);
  return getMySettings(userId);
}

/** Back to "show everything in the default order". */
export async function resetCategoryPrefs(userId: string, role: Role) {
  await pool.query(`DELETE FROM vyapora_category_prefs WHERE user_id=$1 AND role=$2`, [userId, role]);
  await markSetUp(userId, role);
  return getMySettings(userId);
}

/** "Skip for now" on the first-visit picker. */
export async function skipSetup(userId: string, role: Role) {
  await markSetUp(userId, role);
  return getMySettings(userId);
}

// ---------------------------------------------------------------- private folders

interface FolderRow { id: string; parent_id: string | null; name: string; created_at: string }

export async function listFolders(userId: string) {
  const f = (await pool.query<FolderRow>(`SELECT id, parent_id, name, created_at FROM vyapora_folders WHERE user_id=$1 ORDER BY created_at`, [userId])).rows;
  const ids = f.map((x) => x.id);
  const items = ids.length
    ? (await pool.query<{ folder_id: string; item_type: "category" | "listing"; item_id: string; title: string | null; photos: { url: string; status: string }[] | null; status: string | null; unit: string | null; retail_price_paise: string | null; bulk_price_paise: string | null }>(
        // VYA-B24: a listing from a blocked person or a suspended shop shows as
        // "no longer available", the same as a removed one.
        `SELECT i.folder_id, i.item_type, i.item_id, l.title, l.photos,
                CASE WHEN l.id IS NULL THEN NULL
                     WHEN s.status IS DISTINCT FROM 'active' THEN 'unavailable'
                     WHEN EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $2 AND b.blocked_id = l.seller_id) OR (b.blocker_id = l.seller_id AND b.blocked_id = $2)) THEN 'unavailable'
                     ELSE l.status END AS status,
                l.unit, l.retail_price_paise, l.bulk_price_paise
         FROM vyapora_folder_items i
         LEFT JOIN vyapora_listings l ON i.item_type='listing' AND l.id::text = i.item_id
         LEFT JOIN vyapora_shops s ON s.user_id = l.seller_id
         WHERE i.folder_id = ANY($1) ORDER BY i.added_at DESC`, [ids, userId])).rows
    : [];
  return f.map((x) => ({
    id: x.id, parentId: x.parent_id, name: x.name, createdAt: x.created_at,
    items: items.filter((i) => i.folder_id === x.id).map((i) => i.item_type === "category"
      ? { type: "category" as const, id: i.item_id }
      : {
          type: "listing" as const, id: i.item_id,
          // a listing that was removed shows as "no longer available" instead of vanishing silently
          available: !!i.title && ["active", "sold_out"].includes(i.status || ""),
          title: i.title || "Listing removed",
          photo: (i.photos || []).find((p) => p.status === "approved")?.url ?? null,
          unit: i.unit, pricePaise: i.retail_price_paise != null ? Number(i.retail_price_paise) : i.bulk_price_paise != null ? Number(i.bulk_price_paise) : null,
        }),
  }));
}

async function ownFolder(userId: string, id: string) {
  const r = (await pool.query<FolderRow>(`SELECT id, parent_id, name, created_at FROM vyapora_folders WHERE id=$1 AND user_id=$2`, [id, userId])).rows[0];
  if (!r) fail(404, "Folder not found.");
  return r!;
}

const folderName = (name: string) => {
  const n = String(name || "").trim().slice(0, 40);
  if (n.length < 1) fail(400, "Give the folder a name.");
  return n;
};

export async function createFolder(userId: string, name: string, parentId?: string | null) {
  const n = folderName(name);
  const count = Number((await pool.query<{ n: string }>(`SELECT count(*) n FROM vyapora_folders WHERE user_id=$1`, [userId])).rows[0].n);
  if (count >= PREF_LIMITS.folders) fail(400, `You can have up to ${PREF_LIMITS.folders} folders.`);
  if (parentId) {
    const parent = await ownFolder(userId, parentId);
    if (parent.parent_id) fail(400, "Folders can only go one level deep.");
  }
  const r = await pool.query<{ id: string }>(`INSERT INTO vyapora_folders (user_id, parent_id, name) VALUES ($1,$2,$3) RETURNING id`, [userId, parentId || null, n]);
  return r.rows[0].id;
}

export async function renameFolder(userId: string, id: string, name: string) {
  await ownFolder(userId, id);
  await pool.query(`UPDATE vyapora_folders SET name=$3 WHERE id=$1 AND user_id=$2`, [id, userId, folderName(name)]);
}

/** Deletes the folder, its sub-folders and their links — never any listing. */
export async function deleteFolder(userId: string, id: string) {
  await ownFolder(userId, id);
  await pool.query(`DELETE FROM vyapora_folders WHERE id=$1 AND user_id=$2`, [id, userId]);
}

export async function addFolderItem(userId: string, folderId: string, type: "category" | "listing", itemId: string) {
  await ownFolder(userId, folderId);
  if (type === "category") await requireCategory(itemId).catch(() => fail(400, "Choose a category from the list."));
  else {
    const l = (await pool.query(
      `SELECT 1 FROM vyapora_listings l JOIN vyapora_shops s ON s.user_id = l.seller_id AND s.status = 'active'
       WHERE l.id::text=$1 AND l.status IN ('active','sold_out')
         AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $2 AND b.blocked_id = l.seller_id) OR (b.blocker_id = l.seller_id AND b.blocked_id = $2))`,
      [itemId, userId])).rowCount;
    if (!l) fail(404, "This listing isn't available any more.");
  }
  const n = Number((await pool.query<{ n: string }>(
    `SELECT count(*) n FROM vyapora_folder_items i JOIN vyapora_folders f ON f.id=i.folder_id WHERE f.user_id=$1`, [userId])).rows[0].n);
  if (n >= PREF_LIMITS.folderItems) fail(400, "Your folders are full. Remove some items first.");
  await pool.query(`INSERT INTO vyapora_folder_items (folder_id, item_type, item_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [folderId, type, itemId]);
}

export async function removeFolderItem(userId: string, folderId: string, type: "category" | "listing", itemId: string) {
  await ownFolder(userId, folderId);
  await pool.query(`DELETE FROM vyapora_folder_items WHERE folder_id=$1 AND item_type=$2 AND item_id=$3`, [folderId, type, itemId]);
}

// ---------------------------------------------------------------- category suggestions

const normName = (s: string) => s.normalize("NFC").replace(/\u093C/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * VYA-B29: a name that is already a category (in any language) or that this
 * person already suggested is refused; the daily limit is checked inside a
 * per-person lock so two quick taps can't both get past it.
 */
export async function suggestCategory(userId: string, name: string, note?: string) {
  const n = String(name || "").trim().slice(0, 60);
  if (n.length < 3) fail(400, "Tell us the category name.");
  const banned = findBannedWord(n, note || "");
  if (banned) fail(400, `We can't add a category for "${banned}".`);
  const key = normName(n);
  const t = await getTaxonomy();
  for (const kind of ["category", "subcategory"]) {
    for (const names of (t.labels.get(kind) || new Map()).values()) {
      if (Object.values(names as Record<string, string>).some((v) => normName(v) === key)) fail(409, "That category is already on Vyapora. Search for it in the list.");
    }
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('vyapora_suggest:' || $1))`, [userId]);
    const dup = await client.query(`SELECT 1 FROM vyapora_category_suggestions WHERE user_id=$1 AND lower(name)=lower($2)`, [userId, n]);
    if (dup.rowCount) fail(409, "You've already suggested this category.");
    const today = Number((await client.query<{ n: string }>(
      `SELECT count(*) n FROM vyapora_category_suggestions WHERE user_id=$1 AND created_at > now() - interval '24 hours'`, [userId])).rows[0].n);
    if (today >= PREF_LIMITS.suggestionsPerDay) fail(429, "Thanks! You've sent enough suggestions for today.");
    const r = await client.query<{ id: string }>(
      `INSERT INTO vyapora_category_suggestions (user_id, name, note) VALUES ($1,$2,$3) RETURNING id`, [userId, n, String(note || "").trim().slice(0, 300)]);
    await client.query("COMMIT");
    logAudit("vyapora_category_suggested", { actorUserId: userId, suggestionId: r.rows[0].id }, true);
    return r.rows[0].id;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** VYA-B29: take back a suggestion the team hasn't looked at yet. */
export async function deleteSuggestion(userId: string, id: string) {
  const r = await pool.query(`DELETE FROM vyapora_category_suggestions WHERE id=$1 AND user_id=$2 AND status='pending'`, [id, userId]);
  if (!r.rowCount) fail(404, "Suggestion not found.");
  logAudit("vyapora_category_suggestion_deleted", { actorUserId: userId, suggestionId: id }, true);
}

export async function mySuggestions(userId: string) {
  return (await pool.query<{ id: string; name: string; note: string; status: string; created_at: string }>(
    `SELECT id, name, note, status, created_at FROM vyapora_category_suggestions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20`, [userId]))
    .rows.map((r) => ({ id: r.id, name: r.name, note: r.note, status: r.status, createdAt: r.created_at }));
}
