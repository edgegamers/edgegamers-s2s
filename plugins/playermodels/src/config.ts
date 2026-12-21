// PlayerModels.json: which workshop addons hold which models, who may wear them, and who is
// assigned one. Pure: no engine access, so it is tested directly.

/** A team as the engine numbers it: 2 = T, 3 = CT. */
export type Team = 2 | 3;
export const TEAMS: readonly Team[] = [2, 3];

/** What happens to the first-person gloves while a model is worn. */
export type GloveMode = 'model' | 'skin';

export interface ModelDef {
  /** Stable id: what players' saved choices and assignments store. */
  id: string;
  /** Shown in the menu. */
  name: string;
  /** Model path inside the addon, ending in .vmdl. */
  path: string;
  /** Decimal workshop id of the addon that ships the model, or "" for a model the server already has. */
  workshop: string;
  /** Teams that may wear it. */
  teams: Team[];
  /**
   * model: the model's own gloves show; skin gloves (WeaponPaints, the player's inventory) are kept off.
   * skin: skin gloves are drawn as usual.
   */
  gloves: GloveMode;
  /** Bodygroups set after the model goes on (`name` -> value), for packs with glove or detail options. */
  bodygroups: [string, number][];
  /** SourceMod flag letters that unlock it ("" = no flag needed). */
  flags: string;
  /** SteamID64s that may wear it besides the flag holders. */
  steamIds: string[];
  /** Listed in the menu. A hidden model can still be assigned or be a team default. */
  selectable: boolean;
}

/** An operator's assignment to one player. */
export interface Assignment {
  /** Model id per team; a team without one is unassigned. */
  models: Map<Team, string>;
  /** The player cannot pick anything else on an assigned team. */
  locked: boolean;
}

export interface Settings {
  commands: string[];
  /** Third-person toggle commands; empty turns the feature off. */
  thirdPersonCommands: string[];
  /** How far behind the player the third-person camera sits, in units. */
  thirdPersonDistance: number;
  adminFlags: string;
  /** Leave out models whose addon the server is not sending to clients. */
  checkAddons: boolean;
  models: ModelDef[];
  defaults: Map<Team, string>;
  assigned: Map<string, Assignment>;
}

const STEAM_ID = /^7656\d{13}$/;
const WORKSHOP_ID = /^[1-9]\d{0,19}$/;
const MODEL_ID = /^[a-z0-9_-]{1,32}$/;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function str(value: unknown, where: string, fallback = ''): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (typeof value !== 'string') throw new Error(`${where} must be a string`);
  return value.trim();
}

/** SourceMod flag letters to a bitmask (`z` is root, 1 << 14). */
export function flagMask(flags: string): number {
  if (!/^[a-tz]*$/.test(flags)) throw new Error('flags must be SourceMod flag letters a–t or z');
  const alphabet = 'abcdefghijklmnzopqrst';
  return [...flags].reduce((mask, flag) => mask | (1 << alphabet.indexOf(flag)), 0);
}

/** "t", "ct", "both" (or 2 / 3) to teams. */
export function parseTeams(value: unknown, where: string): Team[] {
  if (value === undefined || value === null) return [2, 3];
  const words = Array.isArray(value) ? value : [value];
  const teams = new Set<Team>();
  for (const word of words) {
    const w = String(word).trim().toLowerCase();
    if (w === 'both' || w === 'all') { teams.add(2); teams.add(3); }
    else if (w === 't' || w === '2') teams.add(2);
    else if (w === 'ct' || w === '3') teams.add(3);
    else throw new Error(`${where}: "${w}" is not t, ct or both`);
  }
  if (teams.size === 0) throw new Error(`${where} names no team`);
  return [...teams].sort();
}

function parseModel(raw: unknown, index: number, addons: Map<string, string>): ModelDef {
  const where = `models[${index}]`;
  if (!record(raw)) throw new Error(`${where} must be an object`);
  const id = str(raw.id, `${where}.id`).toLowerCase();
  if (!MODEL_ID.test(id)) throw new Error(`${where}.id must be 1–32 of a-z, 0-9, _ or -`);
  let path = str(raw.path, `${where}.path`).replace(/\\/g, '/').replace(/^\/+/, '');
  if (path.endsWith('.vmdl_c')) path = path.slice(0, -2);
  if (!path.endsWith('.vmdl')) throw new Error(`${where}.path must end in .vmdl`);
  const addon = str(raw.addon, `${where}.addon`);
  const workshop = addon === '' ? '' : addons.get(addon) ?? addon;
  if (workshop !== '' && !WORKSHOP_ID.test(workshop)) {
    throw new Error(`${where}.addon "${addon}" is neither a name in "addons" nor a workshop id`);
  }
  const gloves = str(raw.gloves, `${where}.gloves`, 'model');
  if (gloves !== 'model' && gloves !== 'skin') throw new Error(`${where}.gloves must be "model" or "skin"`);
  const bodygroups: [string, number][] = [];
  if (raw.bodygroups !== undefined) {
    if (!record(raw.bodygroups)) throw new Error(`${where}.bodygroups must be an object`);
    for (const [name, value] of Object.entries(raw.bodygroups)) {
      if (!/^[A-Za-z0-9_]+$/.test(name) || !Number.isInteger(value) || (value as number) < 0) {
        throw new Error(`${where}.bodygroups: "${name}" needs a whole number of 0 or more`);
      }
      bodygroups.push([name, value as number]);
    }
  }
  const flags = str(raw.flags, `${where}.flags`);
  flagMask(flags);
  const steamIds = raw.steamids === undefined ? [] : raw.steamids;
  if (!Array.isArray(steamIds) || steamIds.some(s => !STEAM_ID.test(String(s)))) {
    throw new Error(`${where}.steamids must be a list of SteamID64s`);
  }
  if (raw.selectable !== undefined && typeof raw.selectable !== 'boolean') throw new Error(`${where}.selectable must be true or false`);
  return {
    id, path, workshop, gloves, bodygroups, flags,
    name: str(raw.name, `${where}.name`) || id,
    teams: parseTeams(raw.teams, `${where}.teams`),
    steamIds: steamIds.map(String),
    selectable: raw.selectable !== false,
  };
}

