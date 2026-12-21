/**
 * @edgegamers/s2s-playermodels — custom player models (s2script interop protocol 2).
 *
 * A game mode whose models carry meaning (TTT roles, a Jailbreak special day) answers
 * `OnModelApply` with Handled or Stop, and the player keeps whatever the mode put on them.
 */
import type { Hook } from "@s2script/sdk/interfaces";

export interface ModelRequest {
  slot: number;
  userId: number;
  /** Decimal SteamID64. */
  steamId: string;
  /** 2 = T, 3 = CT. */
  team: number;
  /** The model's id in PlayerModels.json. */
  id: string;
  /** The .vmdl path about to be set. */
  path: string;
}

/** One model from PlayerModels.json. */
export interface ModelInfo {
  id: string;
  name: string;
  path: string;
  /** Decimal workshop id of the addon that ships it, or "" for a model the server already has. */
  workshop: string;
  /** Teams that may wear it: 2 = T, 3 = CT. */
  teams: number[];
  /** Its addon is sent to clients (always true with check_addons off). */
  loaded: boolean;
}

export interface PlayerModels {
  /** Put the player's model back on now (after a mode stops vetoing). False when nothing was applied. */
  refresh(slot: number): boolean;
  /** The id of the model the player wears on their current team, or "" for the stock agent. */
  current(slot: number): string;
  /** Every configured model, for a plugin that builds its own menu or validates ids. */
  models(): ModelInfo[];
  /**
   * For this connection only, not saved: put model `id` on the player (a store item, a gang perk,
   * an event). `team` is 2, 3, or 0 for both. `"none"` forces the stock agent, `""` removes the
   * override. It wins over the player's pick and over assignments, and skips the model's access
   * rules, so the calling plugin decides who gets it; a model whose addon is not loaded is still
   * skipped. The player can't change it in the menu while it lasts. It ends on disconnect.
   * A custom model goes on at once if the player is alive; the stock agent waits for their next
   * spawn. False for an unknown id or team, a bot, or an empty slot.
   */
  setOverride(slot: number, team: number, id: string): boolean;
  /**
   * Save an assignment to PlayerModels.json, like `sm_pm_assign`: works for offline players and
   * lasts across restarts. `team` is 2, 3, or 0 for both. `""` clears it. `locked` stops the player
   * changing it. An assignment also lets the player wear a restricted model. False for an unknown
   * id or team, a malformed SteamID64, or a config that could not be saved.
   */
  assign(steamId: string, team: number, id: string, locked: boolean): boolean;
}

export declare function refresh(slot: number): boolean;
export declare function current(slot: number): string;
export declare function models(): ModelInfo[];
export declare function setOverride(slot: number, team: number, id: string): boolean;
export declare function assign(steamId: string, team: number, id: string, locked: boolean): boolean;

export interface Contract {
  methods: PlayerModels;
  forwards: {
    /** A custom model is about to be set on the player. Handled/Stop leaves their model alone. */
    OnModelApply: Hook<ModelRequest>;
  };
}
