import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const clamp = THREE.MathUtils.clamp;
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const PI = Math.PI;
const LENGTH = 4.22, OUTER = 3.98;
const finite = (x, fallback) => Number.isFinite(x) ? x : fallback;
const nearly = (a, b) => Math.abs(a - b) < 1e-5;

function assemble(kind, gltf) {
  const root = gltf.scene.getObjectByName('Machine') || gltf.scene;
  const forwarder = kind === 'forwarder';
  const find = name => root.getObjectByName(name);
  const turret = find('CraneYaw'), boom = find('MainBoom'), dip = find('OuterBoom');
  const wrist = find('Wrist'), mount = find('ToolMount'), head = find('ToolHead'), point = find('WorkPoint');
  if (![turret, boom, dip, wrist, mount, head, point].every(Boolean)) throw new Error('吊臂或机具节点缺失：'+kind);
  const wheels = [], controls = [];
  root.traverse(obj => {
    if (/^Wheel_\d+_[LR]$/.test(obj.name)) wheels.push(obj);
    if (!obj.isMesh) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    const glass = list.some(material => material.transparent || /Glazing/i.test(material.name));
    obj.castShadow = !glass;
    obj.receiveShadow = !glass;
    if (glass) {
      for (const material of list) {
        material.depthWrite = false;
        material.side = THREE.DoubleSide;
      }
      obj.renderOrder = 1;
    }
  });
  // An operator looking along local +Z has positive local X on their left.
  const left = find('Control_R'), right = find('Control_L');
  const throttle = find('Pedal_Throttle'), reverse = find('Pedal_Reverse'), brake = find('ParkBrake');
  for (const [interaction, object] of [['left', left], ['right', right], ['throttle', throttle], ['reverse', reverse], ['brake', brake]]) {
    if (object) controls.push({ kind: interaction, object });
  }
  const cabEye = new THREE.Vector3(...(forwarder ? [0,2.94,2.02] : [-.36,2.94,1.41]));
  const eyeNode = find('CabEye');
  if (eyeNode) root.worldToLocal(eyeNode.getWorldPosition(cabEye));

  const jawLeft = find('Jaw_L'), jawRight = find('Jaw_R');
  const feedLeft = find('Feed_L'), feedRight = find('Feed_R');
  const mountHeight = forwarder ? .62 : .72;
  const offset = mountHeight - .22;
  const tmp = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
  const wanted = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const baseQuaternion = new THREE.Quaternion(), worldYaw = new THREE.Quaternion();
  const hydraulic = [
    {
      barrel: find('Cylinder1Barrel'), ram: find('Cylinder1Ram'),
      base: turret, basePoint: new THREE.Vector3(.235,-.39,-.44),
      pin: boom, pinPoint: new THREE.Vector3(.235,-.085,1.15), barrelLength: .90
    },
    {
      barrel: find('Cylinder2Barrel'), ram: find('Cylinder2Ram'),
      base: boom, basePoint: new THREE.Vector3(-.198,.20,2.53),
      pin: dip, pinPoint: new THREE.Vector3(-.198,.15,.68), barrelLength: 1.04
    }
  ];
  let rollerPhase = 0;

  function actuate(link) {
    if (!link.barrel || !link.ram) return;
    const { barrel, ram } = link;
    root.worldToLocal(link.base.localToWorld(u.copy(link.basePoint)));
    root.worldToLocal(link.pin.localToWorld(v.copy(link.pinPoint)));
    const axis = tmp.copy(v).sub(u);
    const span = axis.length();
    if (span < .025) return;
    axis.multiplyScalar(1 / span);
    const barrelLength = Math.min(link.barrelLength, span - .025);
    barrel.position.copy(u);
    barrel.quaternion.setFromUnitVectors(Z, axis);
    barrel.scale.z = barrelLength;
    const start = Math.max(0, barrelLength - .065);
    ram.position.copy(u).addScaledVector(axis, start);
    ram.quaternion.copy(barrel.quaternion);
    ram.scale.z = span - start;
  }

  function update(pose = {}, dt = 0) {
    const manualYaw = finite(pose.yaw, forwarder ? -.6 : .21);
    const reach = clamp(finite(pose.reach, 4.65), 1, 8.12);
    const lift = finite(pose.lift, 1.25);
    if (pose.target) goal.copy(pose.target);
    else {
      goal.set(turret.position.x + Math.sin(manualYaw) * reach, lift, turret.position.z + Math.cos(manualYaw) * reach);
      root.localToWorld(goal);
    }
    const chassisAxis = root.getWorldDirection(tmp);
    const baseHeading = Math.atan2(chassisAxis.x, chassisAxis.z);
    const azimuth = pose.target ? finite(pose.toolYaw, baseHeading + manualYaw) : baseHeading + manualYaw;
    const roll = forwarder ? 0 : clamp(finite(pose.roll, 0), -PI * .55, PI * .55);
    // The yoke hangs plumb. The harvester tilts at its lower hinge, so the grab point
    // sweeps about that hinge rather than around the outer tip of the crane.
    wanted.copy(goal);
    wanted.x += Math.sin(azimuth) * Math.sin(roll) * offset;
    wanted.z += Math.cos(azimuth) * Math.sin(roll) * offset;
    wanted.y += .22 + Math.cos(roll) * offset;
    root.worldToLocal(wanted).sub(turret.position);
    const horizontal = Math.hypot(wanted.x, wanted.z);
    const span = clamp(Math.hypot(horizontal,wanted.y), Math.abs(LENGTH-OUTER)+.015, LENGTH+OUTER-.012);
    if (horizontal>.001) turret.rotation.y = Math.atan2(wanted.x,wanted.z);
    const shoulder = Math.atan2(wanted.y,horizontal) + Math.acos(clamp((LENGTH*LENGTH + span*span - OUTER*OUTER)/(2*LENGTH*span),-1,1));
    const elbow = Math.acos(clamp((span*span - LENGTH*LENGTH - OUTER*OUTER)/(2*LENGTH*OUTER),-1,1));
    boom.rotation.x = -shoulder;
    dip.rotation.x = elbow;
    wrist.getWorldQuaternion(baseQuaternion);
    worldYaw.setFromAxisAngle(Y, azimuth);
    mount.quaternion.copy(baseQuaternion.invert()).multiply(worldYaw);
    head.rotation.x = roll;

    const grip = clamp(finite(pose.grip, 0), 0, 1);
    if (forwarder) {
      if (jawLeft) jawLeft.rotation.z = -.70 + .98 * grip;
      if (jawRight) jawRight.rotation.z = .70 - .98 * grip;
    } else {
      if (jawLeft) jawLeft.rotation.y = -.66 + .83 * grip;
      if (jawRight) jawRight.rotation.y = .66 - .83 * grip;
      if (roll>1.35 && grip>.9 && dt>0) rollerPhase=(rollerPhase+dt*9.5)%(PI*2);
      if (feedLeft) feedLeft.rotation.z = rollerPhase;
      if (feedRight) feedRight.rotation.z = -rollerPhase;
    }
    for (const link of hydraulic) actuate(link);

    const wheelSpin = finite(pose.distance,0)/.80;
    for (const wheel of wheels) if (!nearly(wheel.rotation.x,wheelSpin)) wheel.rotation.x=wheelSpin;
    const input = pose.controls || {};
    if (left) left.rotation.set(clamp(finite(input.leftY,0),-1,1)*.32,0,clamp(finite(input.leftX,0),-1,1)*.32);
    if (right) right.rotation.set(clamp(finite(input.rightY,0),-1,1)*.32,0,clamp(finite(input.rightX,0),-1,1)*.32);
    if (throttle) throttle.rotation.x = -.06 + clamp(finite(input.throttle,0),0,1)*.31;
    if (reverse) reverse.rotation.x = -.06 + clamp(finite(input.reverse,0),0,1)*.31;
    if (brake) brake.rotation.x = pose.parked ? -.34 : .33;
  }
  function getTip(out = new THREE.Vector3()) { return point.getWorldPosition(out); }
  update();
  return {root,cabEye,controls,getTip,update};
}

export async function createMachines(scene) {
  const loader = new GLTFLoader();
  const entries = await Promise.all(['harvester','forwarder'].map(async kind => {
    const gltf = await loader.loadAsync(new URL('../assets/'+kind+'.glb', import.meta.url).href);
    const machine = assemble(kind, gltf);
    scene.add(machine.root);
    return [kind,machine];
  }));
  return Object.fromEntries(entries);
}
