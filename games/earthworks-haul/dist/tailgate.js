import { MathUtils, Quaternion, Vector3 } from 'three';

const Z = new Vector3(0, 0, 1);
const GRAVITY = new Vector3(0, -9.81, 0);
const deg = MathUtils.degToRad;
const plateHeight = 1.12;
const innerFaceOffset = .064;
// A uniform plate swinging from its upper edge has m*lCOM/I = 3/(2*h).
const torqueScale = 1.5 / plateHeight;

export class Tailgate {
  constructor(bedPivot, hinge, chassisCG, floor) {
    this.baseOffset = bedPivot.position.clone();
    this.baseOffset.y -= chassisCG;
    this.pin = hinge.position.clone();
    this.sillDepth = this.pin.y - floor;
    this.chassisQ = new Quaternion();
    this.bedQ = new Quaternion();
    this.inverseQ = new Quaternion();
    this.axis = new Vector3();
    this.offset = new Vector3();
    this.pinOffset = new Vector3();
    this.omega = new Vector3();
    this.velocity = new Vector3();
    this.lastVelocity = new Vector3();
    this.accel = new Vector3();
    this.effectiveG = new Vector3();
    this.reset();
  }

  reset() {
    this.angle = this.rate = this.gap = 0;
    this.lastSpin = 0;
    this.latched = true;
    this.initialized = false;
    this.accel.set(0, 0, 0);
  }

  step(dt, body, bedAngle, bedRate) {
    this.chassisQ.copy(body.quaternion);
    this.bedQ.setFromAxisAngle(Z, bedAngle).premultiply(this.chassisQ);
    this.inverseQ.copy(this.bedQ).invert();
    this.axis.copy(Z).applyQuaternion(this.bedQ);
    this.pinOffset.copy(this.pin).applyQuaternion(this.bedQ);
    this.offset.copy(this.baseOffset).applyQuaternion(this.chassisQ).add(this.pinOffset);
    this.omega.copy(body.angularVelocity);
    this.velocity.copy(this.omega).cross(this.offset).add(body.velocity);
    this.effectiveG.crossVectors(this.axis, this.pinOffset);
    this.velocity.addScaledVector(this.effectiveG, bedRate);
    this.omega.addScaledVector(this.axis, bedRate).applyQuaternion(this.inverseQ);

    if (this.initialized) {
      this.effectiveG.subVectors(this.velocity, this.lastVelocity).multiplyScalar(1 / dt);
      this.accel.lerp(this.effectiveG, -Math.expm1(-dt * 16));
      this.rate += this.omega.z - this.lastSpin;
    }
    this.lastSpin = this.omega.z;
    this.lastVelocity.copy(this.velocity);
    this.initialized = true;
    if (this.latched && bedAngle > deg(4)) this.latched = false;
    if (this.latched) {
      this.rate = 0;
      return;
    }

    this.effectiveG.copy(GRAVITY).sub(this.accel).applyQuaternion(this.inverseQ);
    const { x: gx, y: gy } = this.effectiveG;
    const { x: wx, y: wy } = this.omega;
    const catchContact = Math.max(0, 1 - bedAngle / deg(3));
    const steps = Math.max(1, Math.ceil(dt * 120));
    const h = dt / steps;
    for (let n = 0; n < steps; n++) {
      const s = Math.sin(this.angle), c = Math.cos(this.angle);
      // Project effective gravity and the rotating frame's centrifugal term onto
      // the tangent of the gate. The hinge-axis speed change was applied above.
      const centrifugal = (-wx * s - wy * c) * (-wx * c + wy * s);
      const torque = torqueScale * (-c * gx + s * gy) - centrifugal;
      const cam = catchContact * (8 + 13 * this.angle);
      this.rate += (torque - cam - (1.8 + 3 * catchContact) * this.rate) * h;
      this.angle += this.rate * h;
      if (this.angle < 0 || this.angle > deg(102)) {
        this.angle = MathUtils.clamp(this.angle, 0, deg(102));
        this.rate = Math.abs(this.rate) > .13 ? -.14 * this.rate : 0;
      }
      if (bedAngle < deg(1.8) && this.angle < deg(.8) && this.rate < .18) {
        this.latched = true;
        this.angle = this.rate = 0;
        break;
      }
    }
    // Perpendicular clear distance between the floor's rear seat and the moving
    // inner face. The same hinge angle orients the mesh and the collision box.
    this.gap = Math.max(0, this.sillDepth * Math.sin(this.angle) - innerFaceOffset * (1 - Math.cos(this.angle)));
  }
}
