// @edgegamers/s2s-playermodels — custom player models from workshop addons, chosen by players or
// assigned by operators. The models, their addons and who may wear them live in PlayerModels.json.
import {
  Admin, Clients, command, config, Cookies, CookieAccess, HookResult, Menu, MenuStyle, publish, watchOptional,
  type Client, type CommandInvocation, type Cookie, type HookResultValue,
} from '@s2script/sdk';
import { Addons } from '@s2script/sdk/addons';
import type { PrecacheContext } from '@s2script/sdk/sound';
import type { TypedPublishHandle } from '@s2script/sdk/interfaces';
import { Events, Player } from '@s2script/cs2';
import type { Contract } from '../api';
import { applyModel } from './apply';
import { EXAMPLE_CONFIG, flagMask, parseConfig, TEAMS, withAssignment, type ModelDef, type Settings, type Team } from './config';
import { choices, locked, resolve, STOCK, type Facts, type Who } from './select';
import { loadPhrases, plain, reply, say } from './phrases';
import { createThirdPerson } from './thirdperson';

const CONFIG_FILE = 'PlayerModels.json';
const log = (m: string): void => console.log(`[PlayerModels] ${m}`);

let settings: Settings = parseConfig(EXAMPLE_CONFIG);
let rawConfig: Record<string, unknown> = { ...EXAMPLE_CONFIG };
let handle: TypedPublishHandle<Contract> | null = null;
const cookies = new Map<Team, Cookie>();
/** Per slot: models other plugins put on this connection (API `setOverride`). Gone on disconnect. */
const overrides = new Map<number, { userId: number; models: Map<Team, string> }>();

function overrideOf(slot: number, userId: number, team: Team): string {
  const o = overrides.get(slot);
  return o && o.userId === userId ? o.models.get(team) ?? '' : '';
}
/** Moving, jumping or dying ends third person; the player is told why it went away. */
const thirdPerson = createThirdPerson(() => settings.thirdPersonDistance, slot => say(slot, 'playermodels.thirdperson.off'));

function onThirdPerson(cmd: CommandInvocation): HookResultValue {
  const client = Clients.fromSlot(cmd.callerSlot);
  const player = Player.fromSlot(cmd.callerSlot);
  if (!client?.isValid() || client.isBot || !player || player.userId !== client.userId) return HookResult.Handled;
  if (thirdPerson.stop(player.slot)) { reply(cmd, 'playermodels.thirdperson.off'); return HookResult.Handled; }
  const result = thirdPerson.start(player);
  reply(cmd, result === 'on' ? 'playermodels.thirdperson.on'
    : result === 'moving' ? 'playermodels.thirdperson.moving'
    : result === 'dead' ? 'playermodels.thirdperson.dead'
    : 'playermodels.thirdperson.unavailable');
  return HookResult.Handled;
}

// ---- config ----------------------------------------------------------------------------------

function readConfig(): { settings: Settings; raw: Record<string, unknown> } {
  let text = config.readFile(CONFIG_FILE);
  if (text === null) {
    text = JSON.stringify(EXAMPLE_CONFIG, null, 2) + '\n';
    config.writeFile(CONFIG_FILE, text);
    log(`wrote an empty ${CONFIG_FILE}; add addons and models to it (see the plugin README)`);
  }
  const raw = JSON.parse(text) as Record<string, unknown>;
  return { settings: parseConfig(raw), raw };
}

// ---- addons ----------------------------------------------------------------------------------

let addonCache: { at: number; ids: Set<string> } | null = null;

/** Workshop addons clients are told to load (the map's, the mounted ones, the client lists). */
function addonLoaded(workshop: string): boolean {
  const now = Date.now();
  if (!addonCache || now - addonCache.at > 5000) {
    const ids = new Set<string>();
    try {
      for (const id of [...Addons.clientAddons(), ...Addons.mounted(), ...Addons.currentMap()]) ids.add(id);
    } catch (e) {
      log(`could not list addons (${String(e)}); treating every addon as loaded`);
      addonCache = { at: now, ids: new Set(settings.models.map(m => m.workshop)) };
      return true;
    }
    addonCache = { at: now, ids };
  }
  return addonCache.ids.has(workshop);
}

