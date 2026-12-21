// Who wears what. Pure: the engine facts come in as arguments, so the rules are tested directly.
import type { ModelDef, Settings, Team } from './config';

/** A player's saved choice for one team: a model id, "none" for the stock agent, "" for no choice. */
export const STOCK = 'none';

export interface Who {
  steamId: string;
  /** Does the player hold every flag in this SourceMod flag string? */
  hasFlags(flags: string): boolean;
}

export interface Facts {
  settings: Settings;
  /** Is this workshop addon sent to clients? Ignored when `checkAddons` is off. */
  addonLoaded(workshop: string): boolean;
  /**
   * Was this path precached for the current map? A model added after the map's precache shows as
   * the ERROR model on every client until the next map, so it is not used until then.
   */
  precached(path: string): boolean;
}

/** The model is on the server, for that team. */
export function usable(f: Facts, model: ModelDef, team: Team): boolean {
  if (!model.teams.includes(team) || !f.precached(model.path)) return false;
  return !f.settings.checkAddons || model.workshop === '' || f.addonLoaded(model.workshop);
}

/** The player is assigned this model on this team. */
export function assignedTo(f: Facts, who: Who, model: ModelDef, team: Team): boolean {
  return f.settings.assigned.get(who.steamId)?.models.get(team) === model.id;
}

/** May the player wear it? Open models need nothing; else a flag, a listed SteamID or an assignment. */
export function mayWear(f: Facts, who: Who, model: ModelDef, team: Team): boolean {
  if (model.flags === '' && model.steamIds.length === 0) return true;
  if (model.steamIds.includes(who.steamId) || assignedTo(f, who, model, team)) return true;
  return model.flags !== '' && who.hasFlags(model.flags);
}

/** The team's assignment is locked: the player cannot pick another model there. */
export function locked(f: Facts, who: Who, team: Team): boolean {
  const a = f.settings.assigned.get(who.steamId);
  return !!a && a.locked && a.models.has(team);
}

function byId(f: Facts, id: string | undefined): ModelDef | null {
  return id ? f.settings.models.find(m => m.id === id) ?? null : null;
}

/**
 * The model the player wears on `team`, or null for the stock agent. In order: another plugin's
 * override (see the API's `setOverride`), a locked
 * assignment, the player's own choice, an unlocked assignment, the team default. Anything that
 * names a model the player may not wear, or whose addon is not loaded, is skipped.
 */
export function resolve(f: Facts, who: Who, team: Team, choice: string, override = ''): ModelDef | null {
  // Another plugin's override comes first. It skips the access rules (the plugin decided), not the
  // addon check: a model clients don't have would be an ERROR model.
  if (override === STOCK) return null;
  const forced = byId(f, override);
  if (forced && usable(f, forced, team)) return forced;
  const ok = (m: ModelDef | null): m is ModelDef => !!m && usable(f, m, team) && mayWear(f, who, m, team);
  const assignment = f.settings.assigned.get(who.steamId);
  const assigned = byId(f, assignment?.models.get(team));
  if (assignment?.locked && ok(assigned)) return assigned;
  if (choice === STOCK) return null;
  const chosen = byId(f, choice);
  if (ok(chosen)) return chosen;
  if (ok(assigned)) return assigned;
  const fallback = byId(f, f.settings.defaults.get(team));
  return fallback && usable(f, fallback, team) ? fallback : null;
}

/**
 * The models the menu lists for `teams` (one team, or both while spectating): selectable or
 * assigned, wearable on every one of those teams.
 */
export function choices(f: Facts, who: Who, teams: readonly Team[]): ModelDef[] {
  return f.settings.models.filter(m => teams.every(team =>
    usable(f, m, team) && mayWear(f, who, m, team) && (m.selectable || assignedTo(f, who, m, team))));
}
