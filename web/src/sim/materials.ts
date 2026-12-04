/** Materials the user has saved. Kept in this browser's storage, so they survive a page reload. */
export interface SavedMaterial {
  yield: number; // Pa
  ultimate: number; // Pa
}

export type SavedMaterials = Record<string, SavedMaterial>;

const KEY = 'hydro.materials';

export function loadMaterials(): SavedMaterials {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const out: SavedMaterials = {};
    for (const [name, m] of Object.entries((raw ?? {}) as SavedMaterials)) {
      if (m && m.yield > 0 && m.ultimate > 0) out[name] = { yield: m.yield, ultimate: m.ultimate };
    }
    return out;
  } catch {
    return {};
  }
}

/** Returns false when the browser refuses to store it (the list then lasts only until reload). */
export function storeMaterials(list: SavedMaterials): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