/** Model paths in this map's precache manifest. Filled by OnPrecache; a plugin loaded later has none. */
const precachedPaths = new Set<string>();
const precached = (path: string): boolean => precachedPaths.has(path);
const addonOk = (m: ModelDef): boolean => !settings.checkAddons || m.workshop === '' || addonLoaded(m.workshop);

const facts = (): Facts => ({ settings, addonLoaded, precached });

function reportAddons(): void {
  addonCache = null;
  const missing = new Set(settings.models.filter(m => m.workshop !== '' && !addonLoaded(m.workshop)).map(m => m.workshop));
  if (missing.size > 0 && settings.checkAddons) {
    log(`addon(s) ${[...missing].join(', ')} are not mounted on the server, so their models are hidden. ` +
      'Put them in the addon manager\'s addons_extra (not addons_client_extra) and check sm_addons, or set check_addons to false.');
  }
}

// ---- players ---------------------------------------------------------------------------------

const asTeam = (n: number | null | undefined): Team | null => (n === 2 || n === 3 ? n : null);

function who(client: Client): Who {
  return {
    steamId: client.steamId,
    hasFlags: flags => Admin.forSlot(client.slot)?.hasFlags(flagMask(flags)) ?? false,
  };
}

function choiceOf(client: Client, team: Team): string {
  const cookie = cookies.get(team);
  if (!cookie || client.isBot || !Cookies.areCached(client)) return '';
  return Cookies.get(client, cookie);
}

/** The model this player should wear right now, or null for the stock agent. */
function wanted(player: Player): ModelDef | null {
  const client = Clients.fromSlot(player.slot);
  const team = asTeam(player.teamNum);
  if (!client?.isValid() || client.isBot || team === null) return null;
  return resolve(facts(), who(client), team, choiceOf(client, team), overrideOf(client.slot, client.userId, team));
}

function request(player: Player, model: ModelDef) {
  return {
    slot: player.slot, userId: player.userId, steamId: Clients.fromSlot(player.slot)?.steamId ?? '',
    team: player.teamNum ?? 0, id: model.id, path: model.path,
  };
}

/** No game mode objects to this model on this player. A throwing listener allows. */
function modeAllows(player: Player, model: ModelDef): boolean {
  if (!handle) return true;
  try {
    return handle.dispatch('OnModelApply', request(player, model)) < HookResult.Handled;
  } catch (e) {
    log(`OnModelApply listener failed (${String(e)}); applying`);
    return true;
  }
}

/** Put the player's model on. Returns false when they wear the stock agent or a mode said no. */
function dress(player: Player): boolean {
  const model = wanted(player);
  if (!model || !modeAllows(player, model)) return false;
  // Asked again when the model goes on: the player may have changed it, or a mode may veto now.
  applyModel(player, model, p => wanted(p)?.id === model.id && modeAllows(p, model));
  return true;
}

// ---- WeaponPaints ----------------------------------------------------------------------------

/**
 * While a custom model is worn, WeaponPaints' agent would replace it, and with `gloves: "model"`
 * its gloves would cover the model's own. Both are refused for that player; their saved picks
 * are kept and come back once they wear the stock model again.
 */
function weaponPaintsVeto(slot: number, kind: string): HookResultValue {
  if (kind !== 'agent' && kind !== 'gloves') return HookResult.Continue;
  const player = Player.fromSlot(slot);
  const model = player ? wanted(player) : null;
  if (!player || !model || !modeAllows(player, model)) return HookResult.Continue;
  return kind === 'agent' || model.gloves === 'model' ? HookResult.Handled : HookResult.Continue;
}

// ---- menu ------------------------------------------------------------------------------------

const teamName = (slot: number, teams: readonly Team[]): string =>
  teams.length === 2 ? plain(slot, 'playermodels.team.both') : plain(slot, teams[0] === 2 ? 'playermodels.team.t' : 'playermodels.team.ct');

