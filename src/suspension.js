import * as THREE from 'three';

// ---------------------------------------------------------------------------
// SuspensionPose — spring-damper body pose for the RC cars.
//
// The old pose tilted the car to the analytic ground normal under its center,
// which is discontinuous at ramp seams and rooftop edges: clip a wedge
// footprint and the whole car snaps to (or sticks at) the wedge slope while
// visibly parked on flat ground. Instead, the body now rests on four virtual
// wheel contacts: ground height is sampled at each wheel, pitch/roll targets
// come from the height differences across the wheelbase/track, and damped
// springs carry the body toward them. A wheel crossing a seam changes the
// target gradually, and a spring always settles at its target — so a stuck
// tilt is impossible by construction. Landings compress and rebound, throttle
// squats the tail, braking dives the nose, and mid-air the nose follows the
// flight arc instead of snapping flat.
//
// Used by both the local car (PlayerCar) and network cars (RemoteCars).
// ---------------------------------------------------------------------------

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const MAX_TILT = 0.62; // rad — cliff edges clamp the body instead of flipping it

export class SuspensionPose {
  /** halfL/halfW: wheel contact offsets from the body center, world units. */
  constructor(halfL = 1.3, halfW = 1.0) {
    this.halfL = halfL;
    this.halfW = halfW;
    this.pitch = 0; // nose-up positive
    this.roll = 0; // +X side up positive
    this.pitchV = 0;
    this.rollV = 0;
    this._e = new THREE.Euler(0, 0, 0, 'YXZ');
  }

  /** Hard teleport (room switch): settle instantly so no old lean carries over. */
  reset() {
    this.pitch = 0;
    this.roll = 0;
    this.pitchV = 0;
    this.rollV = 0;
  }

  /** Compress the springs on touchdown; vyImpact is the (negative) landing speed. */
  land(vyImpact) {
    this.pitchV += clamp(vyImpact * 0.06, -1.6, 0);
  }

  /**
   * Advance the springs and write the pose into `quaternion`.
   * heightAt(x, z) samples the drivable ground under a wheel contact.
   * opts: { vy, planarSpeed, pitchBias } — flight arc + squat/dive inputs.
   */
  update(quaternion, dt, x, y, z, yaw, grounded, heightAt, opts = {}) {
    let pitchT = 0;
    let rollT = 0;
    if (grounded) {
      // wheel contacts in world space (car forward = +Z rotated by yaw)
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);
      const fx = sin * this.halfL;
      const fz = cos * this.halfL;
      const lx = cos * this.halfW;
      const lz = -sin * this.halfW;
      // clamp samples near the body so a cliff under one wheel tips the car
      // instead of folding it over the edge
      const hFL = clamp(heightAt(x + fx + lx, z + fz + lz), y - 3, y + 3);
      const hFR = clamp(heightAt(x + fx - lx, z + fz - lz), y - 3, y + 3);
      const hRL = clamp(heightAt(x - fx + lx, z - fz + lz), y - 3, y + 3);
      const hRR = clamp(heightAt(x - fx - lx, z - fz - lz), y - 3, y + 3);
      pitchT = Math.atan2((hFL + hFR - hRL - hRR) / 2, this.halfL * 2);
      rollT = Math.atan2((hFL + hRL - hFR - hRR) / 2, this.halfW * 2);
      pitchT += opts.pitchBias || 0;
    } else {
      // ballistic: the nose rises on the way up and drops into the fall
      const planar = Math.max(8, opts.planarSpeed || 0);
      pitchT = Math.atan2(opts.vy || 0, planar) * 0.5;
    }
    pitchT = clamp(pitchT, -MAX_TILT, MAX_TILT);
    rollT = clamp(rollT, -MAX_TILT, MAX_TILT);

    // slightly underdamped with wheels down (a visible settle-bounce),
    // floatier mid-air; sub-stepped so a slow frame can't blow up the spring
    const K = grounded ? 120 : 30;
    const D = grounded ? 14 : 7;
    let r = Math.min(dt, 0.12);
    while (r > 1e-4) {
      const h = Math.min(r, 1 / 60);
      this.pitchV += (-K * (this.pitch - pitchT) - D * this.pitchV) * h;
      this.rollV += (-K * (this.roll - rollT) - D * this.rollV) * h;
      this.pitch += this.pitchV * h;
      this.roll += this.rollV * h;
      r -= h;
    }

    this._e.set(-this.pitch, yaw, this.roll);
    quaternion.setFromEuler(this._e);
  }
}

/** Wheel contact offsets for a car type's shape (matches CarModel's wheels). */
export function wheelOffsets(shape) {
  return { halfL: shape.body[2] / 2 - 0.8, halfW: shape.body[0] / 2 + 0.1 };
}
