// Third person, so players can see their model. Only while standing still: it switches on for a
// player who isn't moving and switches back off the moment they move, jump or die.
//
// The mouse orbits the camera around the player. Their model keeps facing where it faced when
// third person started: each command's view angles are read for the camera and then put back to
// that facing before the game runs the command. The camera stays a fixed distance from the
// player's eyes and is pulled in front of walls, so it can't be flown away to look around.
import { createScope, Trace, TraceMask, Vector, QAngle, type Scope } from '@s2script/sdk';
import { CustomCameraMode, Pawn, Player, type CustomPlayerCamera } from '@s2script/cs2';

/** Units per second below which a player counts as standing still (walking is ~130). */
export const STILL_SPEED = 5;
const FL_ONGROUND = 1;
const EYE_HEIGHT = 64;
/** Kept between the camera and a wall it was pulled in front of. */
const WALL_GAP = 8;
const MAX_PITCH = 80;

/** Standing still on the ground, from a kinematics snapshot (velocity xyz, m_fFlags). */
export function standingStill(vx: number, vy: number, vz: number, flags: number): boolean {
  if (![vx, vy, vz, flags].every(Number.isFinite)) return false;
  return (flags & FL_ONGROUND) !== 0 && Math.hypot(vx, vy, vz) < STILL_SPEED;
}

/** Where the camera sits: `distance` behind `anchor` along the view (pitch/yaw in degrees). */
export function orbitPosition(anchor: [number, number, number], pitch: number, yaw: number, distance: number): [number, number, number] {
  const p = (Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch)) * Math.PI) / 180;
  const y = (yaw * Math.PI) / 180;
  const forward = [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p)];
  return [anchor[0] - forward[0]! * distance, anchor[1] - forward[1]! * distance, anchor[2] - forward[2]! * distance];
}

export type StartResult = 'on' | 'moving' | 'dead' | 'unavailable';

interface Viewer {
  userId: number;
  camera: CustomPlayerCamera;
  /** The facing the model keeps (pitch, yaw). */
  hold: [number, number];
  /** Where the mouse points the camera (pitch, yaw). */
  look: [number, number];
}

export function createThirdPerson(distance: () => number, onForcedOff: (slot: number) => void) {
  const viewers = new Map<number, Viewer>();
  let snap: Float64Array | null = null;
  /** Created in the load window (init); holds the hooks only while someone is in third person. */
  let scope: Scope | null = null;
  let armed = false;

  function kinematics(player: Player): Float64Array | null {
    const pawn = player.pawn;
    if (!pawn?.isValid || pawn.lifeState !== 0) return null;
    snap ??= new Float64Array(Pawn.KINEMATICS_SLOTS);
    return pawn.readKinematics(snap) ? snap : null;
  }

  function release(slot: number): boolean {
    const viewer = viewers.get(slot);
    if (!viewer) return false;
    viewers.delete(slot);
    if (viewer.camera.isValid()) viewer.camera.setMode(CustomCameraMode.DISABLED);
    if (viewers.size === 0 && armed) { scope?.clear(); armed = false; }
    return true;
  }

  /** Before each command: remember where the mouse points, then keep the model's facing. */
  function onCommand(cmd: { viewAngles: QAngle }, slot: number): void {
    const viewer = viewers.get(slot);
    if (!viewer) return;
    const a = cmd.viewAngles;
    viewer.look = [a.x, a.y];
    cmd.viewAngles = new QAngle(viewer.hold[0], viewer.hold[1], 0);
  }

  /** Place the camera for one viewer. False when they moved, died or left. */
  function place(slot: number, viewer: Viewer): boolean {
    const player = Player.fromSlot(slot);
    if (!player || player.userId !== viewer.userId || !viewer.camera.isValid()) return false;
    const k = kinematics(player);
    if (!k || !standingStill(k[6]!, k[7]!, k[8]!, k[9]!)) return false;
    const anchor: [number, number, number] = [k[0]!, k[1]!, k[2]! + EYE_HEIGHT];
    const [pitch, yaw] = viewer.look;
    const want = orbitPosition(anchor, pitch, yaw, distance());
    const hit = Trace.line(new Vector(...anchor), new Vector(...want), { mask: TraceMask.WorldOnly });
    const reach = hit.didHit ? Math.max(0, hit.fraction * distance() - WALL_GAP) : distance();
    viewer.camera.ref.teleport(orbitPosition(anchor, pitch, yaw, reach), [Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch)), yaw, 0]);
    return true;
  }

  /** After simulation: end third person for anyone who moved, and place every camera. */
  function onFrame(): void {
    for (const [slot, viewer] of [...viewers]) {
      if (place(slot, viewer)) continue;
      const moved = Player.fromSlot(slot)?.userId === viewer.userId;
      release(slot);
      if (moved) onForcedOff(slot);
    }
  }

  function arm(): void {
    if (armed || !scope) return;
    armed = true;
    scope.clients.onRunCmd((cmd, info) => { onCommand(cmd, info.slot); });
    scope.server.onGameFrame(onFrame, { phase: 'post' });
  }

  function start(player: Player): StartResult {
    const pawn = player.pawn;
    if (!pawn?.isValid || pawn.lifeState !== 0) return 'dead';
    const k = kinematics(player);
    if (!k || !standingStill(k[6]!, k[7]!, k[8]!, k[9]!)) return 'moving';
    const facing: [number, number] = [k[3]!, k[4]!];
    const camera = scope ? pawn.getCustomCamera() : null;
    if (!camera) return 'unavailable';
    const viewer: Viewer = { userId: player.userId, camera, hold: facing, look: [...facing] };
    // Placed before the mode switch, so the first frame in third person is already behind them.
    if (!place(player.slot, viewer) || !camera.setMode(CustomCameraMode.CONTROLLED)) {
      camera.setMode(CustomCameraMode.DISABLED);
      return 'unavailable';
    }
    viewers.set(player.slot, viewer);
    arm();
    return 'on';
  }

  return {
    /** Call from OnPluginStart: scopes can only be made while the plugin loads. */
    init(): void { scope ??= createScope(); },
    start,
    /** Back to first person. False when the player was not in third person. */
    stop: release,
    active: (slot: number): boolean => viewers.has(slot),
    /** Everyone back to first person (round end, map end, unload). */
    reset(): void { for (const slot of [...viewers.keys()]) release(slot); },
  };
}