function openMenu(client: Client): void {
  const player = Player.fromSlot(client.slot);
  if (!player) return;
  const slot = client.slot, userId = client.userId;
  const team = asTeam(player.teamNum);
  // Unassigned or spectating: the choice is for both teams, as in WeaponPaints.
  const teams: Team[] = team === null ? [...TEAMS] : [team];
  const w = who(client);
  const f = facts();
  const where = teamName(slot, teams);
  // A locked assignment, or a model another plugin put on them, can't be changed from the menu.
  const open = teams.filter(t => !locked(f, w, t) && overrideOf(slot, userId, t) === '');
  if (open.length === 0) { say(slot, 'playermodels.select.locked', where); return; }
  const list = choices(f, w, open);
  if (list.length === 0) { say(slot, 'playermodels.select.none_available', where); return; }
  const now = team === null ? null : wanted(player)?.id ?? STOCK;
  const label = (id: string, name: string): string => (id === now ? plain(slot, 'playermodels.menu.current', name) : name);

  const m = new Menu(plain(slot, 'playermodels.menu.title', where));
  m.style = MenuStyle.Center;
  m.addItem(STOCK, label(STOCK, plain(slot, 'playermodels.menu.stock')));
  for (const model of list) m.addItem(model.id, label(model.id, model.name));
  m.onSelect(e => {
    const c = Clients.fromSlot(slot);
    if (!c?.isValid() || c.userId !== userId) return;
    choose(c, open, e.info);
  });
  m.display(slot);
}

function choose(client: Client, teams: Team[], id: string): void {
  const slot = client.slot;
  const where = teamName(slot, teams);
  const model = id === STOCK ? null : choices(facts(), who(client), teams).find(m => m.id === id) ?? null;
  if (id !== STOCK && !model) { say(slot, 'playermodels.select.not_allowed', id); return; }
  for (const team of teams) {
    const cookie = cookies.get(team);
    if (cookie) Cookies.set(client, cookie, id);
  }
  if (model) say(slot, 'playermodels.select.chosen', model.name, where);
  else say(slot, 'playermodels.select.stock', where);
  const player = Player.fromSlot(slot);
  const team = asTeam(player?.teamNum);
  const alive = player?.pawn?.isValid === true && player.pawn.lifeState === 0;
  // A custom model goes on at once. The stock agent comes from the engine at spawn, so it waits.
  if (!player || !alive || team === null || !teams.includes(team) || !model || !dress(player)) {
    say(slot, 'playermodels.select.next_spawn');
  }
}

// ---- admin -----------------------------------------------------------------------------------

/** SteamID64, #userid, or a name that matches exactly one connected player. */
function target(query: string): { steamId: string; name: string } | null {
  if (/^7656\d{13}$/.test(query)) {
    const online = Clients.all().find(c => c.isValid() && c.steamId === query);
    return { steamId: query, name: online?.name ?? query };
  }
  const humans = Clients.all().filter(c => c.isValid() && !c.isBot);
  if (query.startsWith('#')) {
    const id = Number(query.slice(1));
    const c = humans.find(h => h.userId === id);
    return c ? { steamId: c.steamId, name: c.name } : null;
  }
  const q = query.toLowerCase();
  const exact = humans.filter(h => h.name.toLowerCase() === q);
  const found = exact.length > 0 ? exact : humans.filter(h => h.name.toLowerCase().includes(q));
  return found.length === 1 ? { steamId: found[0]!.steamId, name: found[0]!.name } : null;
}

/** Save an assignment to PlayerModels.json and dress the player if they are on. False if it didn't save. */
function saveAssignment(steamId: string, team: Team | 0, id: string | null, lock: boolean): boolean {
  const raw = withAssignment(rawConfig, steamId, team, id, lock);
  try {
    const next = parseConfig(raw);
    config.writeFile(CONFIG_FILE, JSON.stringify(raw, null, 2) + '\n');
    settings = next; rawConfig = raw;
  } catch (e) {
    log(`assignment not saved: ${String(e)}`);
    return false;
  }
  const online = Clients.all().find(c => c.isValid() && c.steamId === steamId);
  const player = online ? Player.fromSlot(online.slot) : null;
  if (player?.pawn?.isValid && player.pawn.lifeState === 0) dress(player);
  return true;
}

