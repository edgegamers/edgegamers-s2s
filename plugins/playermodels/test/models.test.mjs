import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { buildSync } from 'esbuild';

function load(entry) {
  const code = buildSync({ entryPoints: [entry], bundle: true, write: false, format: 'cjs', platform: 'neutral' }).outputFiles[0].text;
  const module = { exports: {} }; vm.runInNewContext(code, { module, exports: module.exports });
  return module.exports;
}
const { parseConfig, withAssignment } = load('src/config.ts');
const { resolve, choices, locked, STOCK } = load('src/select.ts');

const ADMIN = '76561198000000001', PLAYER = '76561198000000002', VIP = '76561198000000003';
const raw = {
  addons: { skeletons: '3168265293', jailbreak: '3192022574', madagascar: '3231355647' },
  models: [
    { id: 'skeleton', name: 'Skeleton', addon: 'skeletons', path: 'characters/models/nozb1/skeletons_player_model/skeletons_player_model.vmdl_c' },
    { id: 'guard', addon: 'jailbreak', path: 'characters/models/nozb1/jail_police_player_model/jail_police_player_model.vmdl', teams: 'ct' },
    { id: 'gloria', addon: 'madagascar', path: 'a/gloria.vmdl', flags: 'o', gloves: 'skin' },
    { id: 'julien', addon: 'madagascar', path: 'a/julien.vmdl', steamids: [VIP], selectable: false },
  ],
  defaults: { ct: 'guard' },
  assigned: { [PLAYER]: { t: 'julien', locked: true } },
};
const settings = parseConfig(raw);
const facts = (loaded = ['3168265293', '3192022574', '3231355647'], precached = () => true) => ({ settings, addonLoaded: id => loaded.includes(id), precached });
const who = (steamId, flags = '') => ({ steamId, hasFlags: f => [...f].every(c => flags.includes(c)) });

test('models reference addons by name or id and normalise their paths', () => {
  const [skeleton, guard, gloria] = settings.models;
  assert.equal(skeleton.workshop, '3168265293');
  assert.equal(skeleton.path.endsWith('.vmdl'), true);
  assert.deepEqual([...guard.teams], [3]);
  assert.equal(skeleton.gloves, 'model'); assert.equal(gloria.gloves, 'skin');
  assert.throws(() => parseConfig({ models: [{ id: 'x', path: 'x.vmdl', addon: 'nope' }] }), /neither/);
  assert.throws(() => parseConfig({ models: [{ id: 'x', path: 'x.vmdl' }, { id: 'x', path: 'y.vmdl' }] }), /two models/);
  assert.throws(() => parseConfig({ defaults: { t: 'missing' } }), /no model/);
});

test('a choice wins over the team default, and stock means no custom model', () => {
  assert.equal(resolve(facts(), who(ADMIN), 3, '')?.id, 'guard');
  assert.equal(resolve(facts(), who(ADMIN), 3, 'skeleton')?.id, 'skeleton');
  assert.equal(resolve(facts(), who(ADMIN), 3, STOCK), null);
  assert.equal(resolve(facts(), who(ADMIN), 2, ''), null);
});

test('a model whose addon is not loaded is skipped', () => {
  assert.equal(resolve(facts(['3192022574']), who(ADMIN), 2, 'skeleton'), null);
  assert.equal(choices(facts(['3192022574']), who(ADMIN), [2]).length, 0);
});

test('restricted models need the flag, a listed SteamID or an assignment', () => {
  assert.equal(resolve(facts(), who(ADMIN), 2, 'gloria'), null);
  assert.equal(resolve(facts(), who(ADMIN, 'o'), 2, 'gloria')?.id, 'gloria');
  assert.deepEqual(choices(facts(), who(VIP), [2]).map(m => m.id), ['skeleton']); // julien is not selectable
  assert.equal(resolve(facts(), who(VIP), 2, 'julien')?.id, 'julien');
});

test('a locked assignment overrides the player and hides the menu for that team', () => {
  assert.equal(resolve(facts(), who(PLAYER), 2, 'skeleton')?.id, 'julien');
  assert.equal(locked(facts(), who(PLAYER), 2), true);
  assert.equal(locked(facts(), who(PLAYER), 3), false);
});

