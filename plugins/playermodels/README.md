> Development in this monorepo: run `npm ci` and `npm run check` from the repository root. The root owns releases and dependencies. See [the current contributor guide](../../CONTRIBUTING.md).

# PlayerModels for s2script

Custom player models from Steam Workshop addons. The server operator lists the addons and the
models inside them in one config file; nothing about any pack is built into the plugin. Players
pick their model per team with `!models`, operators can assign models to players, and models that
ship their own gloves show those gloves instead of skin gloves.

## Install

1. Run `npm run build -- --filter @edgegamers/s2s-playermodels` from the repository root and copy
   `dist/_edgegamers_s2s-playermodels.s2sp` to `addons/s2script/plugins/`.
2. Add each workshop addon to the addon manager's `addons_extra` (s2script's `addonmanager` base
   plugin), which downloads it, mounts it on the server and sends it to every client. The server
   needs the model too, so `addons_client_extra` (clients only) is not enough. `sm_addons` lists
   what is mounted. This plugin does not download addons itself.
3. Start the server once to get `addons/s2script/configs/PlayerModels.json`, fill it in (below),
   and change map. Models are precached at map load, so a model added mid-map (or every model, when the
   plugin is loaded mid-map) is held back until the next map instead of showing as the ERROR model;
   `sm_pm_list` marks those. `sm_pm_reload` re-reads the file; command aliases and `admin_flags` change on a plugin reload.

## Configuration

[`PlayerModels.example.json`](PlayerModels.example.json) is a filled-in example for the NOZB1
Skeletons, Jailbreak and Madagascar packs.

| Key | Default | Meaning |
| --- | --- | --- |
| `command` | `models,model,pm` | Chat commands that open the picker (`!models`), comma-separated. |
| `thirdperson_command` | `thirdperson,3p` | Chat commands that toggle third person (`!3p`). Empty turns it off. Not `tp`: that is the admin and surf teleport. |
| `thirdperson_distance` | `100` | How far behind the player the camera sits, 20–300 units. |
| `admin_flags` | `z` | Flags for `sm_pm_assign`, `sm_pm_reload` and `sm_pm_list` (registered as admin commands). |
| `check_addons` | `true` | Leave out a model whose addon clients are not told to load, rather than show an ERROR model. Set `false` if something outside s2script mounts the addons. |
| `addons` | `{}` | Short names for workshop ids: `"skeletons": "3168265293"`. |
| `models` | `[]` | The models, below. |
| `defaults` | `{}` | A model everyone wears on a team unless they pick another: `{ "ct": "jail_guard" }`. |
| `assigned` | `{}` | Per SteamID64: `{ "t": id, "ct": id, "locked": true }`. An assignment also unlocks a restricted model for that player. With `locked` they cannot change it. |

Each model:

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Stable id (a-z, 0-9, `_`, `-`). Saved choices and assignments store it, so don't rename it. |
| `name` | no | Shown in the menu. Defaults to the id. |
| `addon` | no | A name from `addons`, or a workshop id. Leave it out for a model the server already has. |
| `path` | yes | The `.vmdl` path inside the addon (`.vmdl_c` is accepted and trimmed). |
| `teams` | no | `t`, `ct` or `both` (default). |
| `gloves` | no | `model` (default): the model's own gloves show, and skin gloves are kept off while it is worn. `skin`: WeaponPaints or inventory gloves show as usual. |
| `bodygroups` | no | Bodygroups set after the model goes on, `{ "name": value }`, for packs with glove or detail variants. |
| `flags` | no | SourceMod flag letters that unlock it. |
| `steamids` | no | SteamID64s that may wear it without the flags. |
| `selectable` | no | `false` hides it from the menu; it can still be assigned or be a team default. |

A model with neither `flags` nor `steamids` is open to everyone.

### Which model a player wears

On their current team, in this order: another plugin's override (below); a locked assignment; their own pick (or Default, which means
the normal agent); an unlocked assignment; the team's `defaults` entry; otherwise the normal agent.
Anything that names a model they may not wear, or whose addon is not loaded, is skipped. Picks are
saved per team in client preferences (cookies). A
player who is spectating picks for both teams.

### Finding model paths

The path is the model file's location inside the addon's VPK, without the `_c`. Open the addon in
Source 2 Viewer, or use the list the pack's author publishes. The paths in the example follow
NOZB1's published names but have not been checked against the current packs: confirm them before
going live. A wrong path shows the ERROR model, and the server log names it.

## Commands

| Command | Who | Effect |
| --- | --- | --- |
| `!models` (and the other `command` aliases) | players | Pick a model for your current team, or Default. A new model goes on at once; going back to Default takes effect at the next spawn. |
| `!thirdperson`, `!3p` | players | Look at yourself in third person; the mouse orbits the camera around you. Only works while you stand still; moving, jumping, dying or the round ending puts you back in first person. Use it again to go back yourself. |
| `sm_pm_assign <steamid64\|#userid\|name> <model\|none> [t\|ct\|both] [lock]` | admins, console | Assign a model (or clear the assignment with `none`) and save it to `PlayerModels.json`. Without `lock` the player can still pick another. Works for offline players by SteamID64. |
| `sm_pm_list` | admins, console | Every model, its addon, and whether the addon is loaded. |
| `sm_pm_reload` | admins, console | Re-read `PlayerModels.json`. |

## Gloves

Workshop player models usually draw their own hands and gloves in first person. Econ gloves
(skin gloves from WeaponPaints, or the player's own inventory pair) are drawn on top and hide
them. With `gloves: "model"` this plugin clears the pawn's econ gloves after the model goes on
(and again shortly after, since round setup can put them back), and refuses WeaponPaints' glove
apply for that player. Their saved glove skin is untouched and returns once they wear the normal
agent again.

## Third person

`!3p` puts the camera behind the player using CS2's custom player camera (the September 9, 2026
update). Moving the mouse orbits the camera around them at `thirdperson_distance` from their eyes,
so they can see their model from the front and sides, while the model keeps facing the way it
faced when third person started (each command's view angles are read for the camera, then held).
The camera is pulled in front of walls and can't be moved away from the player, so it can't be
used to look around corners. It only starts on the ground and standing still, and ends once the
player moves faster than 5 units/s, leaves the ground or dies. If the server's build has no custom
camera, the command says it isn't available.

## With other plugins

- **WeaponPaints** (optional): while a custom model is worn, WeaponPaints' agent and (for
  `gloves: "model"`) gloves are refused through its `OnApplyRequested` hook, so they cannot
  replace the model. Nothing changes for players on the normal agent.
- **Other plugins assigning models**: the published API ([`api.d.ts`](api.d.ts)) has
  `setOverride(slot, team, id)` for a model on this connection only (a store item, a gang perk, an
  event: it wins over the player's pick, skips the access rules and ends on disconnect),
  `assign(steamId, team, id, locked)` to save an assignment like `sm_pm_assign`, and `models()`
  to list what is configured. Declare `@edgegamers/s2s-playermodels` as a plugin dependency
  (or optional dependency) to use it.
- **Game modes**: a mode whose models mean something (TTT's role uniforms, a special day)
  answers `OnModelApply` with Handled to keep its own model. See [`api.d.ts`](api.d.ts). TTT does
  not do this yet, so don't load this plugin on TTT servers.

## Status

Builds, and its config and model-choice rules are tested. Not yet verified on a live server; the
first things to check there are the model paths and the glove behaviour.