const asTeamArg = (team: number): Team | 0 | null => (team === 0 || team === 2 || team === 3 ? team : null);
const knownModel = (id: string): boolean => settings.models.some(m => m.id === id);

function onAssign(cmd: CommandInvocation): HookResultValue {
  if (cmd.argCount < 2) { reply(cmd, 'playermodels.admin.assign_usage'); return HookResult.Handled; }
  const who_ = target(cmd.arg(0));
  if (!who_) { reply(cmd, 'playermodels.admin.target_not_found', cmd.arg(0)); return HookResult.Handled; }
  const id = cmd.arg(1).toLowerCase();
  if (id !== STOCK && !settings.models.some(m => m.id === id)) {
    reply(cmd, 'playermodels.admin.unknown_model', id, settings.models.map(m => m.id).join(', '));
    return HookResult.Handled;
  }
  const rest = [cmd.arg(2).toLowerCase(), cmd.arg(3).toLowerCase()];
  const team: Team | 0 = rest.includes('t') ? 2 : rest.includes('ct') ? 3 : 0;
  if (!saveAssignment(who_.steamId, team, id === STOCK ? null : id, rest.includes('lock'))) {
    reply(cmd, 'playermodels.admin.invalid');
    return HookResult.Handled;
  }
  const admin = cmd.callerSlot < 0 ? 'Console' : Clients.fromSlot(cmd.callerSlot)?.name ?? '?';
  const where = teamName(cmd.callerSlot, team === 0 ? TEAMS : [team]);
  if (id === STOCK) reply(cmd, 'playermodels.admin.unassigned', admin, who_.name, where);
  else reply(cmd, 'playermodels.admin.assigned', admin, settings.models.find(m => m.id === id)!.name, who_.name, where);
  return HookResult.Handled;
}

function onReload(cmd: CommandInvocation): HookResultValue {
  try {
    const next = readConfig();
    settings = next.settings; rawConfig = next.raw;
  } catch (e) {
    log(`${CONFIG_FILE} is invalid: ${String(e)}`);
    reply(cmd, 'playermodels.admin.invalid');
    return HookResult.Handled;
  }
  reportAddons();
  const available = settings.models.filter(m => addonOk(m) && precached(m.path));
  const nextMap = settings.models.filter(m => addonOk(m) && !precached(m.path));
  reply(cmd, 'playermodels.admin.reloaded', String(settings.models.length), String(available.length), String(nextMap.length));
  return HookResult.Handled;
}

function onList(cmd: CommandInvocation): HookResultValue {
  for (const m of settings.models) {
    const notes = [m.workshop === '' ? 'server' : m.workshop];
    if (!addonOk(m)) notes.push('addon not mounted');
    else if (!precached(m.path)) notes.push('after the next map change');
    const state = notes.join(', ');
    reply(cmd, 'playermodels.admin.list_entry', m.id, m.name, state);
  }
  return HookResult.Handled;
}

// ---- lifecycle -------------------------------------------------------------------------------

