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

export interface PlayerModels {
  /** Put the player's model back on now (after a mode stops vetoing). False when nothing was applied. */
  refresh(slot: number): boolean;
  /** The id of the model the player wears on their current team, or "" for the stock agent. */
  current(slot: number): string;
}

export declare function refresh(slot: number): boolean;
export declare function current(slot: number): string;

export interface Contract {
  methods: PlayerModels;
  forwards: {
    /** A custom model is about to be set on the player. Handled/Stop leaves their model alone. */
    OnModelApply: Hook<ModelRequest>;
  };
}
