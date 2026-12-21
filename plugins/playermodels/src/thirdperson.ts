// Third person, so players can see their model. Only while standing still: it switches on for a
// player who isn't moving and switches back off the moment they move, jump or die.
import { every, type Timer } from '@s2script/sdk';
import { CustomCameraMode, Pawn, Player, type CustomPlayerCamera } from '@s2script/cs2';

/** Units per second below which a player counts as standing still (walking is ~130). */
export const STILL_SPEED = 5;
const FL_ONGROUND = 1;
const CHECK_MS = 100;

/** Standing still on the ground, from a kinematics snapshot (velocity xyz, m_fFlags). */
export function standingStill(vx: number, vy: number, vz: number, flags: number): boolean {
  if (![vx, vy, vz, flags].every(Number.isFinite)) return false;
  return (flags & FL_ONGROUND) !== 0 && Math.hypot(vx, vy, vz) < STILL_SPEED;
}

export type StartResult = 'on' | 'moving' | 'dead' | 'unavailable';

interface Viewer { userId: number; camera: CustomPlayerCamera }

export function createThirdPerson(distance: () => number, onForcedOff: (slot: number) => void) {
  const viewers = new Map<number, Viewer>();
  let snap: Float64Array | null = null;
  let timer: Timer | null = null;

  function still(player: Player): boolean | null {
    const pawn = player.pawn;
    if (!pawn?.isValid || pawn.lifeState !== 0) return null;
    snap ??= new Float64Array(Pawn.KINEMATICS_SLOTS);
    if (!pawn.readKinematics(snap)) return false;
    return standingStill(snap[6]!, snap[7]!, snap[8]!, snap[9]!);
  }

  function release(slot: number): boolean {
    const viewer = viewers.get(slot);
    if (!viewer) return false;
    viewers.delete(slot);
    if (viewer.camera.isValid()) viewer.camera.setMode(CustomCameraMode.DISABLED);
    if (viewers.size === 0 && timer) { timer.kill(); timer = null; }
    return true;
  }

  function check(): void {
    for (const [slot, viewer] of [...viewers]) {
      const player = Player.fromSlot(slot);
      if (!player || player.userId !== viewer.userId || !viewer.camera.isValid()) { release(slot); continue; }
      if (still(player) !== true) {
        release(slot);
        onForcedOff(slot);
      }
    }
  }

  function start(player: Player): StartResult {
    const state = still(player);
    if (state === null) return 'dead';
    if (!state) return 'moving';
    const pawn = player.pawn!;
    const camera = pawn.getCustomCamera();
    if (!camera) return 'unavailable';
    const configured = camera.setFollowConfig({
      followEntity: pawn.ref,
      followEyes: true,
      // forward / left / up, turned with the player's view: behind and a little above.
      cameraOffset: { x: -distance(), y: 0, z: 10 },
      clipCameraOffset: true,
    });
    if (!configured || !camera.setMode(CustomCameraMode.FOLLOW_POSITION)) {
      camera.setMode(CustomCameraMode.DISABLED);
      return 'unavailable';
    }
    viewers.set(player.slot, { userId: player.userId, camera });
    timer ??= every(CHECK_MS, check);
    return 'on';
  }

  return {
    start,
    /** Back to first person. False when the player was not in third person. */
    stop: release,
    active: (slot: number): boolean => viewers.has(slot),
    /** Everyone back to first person (round end, map end, unload). */
    reset(): void { for (const slot of [...viewers.keys()]) release(slot); },
  };
}
