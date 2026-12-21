// Putting a model on a pawn. Engine access lives here; the choice of model is select.ts.
import { after, nextFrame } from '@s2script/sdk';
import { Player } from '@s2script/cs2';
import type { ModelDef } from './config';

/** Spawn and round setup can put the player's own inventory gloves back after the model goes on. */
const GLOVE_RECHECK_MS = [150, 600];

const alive = (p: Player): boolean => p.pawn?.isValid === true && p.pawn.lifeState === 0;

/** The same player on the same connection, alive. */
function still(slot: number, userId: number): Player | null {
  const p = Player.fromSlot(slot);
  return p && p.userId === userId && alive(p) ? p : null;
}

/**
 * Take econ gloves (WeaponPaints', or the player's inventory pair) off the pawn, so the hands
 * built into the model show. The view is refreshed the way WeaponPaints refreshes gloves.
 */
function clearEconGloves(player: Player): void {
  const pawn = player.pawn;
  if (!pawn?.isValid) return;
  const gloves = pawn.econGloves;
  if ((gloves.itemDefinitionIndex ?? 0) === 0 && gloves.initialized !== true) return;
  gloves.itemDefinitionIndex = 0;
  gloves.initialized = false;
  pawn.ref.acceptInput('SetBodygroup', 'first_or_third_person,0');
  const ref = pawn.ref;
  after(200, () => { if (ref.isValid()) ref.acceptInput('SetBodygroup', 'first_or_third_person,1'); });
}

/**
 * Set `model` on the player's pawn on the next frame, after the engine has put the team agent on
 * (as WeaponPaints does for agents). `allowed` is asked again at that moment, so a game mode that
 * starts vetoing in between wins.
 */
export function applyModel(player: Player, model: ModelDef, allowed: (p: Player) => boolean): void {
  const slot = player.slot, userId = player.userId;
  nextFrame().then(() => {
    const p = still(slot, userId);
    if (!p || !allowed(p)) return;
    const pawn = p.pawn!;
    if (!pawn.ref.setModel(model.path)) {
      console.log(`[PlayerModels] could not set ${model.path} on slot ${slot}`);
      return;
    }
    for (const [name, value] of model.bodygroups) pawn.ref.acceptInput('SetBodygroup', `${name},${value}`);
    if (model.gloves !== 'model') return;
    clearEconGloves(p);
    for (const ms of GLOVE_RECHECK_MS) {
      after(ms, () => {
        const again = still(slot, userId);
        if (again && allowed(again)) clearEconGloves(again);
      });
    }
  }).catch(() => undefined);
}
