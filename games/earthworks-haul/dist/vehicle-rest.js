import {Body,Vec3} from './vendor/cannon-es.js';

// The handbrake and neutral rest have different release conditions. A sleeping
// dynamic body can be woken by a collision. A latched brake can break static adhesion under an external collision.
export class VehicleRest {
  constructor(body,grip){this.body=body;this.grip=grip;this.scratch=Array.from({length:4},()=>new Vec3());this.reset();}
  reset(){
    this.requested=false;this.locked=false;this.quietTime=0;this.height=NaN;this.overload=0;this.slideTime=0;
    this.body.type=Body.DYNAMIC;this.body.wakeUp();this.body.updateSolveMassProperties();
  }
  set(value){
    value=Boolean(value);
    if(value===this.requested)return this.requested;
    this.requested=value;this.quietTime=0;this.overload=0;this.slideTime=0;
    const body=this.body;
    if(this.locked&&!value){body.type=Body.DYNAMIC;this.locked=false;body.aabbNeedsUpdate=true;}
    body.wakeUp();body.updateSolveMassProperties();return value;
  }
  get stationary(){return this.locked||this.body.sleepState===Body.SLEEPING;}
  begin(active,ground){
    if(this.locked)return true;
    const b=this.body;
    this.beforeSpeed=Math.hypot(b.velocity.x,b.velocity.z);this.beforeYaw=Math.abs(b.angularVelocity.y);
    if(active||this.requested||(b.sleepState===Body.SLEEPING&&Math.abs(ground-this.height)>.016)||b.force.lengthSquared()>1||b.torque.lengthSquared()>1){
      if(b.sleepState===Body.SLEEPING)b.wakeUp();
      this.quietTime=0;
    }
    return b.sleepState===Body.SLEEPING;
  }
  collision(dt,reaction,lever,other,otherLever){
    if(!this.requested)return;
    const b=this.body,magnitude=Math.hypot(reaction.x,reaction.z);
    const adhesion=this.grip*b.mass*9.81*dt;
    this.overload=magnitude>adhesion*1.06?this.overload+dt:Math.max(0,this.overload-2*dt);
    if(!this.locked){if(magnitude>adhesion)this.slideTime=.28;return;}
    if(magnitude<=adhesion+b.mass*.12&&this.overload<.12)return;
    if(magnitude<=adhesion||other.type!==Body.DYNAMIC)return;
    const [normal,cross,inertia,impulse]=this.scratch;
    normal.set(reaction.x/magnitude,0,reaction.z/magnitude);
    const effectiveInverse=(body,arm)=>{
      arm.cross(normal,cross);body.invInertiaWorld.vmult(cross,inertia);
      return body.invMass+cross.dot(inertia);
    };
    const iOther=effectiveInverse(other,otherLever),iSelf=effectiveInverse(b,lever);
    const free=magnitude-adhesion,transfer=free*iOther/(iSelf+iOther);
    this.locked=false;this.slideTime=.32;this.overload=0;this.quietTime=0;
    b.type=Body.DYNAMIC;b.wakeUp();b.updateSolveMassProperties();b.aabbNeedsUpdate=true;
    // The solver just treated the parked body as immovable. Restore finite-mass
    // response at this hit and leave the ground's available friction impulse behind.
    normal.scale(transfer,impulse);b.applyImpulse(impulse,lever);
    normal.scale(free-transfer,impulse);other.applyImpulse(impulse,otherLever);
    this.beforeSpeed=Math.hypot(b.velocity.x,b.velocity.z);this.beforeYaw=Math.abs(b.angularVelocity.y);
  }
  finish(dt,{supported,quiet,gentle,ground}){
    const b=this.body;if(this.locked||b.sleepState===Body.SLEEPING)return;
    const horizontal=Math.hypot(b.velocity.x,b.velocity.z),yaw=Math.abs(b.angularVelocity.y);
    if(this.requested && supported){
      // The brake opposes actual translation/rotation until there is no rolling
      // speed to arrest. Capturing the pose at lever engagement would teleport a moving vehicle.
      this.slideTime=Math.max(0,this.slideTime-dt);
      const maxSpeed=Math.max(0,(this.beforeSpeed??horizontal)-3.6*dt);
      const fraction=horizontal?Math.min(1,maxSpeed/horizontal):0;
      b.velocity.x*=fraction;b.velocity.z*=fraction;
      b.angularVelocity.y*=yaw?Math.min(1,Math.max(0,(this.beforeYaw??yaw)-1.8*dt)/yaw):0;
      if(!this.slideTime&&horizontal<.08&&yaw<.09&&Math.abs(b.velocity.y)<.48){
        b.velocity.setZero();b.angularVelocity.setZero();b.force.setZero();b.torque.setZero();
        b.type=Body.KINEMATIC;b.updateSolveMassProperties();this.locked=true;b.aabbNeedsUpdate=true;
      }
      return;
    }
    if(quiet&&supported&&gentle&&horizontal<.045&&Math.abs(b.velocity.y)<.19&&b.angularVelocity.length()<.105){
      this.quietTime+=dt;
      if(this.quietTime>.45){this.height=ground;b.sleep();b.updateSolveMassProperties();}
    }else this.quietTime=0;
  }
}
