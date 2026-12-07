import { Vector3, MathUtils } from 'three';

const referenceZoom = 13;
const tanHalfFov = Math.tan(MathUtils.degToRad(55 / 2));
const smooth = (rate, dt) => 1 - Math.exp(-rate * dt);

export function createExteriorCamera() {
  const focus = new Vector3(), desired = new Vector3(), head = new Vector3(), point = new Vector3();
  const away = new Vector3(), right = new Vector3(), up = new Vector3();
  let lastLand, obstacles, lastRig, elbow, radius = referenceZoom, visibleRadius = referenceZoom;

  function update(camera, rig, state, land, {yaw, pitch, zoom, dt, snap}) {
    const {root} = rig, body = root.position;
    if (lastLand !== land) {
      lastLand = land;
      // The static terrain colliders comprise thin trunks, boulders and the depot.
      obstacles = land.obstacles.map(o => ({
        x: o.x, z: o.z, clearance: o.radius + .40,
        top: o.radius > .45 ? land.height(o.x, o.z) + 2 * o.radius : Infinity
      }));
    }
    if (lastRig !== rig) {
      lastRig = rig;
      elbow = root.getObjectByName('OuterBoom');
      snap = true;
    }
    const forwarder = state.vehicle === 'forwarder';
    const heading = state.machine.heading;
    const sinH = Math.sin(heading), cosH = Math.cos(heading);
    const working = state.busy || (Math.abs(state.speed) < .65 && state.target?.reachable);
    const rear = forwarder ? -4.75 : -4.12, front = forwarder ? 4.18 : 4.03;
    rig.getTip(head);
    desired.set(body.x, body.y + 2.55, body.z);
    if (working) {
      desired.lerp(head, .28);
      if (!state.busy && state.target) {
        desired.x += (state.target.x - desired.x) * .11;
        desired.z += (state.target.z - desired.z) * .11;
      }
    } else {
      const lookAhead = MathUtils.clamp(state.speed * .52, -1.6, 2.2);
      desired.x += sinH * lookAhead;
      desired.z += cosH * lookAhead;
    }
    if (snap) focus.copy(desired);
    else focus.lerp(desired, smooth(working ? 5.5 : 8, dt));

    const angle = heading + yaw, sinA = Math.sin(angle), cosA = Math.cos(angle);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    away.set(-sinA * cp, sp, -cosA * cp);
    right.set(-cosA, 0, sinA);
    up.crossVectors(away, right);
    // The driver can still zoom into the grapple. At the reference zoom fit the actual
    // chassis corners, elbow and head in a perspective frustum of any aspect ratio.
    const halfWidth = tanHalfFov * Math.max(.25, camera.aspect) * .84;
    const halfHeight = tanHalfFov * .83;
    let fit = 11.5;
    const include = (p, margin) => {
      point.subVectors(p, focus);
      fit = Math.max(fit, point.dot(away) + Math.max(
        (Math.abs(point.dot(right)) + margin) / halfWidth,
        (Math.abs(point.dot(up)) + margin) / halfHeight
      ));
    };
    for (const x of [-1.45, 1.45]) {
      for (const z of [rear, front]) {
        desired.set(x, .48, z).applyMatrix4(root.matrixWorld);
        include(desired, .3);
        desired.y += 2.9;
        include(desired, .2);
      }
    }
    include(head, .55);
    if (elbow) include(elbow.getWorldPosition(desired), .42);
    const want = fit * zoom / referenceZoom;
    radius = snap ? want : MathUtils.lerp(radius, want, smooth(8, dt));

    // Use the cylindrical trunk footprint rather than intersecting every branch mesh.
    // Constrain the orbit between the subject and the lens. Ignore a trunk directly
    // beside the grapple so it cannot pull the camera into the vehicle itself.
    const rayX = -sinA, rayZ = -cosA, rayLength = radius * cp;
    let maxDistance = radius;
    const obstruct = (x, z, size, top) => {
      const dx = x - focus.x, dz = z - focus.z;
      const along = dx * rayX + dz * rayZ;
      if (along <= 0 || along > rayLength + size) return;
      const lateral = Math.abs(dx * rayZ - dz * rayX);
      const feather = .85;
      if (lateral >= size + feather) return;
      const edge = along - Math.sqrt(Math.max(0, size * size - lateral * lateral));
      if (edge < 3.9 && along + size < rayLength - .6) return;
      const entry = Math.max(0, edge / cp);
      if (focus.y + entry * sp > top + .42) return;
      // Ease into the shorter orbit before a trunk reaches the line of sight.
      const blend = MathUtils.smoothstep(lateral, size, size + feather);
      const limit = MathUtils.lerp(Math.max(1, entry - .24), radius, blend);
      maxDistance = Math.min(maxDistance, limit);
    };
    for (const o of obstacles) obstruct(o.x, o.z, o.clearance, o.top);
    for (let i = 0; i < state.trees.length; i++) {
      const tree = state.trees[i];
      if (tree.status === 'standing') obstruct(tree.x, tree.z, land.trees[i].radius + .40, Infinity);
    }
    const other = state.vehicles[forwarder ? 'harvester' : 'forwarder'];
    const otherGround = land.height(other.x, other.z);
    const sx = Math.sin(other.heading), sz = Math.cos(other.heading);
    for (const z of [-2.5, 0, 2.5]) obstruct(other.x + sx*z, other.z + sz*z, 1.74, otherGround + 3.45);
    if (snap || maxDistance < visibleRadius) visibleRadius = maxDistance;
    else visibleRadius = MathUtils.lerp(visibleRadius, maxDistance, smooth(4.8, dt));

    desired.copy(focus).addScaledVector(away, visibleRadius);
    // Lift the eye if a crest intersects its line of sight.
    for (let i = 1; i <= 7; i++) {
      const t = i / 7;
      const x = MathUtils.lerp(focus.x, desired.x, t), z = MathUtils.lerp(focus.z, desired.z, t);
      const floor = land.height(x,z) + .65;
      desired.y = Math.max(desired.y, focus.y + (floor - focus.y) / t);
    }
    camera.position.copy(desired);
    camera.lookAt(focus);
  }
  return {update};
}