/** `{ "t": "id", "ct": "id" }`, or one id for both teams. */
function parseTeamModels(raw: unknown, where: string, ids: Set<string>): Map<Team, string> {
  const out = new Map<Team, string>();
  const put = (team: Team, value: unknown): void => {
    const id = str(value, where).toLowerCase();
    if (id === '') return;
    if (!ids.has(id)) throw new Error(`${where}: no model has the id "${id}"`);
    out.set(team, id);
  };
  if (typeof raw === 'string') { put(2, raw); put(3, raw); return out; }
  if (raw === undefined || raw === null) return out;
  if (!record(raw)) throw new Error(`${where} must be a model id or { "t": …, "ct": … }`);
  put(2, raw.t);
  put(3, raw.ct);
  return out;
}

function commandList(value: unknown, where: string, fallback: string): string[] {
  const list = str(value, where, fallback).split(',').map(c => c.trim().toLowerCase()).filter(c => c !== '');
  if (list.some(c => !/^[a-z0-9_]+$/.test(c))) throw new Error(`${where} must be comma-separated names of a-z, 0-9 or _`);
  return list;
}

export function parseConfig(raw: unknown): Settings {
  if (!record(raw)) throw new Error('the config must be a JSON object');
  const addons = new Map<string, string>();
  if (raw.addons !== undefined) {
    if (!record(raw.addons)) throw new Error('addons must be an object of name -> workshop id');
    for (const [name, id] of Object.entries(raw.addons)) {
      const value = str(id, `addons.${name}`);
      if (!WORKSHOP_ID.test(value)) throw new Error(`addons.${name} must be a workshop id`);
      addons.set(name, value);
    }
  }
  const rawModels = raw.models ?? [];
  if (!Array.isArray(rawModels)) throw new Error('models must be a list');
  const models = rawModels.map((m, i) => parseModel(m, i, addons));
  const ids = new Set<string>();
  for (const m of models) {
    if (ids.has(m.id)) throw new Error(`two models have the id "${m.id}"`);
    ids.add(m.id);
  }
  const defaults = parseTeamModels(raw.defaults, 'defaults', ids);
  const assigned = new Map<string, Assignment>();
  if (raw.assigned !== undefined) {
    if (!record(raw.assigned)) throw new Error('assigned must be an object of SteamID64 -> assignment');
    for (const [steamId, value] of Object.entries(raw.assigned)) {
      const where = `assigned.${steamId}`;
      if (!STEAM_ID.test(steamId)) throw new Error(`${where}: not a SteamID64`);
      const locked = record(value) && value.locked === true;
      assigned.set(steamId, { models: parseTeamModels(value, where, ids), locked });
    }
  }
  const commands = commandList(raw.command, 'command', 'models,model,pm');
  const thirdPersonCommands = commandList(raw.thirdperson_command, 'thirdperson_command', 'thirdperson,3p');
  const distance = raw.thirdperson_distance ?? 100;
  if (typeof distance !== 'number' || !Number.isFinite(distance) || distance < 20 || distance > 300) {
    throw new Error('thirdperson_distance must be a number from 20 to 300');
  }
  const adminFlags = str(raw.admin_flags, 'admin_flags', 'z');
  flagMask(adminFlags);
  if (raw.check_addons !== undefined && typeof raw.check_addons !== 'boolean') throw new Error('check_addons must be true or false');
  return { commands, thirdPersonCommands, thirdPersonDistance: distance, adminFlags, checkAddons: raw.check_addons !== false, models, defaults, assigned };
}

/** Write an assignment back into the raw config object (keeping everything else as the operator wrote it). */
export function withAssignment(
  raw: Record<string, unknown>, steamId: string, team: Team | 0, id: string | null, locked?: boolean,
): Record<string, unknown> {
  const assigned = record(raw.assigned) ? { ...raw.assigned } : {};
  const before = assigned[steamId];
  const entry: Record<string, unknown> = typeof before === 'string'
    ? { t: before, ct: before }
    : record(before) ? { ...before } : {};
  for (const [team_, key] of [[2, 't'], [3, 'ct']] as const) {
    if (team !== 0 && team !== team_) continue;
    if (id === null) delete entry[key];
    else entry[key] = id;
  }
  if (id !== null && locked !== undefined) entry.locked = locked;
  if (entry.t === undefined && entry.ct === undefined) delete assigned[steamId];
  else assigned[steamId] = entry;
  return { ...raw, assigned };
}

export const EXAMPLE_CONFIG = {
  command: 'models,model,pm',
  thirdperson_command: 'thirdperson,3p',
  thirdperson_distance: 100,
  admin_flags: 'z',
  check_addons: true,
  addons: {},
  models: [],
  defaults: {},
  assigned: {},
};