test('spectators choose for both teams: only models wearable on both are listed', () => {
  assert.deepEqual(choices(facts(), who(ADMIN, 'o'), [2, 3]).map(m => m.id), ['skeleton', 'gloria']);
});

test('assignments are written back without touching the rest of the config', () => {
  let next = withAssignment(raw, ADMIN, 3, 'skeleton');
  assert.deepEqual({ ...next.assigned[ADMIN] }, { ct: 'skeleton' });
  assert.equal(next.models, raw.models);
  next = withAssignment(next, ADMIN, 0, null);
  assert.equal(next.assigned[ADMIN], undefined);
  assert.equal(parseConfig(next).assigned.get(PLAYER).locked, true);
});

test('third person needs the player on the ground and standing still', () => {
  const code = buildSync({ entryPoints: ['src/thirdperson.ts'], bundle: true, write: false, format: 'cjs', platform: 'neutral', external: ['@s2script/*'] }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: () => ({}) });
  const { standingStill } = module.exports;
  assert.equal(standingStill(0, 0, 0, 1), true);
  assert.equal(standingStill(3, 2, 0, 1), true);
  assert.equal(standingStill(130, 0, 0, 1), false);  // walking
  assert.equal(standingStill(0, 0, 0, 0), false);    // in the air
  assert.equal(standingStill(NaN, 0, 0, 1), false);
  assert.deepEqual([...parseConfig({}).thirdPersonCommands], ['thirdperson', '3p']);
  assert.throws(() => parseConfig({ thirdperson_distance: 1000 }), /20 to 300/);
});

test("another plugin's override wins, skips access rules, but not the addon check", () => {
  assert.equal(resolve(facts(), who(ADMIN), 2, 'skeleton', 'gloria')?.id, 'gloria');       // gloria needs flag o
  assert.equal(resolve(facts(), who(PLAYER), 2, '', 'skeleton')?.id, 'skeleton');          // beats a locked assignment
  assert.equal(resolve(facts(), who(ADMIN), 3, 'skeleton', STOCK), null);
  assert.equal(resolve(facts(['3192022574']), who(ADMIN), 3, '', 'skeleton')?.id, 'guard'); // addon missing: falls through
  assert.equal(resolve(facts(), who(ADMIN), 3, '', 'guard')?.id, 'guard');
  assert.equal(resolve(facts(), who(ADMIN), 2, '', 'guard'), null);                         // guard is CT-only
});

test('a saved assignment sets or clears the lock explicitly', () => {
  const locked = withAssignment(raw, ADMIN, 2, 'skeleton', true);
  assert.equal(parseConfig(locked).assigned.get(ADMIN).locked, true);
  const unlocked = withAssignment(locked, ADMIN, 2, 'skeleton', false);
  assert.equal(parseConfig(unlocked).assigned.get(ADMIN).locked, false);
});

test('a model added after the map was precached waits for the next map', () => {
  const notSkeleton = p => !p.includes('skeletons');
  const f = facts(undefined, notSkeleton);
  assert.equal(resolve(f, who(ADMIN), 2, 'skeleton'), null);
  assert.equal(resolve(f, who(ADMIN), 2, '', 'skeleton'), null);
  assert.deepEqual(choices(f, who(ADMIN, 'o'), [2]).map(m => m.id), ['gloria']);
});

test('the third-person camera orbits behind the view at the set distance', () => {
  const code = buildSync({ entryPoints: ['src/thirdperson.ts'], bundle: true, write: false, format: 'cjs', platform: 'neutral', external: ['@s2script/*'] }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: () => ({}) });
  const { orbitPosition } = module.exports;
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  assert.ok(near(orbitPosition([0, 0, 64], 0, 0, 100), [-100, 0, 64]));     // looking +x: camera behind
  assert.ok(near(orbitPosition([0, 0, 64], 0, 180, 100), [100, 0, 64]));    // turned around: in front of the model
  assert.ok(orbitPosition([0, 0, 64], 60, 0, 100)[2] > 64);                  // looking down: camera above
  assert.ok(near(orbitPosition([0, 0, 64], 89, 0, 100), orbitPosition([0, 0, 64], 80, 0, 100))); // pitch clamped
});
