import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import CarModel from './CarModel.jsx';
import { SuspensionPose, wheelOffsets } from '../suspension.js';
import { remoteStates } from '../net.js';
import { useStore } from '../store.js';
import { hubHeight } from '../../shared/terrain.js';
import { CAR_TYPES, DEFAULT_CAR } from '../../shared/config.js';

const TWO_PI = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerpAngle = (a, b, t) => {
  let d = (b - a) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  if (d < -Math.PI) d += TWO_PI;
  return a + d * t;
};

function RemoteCar({ info }) {
  const infected = useStore((s) => s.mode === 'tag' && s.infected.includes(info.id));
  const group = useRef();
  const speedRef = useRef(0);
  const steerRef = useRef(0);
  const boostRef = useRef(false);
  const driftRef = useRef(0);
  const yawRef = useRef(0);
  const lastY = useRef(0);
  const suspension = useMemo(() => {
    const { halfL, halfW } = wheelOffsets((CAR_TYPES[info.car] || CAR_TYPES[DEFAULT_CAR]).shape);
    return new SuspensionPose(halfL, halfW);
  }, [info.car]);

  useFrame((_, dt) => {
    const s = remoteStates.get(info.id);
    const g = group.current;
    if (!s || !g) return;
    const t = Math.min(1, 12 * dt); // smooth toward the last known server state
    g.position.x += (s.p[0] - g.position.x) * t;
    g.position.y += (s.p[1] - g.position.y) * t;
    g.position.z += (s.p[2] - g.position.z) * t;
    const newYaw = lerpAngle(yawRef.current, s.yaw, t);
    // derive a steering value from yaw rate so remote wheels turn too
    const yawRate = dt > 0 ? (newYaw - yawRef.current) / dt : 0;
    steerRef.current += (Math.max(-1, Math.min(1, yawRate / 2.5)) - steerRef.current) * t;
    yawRef.current = newYaw;
    speedRef.current = s.speed;
    boostRef.current = !!s.boost;

    // pose: same wheel-contact suspension as the local car. Grounded uses a
    // loose threshold since the interpolated y trails the server state; a car
    // that's clearly airborne holds its flight attitude instead of inheriting
    // the tilt of the terrain far below it.
    const inHub = useStore.getState().mode === 'hub';
    const { x, y, z } = g.position;
    const vyEst = dt > 0 ? clamp((y - lastY.current) / dt, -50, 50) : 0;
    lastY.current = y;
    const grounded = !inHub || y <= hubHeight(x, z, y) + 1.5;
    suspension.update(
      g.quaternion,
      dt,
      x,
      y,
      z,
      newYaw,
      grounded,
      inHub ? (wx, wz) => hubHeight(wx, wz, y) : () => 0,
      {
        vy: vyEst,
        planarSpeed: Math.abs(s.speed),
        pitchBias: s.boost ? 0.05 : 0,
      }
    );
  });

  return (
    <group ref={group} position={[0, 0, 0]}>
      <CarModel
        color={info.color}
        name={info.name}
        carType={info.car}
        speedRef={speedRef}
        steerRef={steerRef}
        boostRef={boostRef}
        driftRef={driftRef}
        infected={infected}
      />
    </group>
  );
}

export default function RemoteCars() {
  const players = useStore((s) => s.players);
  const myId = useStore((s) => s.myId);
  return (
    <>
      {Object.values(players)
        .filter((p) => p.id !== myId)
        .map((p) => (
          <RemoteCar key={p.id} info={p} />
        ))}
    </>
  );
}
