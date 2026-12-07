import * as THREE from 'three';

// Mouse wheels send discrete notches and trackpads send many small deltas.
// Accumulate both in log-distance, then dolly once per presented frame.
export class WheelZoom {
  constructor(canvas,camera,orbit,enabled) {
    this.camera=camera;this.orbit=orbit;this.destination=null;
    this.offset=new THREE.Vector3();
    canvas.addEventListener('wheel',event=>{
      if(!enabled()||!orbit.enabled||!orbit.enableZoom||!event.deltaY)return;
      event.preventDefault();event.stopImmediatePropagation();
      const unit=event.deltaMode===1?16:event.deltaMode===2?canvas.clientHeight:1;
      const delta=THREE.MathUtils.clamp(event.deltaY*unit*(event.ctrlKey?8:1),-460,460);
      const from=this.destination??Math.log(orbit.getDistance());
      this.destination=THREE.MathUtils.clamp(from+delta*.00041,Math.log(orbit.minDistance),Math.log(orbit.maxDistance));
    },{capture:true,passive:false});
    // Hand a remaining wheel glide back to a touch pinch or a new orbit drag.
    canvas.addEventListener('pointerdown',()=>this.reset(),true);
  }
  reset(){this.destination=null;}
  step(dt) {
    if(this.destination===null)return false;
    const current=Math.log(this.orbit.getDistance()),gap=this.destination-current;
    const close=Math.abs(gap)<.00006;
    const radius=Math.exp(close?this.destination:current+gap*(-Math.expm1(-dt*17)));
    this.offset.subVectors(this.camera.position,this.orbit.target).setLength(radius);
    this.camera.position.copy(this.orbit.target).add(this.offset);
    if(close)this.reset();
    return true;
  }
}

// Use a stable chassis frame for the camera. Its position can be interpolated
// between physics ticks without filtering the operator's own look or slew input.
export class CameraMount {
  constructor(){
    this.position=new THREE.Vector3();this.previous=new THREE.Vector3();this.delta=new THREE.Vector3();
    this.rotation=new THREE.Quaternion();this.priorRotation=new THREE.Quaternion();
    this.rebase=new THREE.Matrix4();this.frame=new THREE.Matrix4();
    this.one=new THREE.Vector3(1,1,1);this.forward=new THREE.Vector3();
    this.heading=0;this.yawDelta=0;this.still=false;
  }
  reset(root){
    this.root=root;this.previous.copy(root.position);this.priorRotation.copy(root.quaternion);
    this.position.copy(root.position);this.rotation.copy(root.quaternion);
    this.delta.set(0,0,0);this.heading=this.readHeading();this.yawDelta=0;this.still=false;
  }
  readHeading(){
    this.forward.set(1,0,0).applyQuaternion(this.rotation);
    return Math.atan2(-this.forward.z,this.forward.x);
  }
  beforeStep(root){this.previous.copy(root.position);this.priorRotation.copy(root.quaternion);}
  update(root,stopped,alpha){
    if(root!==this.root){this.reset(root);return true;}
    this.delta.set(0,0,0);this.yawDelta=0;
    if(stopped&&this.still)return false;
    this.still=stopped;this.delta.copy(this.position).negate();
    const oldHeading=this.heading;
    this.position.lerpVectors(this.previous,root.position,stopped?1:alpha);
    this.rotation.slerpQuaternions(this.priorRotation,root.quaternion,stopped?1:alpha);
    this.delta.add(this.position);this.heading=this.readHeading();
    this.yawDelta=Math.atan2(Math.sin(this.heading-oldHeading),Math.cos(this.heading-oldHeading));
    return this.delta.lengthSq()>1e-14||Math.abs(this.yawDelta)>1e-8;
  }
  // The seat, rear camera and upper carriage are authored in the live rig.
  // Keep their local movements while removing chassis jitter at a standstill.
  toStableFrame(root) {
    root.updateWorldMatrix(true,false);
    this.frame.compose(this.position,this.rotation,this.one);
    return this.rebase.copy(root.matrixWorld).invert().premultiply(this.frame);
  }
}