export function OnPluginStart(): void {
  loadPhrases();
  thirdPerson.init();
  try {
    const loaded = readConfig();
    settings = loaded.settings; rawConfig = loaded.raw;
  } catch (e) {
    log(`${CONFIG_FILE} is invalid (${String(e)}); no models until it is fixed and sm_pm_reload runs`);
  }
  log(`${settings.models.length} model(s) configured`);
  reportAddons();
  cookies.set(2, Cookies.register('playermodels_t', { access: CookieAccess.Private, default: '', description: 'Player model on T' }));
  cookies.set(3, Cookies.register('playermodels_ct', { access: CookieAccess.Private, default: '', description: 'Player model on CT' }));

  handle = publish('@edgegamers/s2s-playermodels', {
    refresh: (slot: number): boolean => {
      const p = Player.fromSlot(slot);
      return !!p && p.pawn?.isValid === true && p.pawn.lifeState === 0 && dress(p);
    },
    current: (slot: number): string => {
      const p = Player.fromSlot(slot);
      return p ? wanted(p)?.id ?? '' : '';
    },
    models: () => settings.models.map(m => ({
      id: m.id, name: m.name, path: m.path, workshop: m.workshop,
      teams: [...m.teams], loaded: addonOk(m) && precached(m.path),
    })),
    setOverride: (slot: number, team: number, id: string): boolean => {
      const t = asTeamArg(team);
      const client = Clients.fromSlot(slot);
      const key = id.trim().toLowerCase();
      if (t === null || !client?.isValid() || client.isBot) return false;
      if (key !== '' && key !== STOCK && !knownModel(key)) return false;
      let o = overrides.get(slot);
      if (!o || o.userId !== client.userId) { o = { userId: client.userId, models: new Map() }; overrides.set(slot, o); }
      for (const each of t === 0 ? TEAMS : [t]) {
        if (key === '') o.models.delete(each); else o.models.set(each, key);
      }
      if (o.models.size === 0) overrides.delete(slot);
      const player = Player.fromSlot(slot);
      if (player?.pawn?.isValid && player.pawn.lifeState === 0) dress(player);
      return true;
    },
    assign: (steamId: string, team: number, id: string, locked: boolean): boolean => {
      const t = asTeamArg(team);
      const key = id.trim().toLowerCase();
      if (t === null || !/^7656\d{13}$/.test(steamId)) return false;
      if (key !== '' && !knownModel(key)) return false;
      return saveAssignment(steamId, t, key === '' ? null : key, locked);
    },
  });

  watchOptional('@edgegamers/s2s-weaponpaints', (wp, scope) => {
    scope.own(wp.on('OnApplyRequested', req => weaponPaintsVeto(req.player.slot, req.item.kind)));
  });

  for (const name of settings.commands) {
    command(`sm_${name}`, cmd => {
      const client = Clients.fromSlot(cmd.callerSlot);
      if (client?.isValid() && !client.isBot) openMenu(client);
      return HookResult.Handled;
    });
  }
  for (const name of settings.thirdPersonCommands) command(`sm_${name}`, onThirdPerson);
  // Admin flags are read once here, like the aliases: a change needs a plugin reload.
  const adminFlags = flagMask(settings.adminFlags);
  command.admin('sm_pm_assign', adminFlags, onAssign);
  command.admin('sm_pm_reload', adminFlags, onReload);
  command.admin('sm_pm_list', adminFlags, onList);

  Events.on('player_spawn', ev => {
    const player = Player.fromSlot(ev.getPlayerSlot('userid'));
    if (!player) return;
    thirdPerson.stop(player.slot);
    if (player.pawn?.isValid) dress(player);
  });
  Events.on('player_death', ev => { thirdPerson.stop(ev.getPlayerSlot('userid')); });
  Events.on('round_end', () => { thirdPerson.reset(); });
}

/** Every configured model goes in the map's manifest, so the client has it before anyone wears it. */
export function OnPrecache(pc: PrecacheContext): void {
  precachedPaths.clear();
  for (const m of settings.models) {
    if (pc.add(m.path)) precachedPaths.add(m.path);
    else log(`the engine refused to precache ${m.path}`);
  }
}

export function OnMapEnd(): void {
  thirdPerson.reset();
}

export function OnClientDisconnect(client: Client): void {
  thirdPerson.stop(client.slot);
  overrides.delete(client.slot);
}

export function OnMapStart(): void {
  reportAddons();
}

/** Cookies arrive after the first spawn on a join: dress the player once they do. */
export function OnClientCookiesCached(client: Client): void {
  const player = Player.fromSlot(client.slot);
  if (client.isValid() && !client.isBot && player?.pawn?.isValid && player.pawn.lifeState === 0) dress(player);
}

export function OnPluginEnd(): void {
  // The camera is engine state that outlives the plugin: hand everyone back first person.
  thirdPerson.reset();
  handle = null;
}
