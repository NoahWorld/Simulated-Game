import * as THREE from 'three';
import {BedLoad,BED} from './bed-load.js';
import {Body,Box,Cylinder,Vec3,Quaternion} from './vendor/cannon-es.js';
import {VehicleRest} from './vehicle-rest.js';
import {Tailgate} from './tailgate.js';

const G=9.81,EMPTY_KG=10600,DENSITY=1650,CG=1.21,R=.555;
const {width:WIDTH,front:FRONT,rear:REAR,floor:FLOOR,wall:WALL,capacity:CAPACITY,nz:NZ}=BED;
const DZ=WIDTH/NZ,UP=new Vec3(0,1,0);
const clamp=THREE.MathUtils.clamp,rad=THREE.MathUtils.degToRad;
const V=(x=0,y=0,z=0)=>new Vec3(x,y,z);
const T=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
const exp=(a,b,k,dt)=>a+(b-a)*(1-Math.exp(-k*dt));
const boxDepth=(p,x,y,z,hx,hy,hz,pad=0)=>Math.min(hx+pad-Math.abs(p.x-x),hy+pad-Math.abs(p.y-y),hz+pad-Math.abs(p.z-z));

export class HaulTruck{
  constructor({scene,model,soil,earth,drive,onUnload}){
    this.root=model;this.earth=earth;this.soil=soil;this.drive=drive;this.onUnload=onUnload;
    if(!model.parent)scene.add(model);
    const node=n=>{const o=model.getObjectByName(n);if(!o)throw Error('车辆模型缺少 '+n);return o;};
    this.bed=node('BedPivot');this.tail=node('TailgatePivot');this.cabEye=node('CabEye');this.cabLook=node('CabLook');
    this.tailgate=new Tailgate(this.bed,this.tail,CG,FLOOR);
    this.steeringWheel=model.getObjectByName('SteeringWheel');this.brakePedal=model.getObjectByName('BrakePedal');this.gasPedal=model.getObjectByName('GasPedal');
    this.handwheelAxis=T().fromArray(this.steeringWheel?.userData.gltfRotationAxis||[.77,-.64,0]).normalize();this.handwheelRest=this.steeringWheel?.quaternion.clone();
    this.brakeRest=this.brakePedal?.rotation.z||0;this.gasRest=this.gasPedal?.rotation.z||0;
    this.liftA=node('LiftA');this.liftB=node('LiftB');this.barrel=node('LiftBarrel');this.rod=node('LiftRod');this.stage=node('LiftStage');
    this.wheels=[];
    for(const [axle,x] of [['F',2.36],['M',-1.31],['R',-2.56]])for(const [id,sign] of [['L',-1],['R',1]]){
      const wheel=node('Wheel'+axle+id),steer=axle==='F'?node('Steer'+axle+id):null,carrier=steer||wheel;
      this.wheels.push({wheel,carrier,steer,sign,front:axle==='F',anchor:V(x,R-CG,sign*.97),restY:carrier.position.y,spin:0,angle:0,compression:0});
    }
    this.body=new Body({mass:EMPTY_KG,linearDamping:.018,angularDamping:.24,collisionFilterGroup:2,collisionFilterMask:1|4});
    this.solids=[];
    const shape=(parent,x,y,z,hx,hy,hz)=>{
      const b=new Box(V(hx,hy,hz)),index=this.body.shapes.length;
      this.body.addShape(b,V(x,y-CG,z));this.solids.push({parent,x,y,z,hx,hy,hz,index});
    };
    shape('chassis',-.05,.86,0,3.40,.27,.82);
    shape('cab',2.50,2.04,0,1.15,.89,1.06);
    shape('bed',2.43,-.015,0,2.49,.077,1.16);
    shape('bed',4.87,.59,0,.073,.62,1.15);
    for(const sign of [-1,1])shape('bed',2.43,.61,sign*1.115,2.46,.57,.058);
    shape('tail',0,-.56,0,.065,.56,1.12);
    this.tireBasis=new Quaternion().setFromAxisAngle(V(1,0,0),Math.PI/2);this.wheelYaw=new Quaternion();
    for(const w of this.wheels){
      w.solid=this.body.shapes.length;
      this.body.addShape(new Cylinder(R*.975,R*.975,w.front?.31:.42,12),w.anchor,this.tireBasis);
    }
    for(const shape of this.body.shapes){shape.collisionFilterGroup=2;shape.collisionFilterMask=1|4;}
    this.world=drive.world;this.world.addBody(this.body);this.rest=new VehicleRest(this.body,.58);
    this.contactVectors=Array.from({length:3},()=>V());
    drive.afterVehicleContacts=dt=>this.resolveParkingContact(dt);
    this.cargo=new BedLoad(this.bed,earth);this.earth.haulTruck=this;this.capacity=CAPACITY;
    this.position=model.position;this.loadingPoint=T();this.bodyInverse=new THREE.Matrix4();this.bedInverse=new THREE.Matrix4();this.tailInverse=new THREE.Matrix4();
    this.local=T();this.prev=T();this.tmp=T();this.a=T();this.b=T();this.c=T();this.arrow=T(1,0,0);this.orient=new THREE.Quaternion();this.parentQ=new THREE.Quaternion();
    this.bedVelocityMatrix=new THREE.Matrix3();this.lastBedInverse=new THREE.Matrix4();
    this.cargoKinematics={angle:0,angular:0,relative:T(),omega:T(),lever:T()};
    this.collectDischarge=(volume,z,speed)=>{
      const row=clamp(Math.floor((z+WIDTH/2)/DZ),0,NZ-1);
      this.ejected[row]+=volume;this.pending+=volume;this.slideSpeed=speed;
    };
    this.vectors=Array.from({length:12},()=>V());this.ejected=new Float64Array(NZ);this.bedBasis=T();this.accel=T();this.lastVelocity=T();
    this.reset();
  }
  get parkingBrake(){return this.rest.requested;}
  get parkingLocked(){return this.rest.locked;}
  get stationary(){return this.rest.stationary;}
  setParkingBrake(enabled){return this.rest.set(enabled);}
  get load(){return this.cargo.volume+this.pending;}
  get massKg(){return this.load*DENSITY;}
  get grossMassKg(){return EMPTY_KG+this.massKg;}
  get gateGap(){return this.tailgate.gap;}
  get active(){return Math.abs(this.speed)>.055 || Math.abs(this.steering)>.01 || this.inputActive || this.movingBed || this.load>0&&this.bedAngle>30;}
  reset(){
    this.tailgate.reset();
    this.rest.reset();this.supportedWheels=0;this.grade=0;this.cargo.reset();this.cargoKinematics.angle=0;this.cargoKinematics.angular=0;this.ejected.fill(0);this.pending=0;this.accel.set(0,0,0);this.lastVelocity.set(0,0,0);this.bedAngle=0;this.gate=0;this.steering=0;this.speed=0;this.heading=0;this.rpm=700;this.engineLoad=.06;
    this.inputActive=false;this.movingBed=false;this.gas=0;this.brake=0;this.delivered=0;this.received=0;this.drawTime=0;
    const x=4.8-(this.bed.position.x+(FRONT+REAR)/2),z=-3.4,b=this.body;
    b.position.set(x,this.soil.sample(x,z)+CG,z);b.quaternion.set(0,0,0,1);
    b.force.setZero();b.torque.setZero();b.velocity.setZero();b.angularVelocity.setZero();b.aabbNeedsUpdate=true;
    this.wheels.forEach(w=>{w.spin=0;w.angle=0;w.compression=0;});
    this.syncShapes();this.updateMass(true);this.postStep(0);this.syncExcavator(0);b.wakeUp();
  }
  attachExcavator(rig){
    const chassis=this.drive.body,inertia=chassis.inertia.clone(),invInertia=chassis.invInertia.clone();
    if(this.rigBodies)for(const proxy of this.rigBodies)for(const piece of proxy.pieces)chassis.removeShape(piece.shape);
    this.rigBodies=[];this.shapeLinks=new Map();this.chassisQ=new THREE.Quaternion();
    const arm=node=>{
      const proxy={node,pieces:[],last:T(Infinity,0,0),lastQ:new THREE.Quaternion(),local:T(),q:new THREE.Quaternion(),
        delta:new THREE.Quaternion(),linear:V(),angular:V()};
      this.rigBodies.push(proxy);
      return {addShape:(shape,pos,quat)=>{
        shape.collisionFilterGroup=4;shape.collisionFilterMask=2;
        const index=chassis.shapes.length;chassis.addShape(shape,pos,quat);
        proxy.pieces.push({index,shape,pos,quat});this.shapeLinks.set(shape,proxy);
      }};
    };
    const box=(b,x,y,z,hx,hy,hz,angle=0)=>b.addShape(new Box(V(hx,hy,hz)),V(x,y,z),new Quaternion(0,0,Math.sin(angle/2),Math.cos(angle/2)));
    const panel=(b,x0,y0,x1,y1,width,thickness,z=0)=>{
      const dx=x1-x0,dy=y1-y0;
      box(b,(x0+x1)/2,(y0+y1)/2,z,Math.hypot(dx,dy)/2,thickness/2,width/2,Math.atan2(dy,dx));
    };
    const swing=arm(rig.Swing);
    box(swing,-.22,.08,0,1.80,.11,1.28);box(swing,-1.41,.76,0,.73,.50,1.18);
    box(swing,-.13,.92,.69,1.39,.59,.58);box(swing,.20,1.04,-.84,1.04,.94,.48);
    const boom=arm(rig.Boom);
    panel(boom,-.12,.02,1.75,.53,.56,.49);panel(boom,1.72,.52,2.29,.59,.53,.48);
    panel(boom,2.29,.59,3.68,.20,.49,.43);panel(boom,3.65,.20,4.78,.01,.41,.32);
    const stick=arm(rig.Stick);
    panel(stick,-.46,.28,.28,.01,.47,.38);panel(stick,.20,.01,1.54,.012,.40,.35);
    panel(stick,1.52,.012,2.65,-.014,.30,.29);
    const bucket=arm(rig.Bucket);
    // The bucket remains a hollow scoop: lower lip, rolled back and two cheeks.
    panel(bucket,-.73,-.78,.17,-.78,1.00,.096);panel(bucket,.17,-.77,.45,-.55,1.01,.10);
    panel(bucket,.44,-.55,.48,-.24,1.01,.10);
    for(const z of [-.50,.50]){
      panel(bucket,-.57,-.72,.28,-.61,.055,.20,z);panel(bucket,-.22,-.52,.38,-.34,.055,.26,z);
    }
    // The actual chassis owns these shapes. Cannon resolves normal and friction
    // impulses against its finite mass and inertia at the contact's real lever arm.
    chassis.inertia.copy(inertia);chassis.invInertia.copy(invInertia);chassis.updateInertiaWorld(true);
    this.syncExcavator(0);
  }
  syncExcavator(dt){
    if(!this.rigBodies)return;
    const chassis=this.drive.body;
    this.chassisQ.copy(chassis.quaternion).invert();let changed=false,jointsMoving=false;
    for(const proxy of this.rigBodies){
      const {node,last,lastQ,local,q,delta}=proxy;
      node.getWorldPosition(local).sub(chassis.position).applyQuaternion(this.chassisQ);
      node.getWorldQuaternion(q).premultiply(this.chassisQ);
      const d2=last.distanceToSquared(local),dot=Math.abs(lastQ.dot(q));
      proxy.linear.setZero();proxy.angular.setZero();
      if(dt>0&&d2<1e-14&&dot>1-1e-13)continue;
      changed=true;
      if(dt>0&&d2<1.5&&dot>.90){
        proxy.linear.set((local.x-last.x)/dt,(local.y-last.y)/dt,(local.z-last.z)/dt);
        delta.copy(lastQ).invert().premultiply(q);if(delta.w<0)delta.set(-delta.x,-delta.y,-delta.z,-delta.w);
        const sine=Math.hypot(delta.x,delta.y,delta.z),k=sine>1e-8?2*Math.atan2(sine,delta.w)/(sine*dt):0;
        proxy.angular.set(delta.x*k,delta.y*k,delta.z*k);
        jointsMoving||=proxy.linear.lengthSquared()+proxy.angular.lengthSquared()>.00001;
      }
      const orientation=new Quaternion(q.x,q.y,q.z,q.w);
      for(const piece of proxy.pieces){
        const off=chassis.shapeOffsets[piece.index];orientation.vmult(piece.pos,off);
        off.x+=local.x;off.y+=local.y;off.z+=local.z;
        orientation.mult(piece.quat,chassis.shapeOrientations[piece.index]);
      }
      last.copy(local);lastQ.copy(q);
    }
    if(changed){chassis.updateBoundingRadius();chassis.aabbNeedsUpdate=true;}
    this.drive.jointsMoving=jointsMoving;
    if(jointsMoving){
      const reach=chassis.boundingRadius+this.body.boundingRadius;
      if(!this.parkingLocked&&chassis.position.distanceSquared(this.body.position)<reach*reach)this.body.wakeUp();
      this.applyJointContact(dt);
    }
  }
  applyJointContact(dt){
    // Include internal joint velocity in existing contact manifolds. The rigid-body
    // constraint already handles the base motion and the remaining nonpenetration.
    const chassis=this.drive.body,truck=this.body,seen=new Set(),[r,otherR,n,offset,spin,speed,impulse,neg]=this.vectors;
    for(const contact of this.world.contacts){
      if(contact.bi!==truck&&contact.bj!==truck)continue;
      const link=this.shapeLinks.get(contact.si)||this.shapeLinks.get(contact.sj);
      if(!link||seen.has(link))continue;
      const crawlerFirst=contact.bi===chassis;
      r.copy(crawlerFirst?contact.ri:contact.rj);
      otherR.copy(crawlerFirst?contact.rj:contact.ri);
      n.copy(contact.ni);if(!crawlerFirst)n.negate(n);
      chassis.quaternion.vmult(link.angular,spin);chassis.quaternion.vmult(link.local,offset);
      r.vsub(offset,offset);spin.cross(offset,speed);chassis.quaternion.vmult(link.linear,offset);speed.vadd(offset,speed);
      const toward=speed.dot(n);if(toward<=.005)continue;
      const inverse=(chassis.type===Body.DYNAMIC?chassis.invMass:0)+(truck.type===Body.DYNAMIC?truck.invMass:0);
      if(inverse<=0)continue;
      seen.add(link);
      const magnitude=Math.min(52000*dt,.42*toward/inverse);
      n.scale(magnitude,impulse);impulse.negate(neg);truck.applyImpulse(impulse,otherR);chassis.applyImpulse(neg,r);
    }
  }
  resolveParkingContact(dt){
    const a=this.drive,b=this;
    if(!a.parkingBrake&&!b.parkingBrake)return;
    const [reaction,armA,armB]=this.contactVectors;
    reaction.setZero();armA.setZero();armB.setZero();let weight=0;
    for(const c of this.world.contacts){
      const first=c.bi===a.body&&c.bj===b.body;
      if(!first&&!(c.bi===b.body&&c.bj===a.body))continue;
      const j=Math.max(0,c.multiplier)*dt,side=first?-1:1;
      reaction.x+=c.ni.x*j*side;reaction.z+=c.ni.z*j*side;
      const w=j*Math.hypot(c.ni.x,c.ni.z);
      if(!w)continue;
      armA.addScaledVector(w,first?c.ri:c.rj,armA);armB.addScaledVector(w,first?c.rj:c.ri,armB);weight+=w;
    }
    if(weight){armA.scale(1/weight,armA);armB.scale(1/weight,armB);}
    a.rest.collision(dt,reaction,armA,b.body,armB);
    reaction.negate(reaction);b.rest.collision(dt,reaction,armB,a.body,armA);
  }
  updateMass(force=false){
    const kg=this.grossMassKg,body=this.body;
    if(!force&&Math.abs(kg-body.mass)<8)return;
    body.mass=kg;body.updateMassProperties();
    // A loaded box raises roll inertia and transfers weight onto the tandem axles.
    const m=this.massKg,dx=this.cargo.cx+this.bed.position.x,iy=EMPTY_KG*4.0+m*(2.2+dx*dx);
    body.inertia.set(EMPTY_KG*1.22+m*1.40,iy,EMPTY_KG*4.35+m*(2.6+dx*dx));
    body.invInertia.set(1/body.inertia.x,1/body.inertia.y,1/body.inertia.z);body.updateInertiaWorld(true);
  }
  syncShapes(){
    const b=this.body,angle=rad(this.bedAngle),cs=Math.cos(angle),sn=Math.sin(angle),base=this.bed.position;
    for(const o of this.solids){
      let {x,y,z}=o,t=0;
      if(o.parent==='tail'){
        const tc=Math.cos(-this.gate),ts=Math.sin(-this.gate),tx=x*tc-y*ts;
        y=x*ts+y*tc+this.tail.position.y;x=tx+this.tail.position.x;z+=this.tail.position.z;t-=this.gate;
      }
      if(o.parent==='bed'||o.parent==='tail'){
        const bx=x*cs-y*sn;y=x*sn+y*cs+base.y;x=bx+base.x;z+=base.z;t+=angle;
      }
      b.shapeOffsets[o.index].set(x,y-CG,z);b.shapeOrientations[o.index].set(0,0,Math.sin(t/2),Math.cos(t/2));
    }
    b.updateBoundingRadius();b.aabbNeedsUpdate=true;
  }
  preStep(dt,{throttle=0,steer=0,brake=0,tip=0}={}){
    if(!(dt>0))return;
    this.syncExcavator(dt);
    const b=this.body,[point,offset,v,n,force,forward,lateral,vel,gravity]=this.vectors;
    throttle=this.parkingBrake?0:clamp(throttle,-1,1);brake=this.parkingBrake?1:clamp(brake,0,1);
    this.inputActive=Math.abs(throttle)+Math.abs(steer)+Math.abs(tip)>.015;
    this.steering=exp(this.steering,clamp(steer,-1,1)*rad(34),4.5,dt);
    const old=this.bedAngle;this.bedAngle=clamp(old+clamp(tip,-1,1)*dt*(tip>0?10.4*(1-.23*this.load/CAPACITY):13),0,48);
    const lastGate=this.gate;
    this.tailgate.step(dt,b,rad(this.bedAngle),rad(this.bedAngle-old)/dt);
    this.gate=this.tailgate.angle;
    this.movingBed=Math.abs(old-this.bedAngle)>.0001||Math.abs(lastGate-this.gate)>.0001;
    if(this.movingBed||Math.abs(lastGate-this.gate)>1e-8)this.syncShapes();
    const loadChange=Math.abs(this.grossMassKg-b.mass)>8;this.updateMass();
    const contact=this.world.contacts.some(c=>(c.bi===b&&c.bj===this.drive.body)||(c.bi===this.drive.body&&c.bj===b));
    this.drive.pushed=contact&&Math.abs(throttle)>.025;
    this.engineLoad=exp(this.engineLoad,clamp(.08+Math.abs(throttle)*(.34+.48*Math.abs(throttle-this.speed/10.8)+.24*this.load/CAPACITY)+Math.abs(tip)*.40,.06,1),3.6,dt);
    this.rpm=exp(this.rpm,700+1700*this.engineLoad+14*Math.abs(throttle*this.speed),3,dt);
    this.brake=exp(this.brake,Math.max(brake,throttle*this.speed<-.32?.72:0),12,dt);
    this.gas=exp(this.gas,brake>.02||throttle*this.speed<-.32?0:Math.abs(throttle),12,dt);
    this.ground=this.soil.sample(b.position.x,b.position.z);
    this.quiet=!this.inputActive&&!this.movingBed&&!loadChange&&!(contact&&this.drive.driving);
    if(this.rest.begin(!this.quiet,this.ground))return;
    this.supportedWheels=0;this.grade=0;
    const gross=this.grossMassKg,steerRadius=4.30/Math.max(.001,Math.tan(Math.abs(this.steering))),sgn=Math.sign(this.steering);
    const top=this.bedAngle>8?2.4:throttle<0?3.8:10.8;
    const target=throttle*top;
    const braking=brake>.02||throttle*this.speed<-.32;
    const brakeLevel=Math.max(brake,throttle*this.speed<-.32?.68:0);
    const tractive=clamp((target-this.speed)*4400,-Math.min(30400,150000/(2+Math.abs(this.speed))),Math.min(30400,150000/(2+Math.abs(this.speed))));
    const k=EMPTY_KG*G/(6*.125),damping=2*.64*Math.sqrt(k*gross/6);
    for(const w of this.wheels){
      w.angle=w.front?sgn*Math.atan(4.30/Math.max(.9,steerRadius+sgn*w.sign*.97)):0;
      b.vectorToWorldFrame(w.anchor,offset);b.position.vadd(offset,point);
      const ground=this.soil.sample(point.x,point.z),compression=.125+ground-point.y+R;
      w.compression=clamp(compression,-.10,.41);
      this.body.shapeOffsets[w.solid].y=w.anchor.y+clamp(w.compression-.125,-.10,.22);
      if(w.front)this.wheelYaw.setFromAxisAngle(UP,w.angle).mult(this.tireBasis,this.body.shapeOrientations[w.solid]);
      if(compression<=0)continue;
      this.supportedWheels++;
      const normal=this.soil.normalAt(point.x,point.z,this.tmp);n.set(normal.x,normal.y,normal.z);this.grade+=Math.hypot(n.x,n.z)/Math.max(.1,n.y);
      b.getVelocityAtWorldPoint(point,vel);
      const fn=clamp(k*compression*n.y-damping*vel.dot(n)+Math.max(0,compression-.29)*k*4,0,gross*G*.78);
      forward.set(Math.cos(w.angle),0,-Math.sin(w.angle));b.vectorToWorldFrame(forward,v);
      v.addScaledVector(-v.dot(n),n,forward);forward.normalize();forward.cross(n,lateral);lateral.normalize();
      const vf=vel.dot(forward),vl=vel.dot(lateral);
      const brakeForce=brakeLevel*Math.min(fn,w.front?17500:13700);
      let longitudinal=braking?-clamp(vf*gross*1.8,-brakeForce,brakeForce):w.front||!throttle?0:tractive/4;
      // Rolling resistance and engine drag slow an unpowered vehicle without
      // storing a position to spring back to after an impact.
      longitudinal-=clamp(vf*gross*.08,-.026*fn,.026*fn);
      const side=-vl*gross*.84;
      const limit=Math.max(1,Math.hypot(longitudinal/(fn*.78+1),side/(fn*.76+1)));
      force.set(n.x*fn+(forward.x*longitudinal+lateral.x*side)/limit,n.y*fn+(forward.y*longitudinal+lateral.y*side)/limit,
        n.z*fn+(forward.z*longitudinal+lateral.z*side)/limit);b.applyForce(force,offset);
      w.spin-=vf*dt/R;
    }
    if(this.load>.001){
      const x=this.bed.position.x+Math.cos(rad(this.bedAngle))*this.cargo.cx;
      b.vectorToWorldFrame(offset.set(x,0,this.cargo.cz),point);gravity.set(0,-this.massKg*G,0);
      point.cross(gravity,force);b.torque.vadd(force,b.torque);
    }
  }
  postStep(dt){
    const b=this.body,root=this.root;
    if(dt>0)this.rest.finish(dt,{supported:this.supportedWheels>=3,quiet:this.quiet,gentle:this.grade/Math.max(1,this.supportedWheels)<.045,ground:this.ground});
    root.quaternion.copy(b.quaternion);root.position.set(0,-CG,0).applyQuaternion(root.quaternion).add(b.position);
    this.tmp.set(1,0,0).applyQuaternion(root.quaternion);this.heading=Math.atan2(-this.tmp.z,this.tmp.x);
    this.speed=this.tmp.dot(b.velocity);
    for(const w of this.wheels){
      if(w.steer)w.steer.rotation.y=w.angle;
      w.wheel.rotation.z=w.spin;
      w.carrier.position.y=w.restY+clamp(w.compression-.125,-.10,.22);
    }
    if(this.steeringWheel)this.steeringWheel.quaternion.copy(this.handwheelRest).multiply(this.orient.setFromAxisAngle(this.handwheelAxis,-10.5*this.steering));
    if(this.brakePedal)this.brakePedal.rotation.z=this.brakeRest+rad(15)*this.brake;
    if(this.gasPedal)this.gasPedal.rotation.z=this.gasRest+rad(15)*this.gas;
    this.bed.rotation.z=rad(this.bedAngle);this.tail.rotation.z=-this.gate;
    root.updateMatrix();root.updateWorldMatrix(true,false);this.bed.updateWorldMatrix(true,false);this.tail.updateWorldMatrix(true,false);
    this.lastBedInverse.copy(this.bedInverse);
    this.bodyInverse.copy(root.matrixWorld).invert();this.bedInverse.copy(this.bed.matrixWorld).invert();this.tailInverse.copy(this.tail.matrixWorld).invert();
    this.bedVelocityMatrix.setFromMatrix4(this.bedInverse);
    if(!dt)this.lastBedInverse.copy(this.bedInverse);
    this.cargoKinematics.angular=dt>0?rad(this.bedAngle-this.cargoKinematics.angle)/dt:0;
    this.cargoKinematics.angle=this.bedAngle;
    this.loadingPoint.set((FRONT+REAR)/2,FLOOR,0).applyMatrix4(this.bed.matrixWorld);
    this.liftA.getWorldPosition(this.a);this.liftB.getWorldPosition(this.b);
    this.aim(this.barrel,this.a,this.b);this.aim(this.rod,this.b,this.a);
    this.stage.position.x=.66+.55*(this.a.distanceTo(this.b)-Math.hypot(1.82,.47));
    if(dt>0){
      this.tmp.copy(b.velocity).sub(this.lastVelocity).multiplyScalar(1/dt).clampLength(0,G*.85);
      this.accel.lerp(this.tmp,1-Math.exp(-dt*5.4));this.lastVelocity.copy(b.velocity);
    }
    if(dt>0&&this.load>1e-10){
      this.bed.getWorldQuaternion(this.orient).invert();
      const grav=this.bedBasis.copy(this.accel).multiplyScalar(-1/G);
      grav.y-=1;grav.applyQuaternion(this.orient);
      const bedFrame=this.bed.matrixWorld.elements,bedGrade=bedFrame[1]/Math.max(.28,bedFrame[5]);
      this.cargo.flow(dt,-grav.x/Math.max(.28,-grav.y),-grav.z/Math.max(.28,-grav.y),this.gateGap,this.collectDischarge,bedGrade);
    }
    // Four-litre parcels give the stream a finite grain size and cap the number of draw instances.
    for(let z=0;z<NZ;z++){
      const stored=this.ejected[z];if(stored<.0035&&this.cargo.volume>.00001 || !stored)continue;
      const groups=Math.max(1,Math.ceil(stored/.007));
      for(let i=0;i<groups;i++){
        const pos=this.a.set(REAR-.11,FLOOR+.065,-WIDTH/2+(z+.2+.6*this.earth.rand())*DZ).applyMatrix4(this.bed.matrixWorld);
        const vel=this.b.set(-Math.max(.80,this.slideSpeed||0),-.16,(this.earth.rand()-.5)*.34).transformDirection(this.bed.matrixWorld)
          .multiplyScalar(Math.max(1.05,this.slideSpeed||0)).add(b.velocity);
        this.earth.emitHaulParcel(stored/groups,pos,vel);
      }
      this.ejected[z]=0;this.pending=Math.max(0,this.pending-stored);
    }
    this.drawTime+=dt;if(this.drawTime>.065||!dt||this.load<.00001){this.cargo.redraw();this.drawTime=0;}
  }
  aim(part,origin,target){
    const dir=this.c.subVectors(target,origin).normalize();
    part.parent.getWorldQuaternion(this.parentQ).invert();dir.applyQuaternion(this.parentQ);
    part.quaternion.setFromUnitVectors(this.arrow,dir);
  }
  obstacleDepth(points){
    let maximum=0;const px=this.position.x,pz=this.position.z;
    for(const p of points){
      if(Math.abs(p.x-px)>6.7||Math.abs(p.z-pz)>6.7)continue;
      const c=this.a.copy(p).applyMatrix4(this.bodyInverse),b=this.b.copy(p).applyMatrix4(this.bedInverse),t=this.c.copy(p).applyMatrix4(this.tailInverse);
      for(const w of this.wheels){
        const ax=c.x-w.anchor.x,az=c.z-w.anchor.z,angle=w.angle;
        const wheelX=ax*Math.cos(angle)-az*Math.sin(angle),wheelZ=ax*Math.sin(angle)+az*Math.cos(angle);
        const centreY=R+clamp(w.compression-.125,-.10,.22);
        maximum=Math.max(maximum,Math.min(R+.025-Math.hypot(wheelX,c.y-centreY),(w.front?.18:.23)-Math.abs(wheelZ)));
      }
      for(const o of this.solids){const probe=o.parent==='bed'?b:o.parent==='tail'?t:c;
        maximum=Math.max(maximum,boxDepth(probe,o.x,o.y,o.z,o.hx,o.hy,o.hz,.035));}
    }
    return maximum;
  }
  bounceOffPanel(g){
    const p=g.p,r=g.radius*.61;
    const root=this.a.copy(p).applyMatrix4(this.bodyInverse),bed=this.b.copy(p).applyMatrix4(this.bedInverse),tail=this.c.copy(p).applyMatrix4(this.tailInverse);
    for(const o of this.solids){
      const local=o.parent==='bed'?bed:o.parent==='tail'?tail:root;
      const x=local.x-o.x,y=local.y-o.y,z=local.z-o.z;
      const dx=o.hx+r-Math.abs(x),dy=o.hy+r-Math.abs(y),dz=o.hz+r-Math.abs(z),depth=Math.min(dx,dy,dz);
      if(depth<=0)continue;
      this.tmp.set(dx===depth?Math.sign(x)||1:0,dy===depth?Math.sign(y)||1:0,dz===depth?Math.sign(z)||1:0);
      const node=o.parent==='bed'?this.bed:o.parent==='tail'?this.tail:this.root;
      this.tmp.transformDirection(node.matrixWorld);g.p.addScaledVector(this.tmp,depth+.002);
      g.v.sub(this.body.velocity);const incoming=g.v.dot(this.tmp);
      if(incoming<0)g.v.addScaledVector(this.tmp,-1.19*incoming).multiplyScalar(.82);
      if(o.parent==='cab'&&dy===depth&&y>0)g.v.z+=Math.sign(z||1)*.22;
      g.v.add(this.body.velocity);return;
    }
  }
  // Swept contact with the bed. Parcels falling outside its actual plan remain world particles.
  interceptParcel(previous,g){
    const near=this.position;
    if(Math.abs(g.p.x-near.x)>5.8||Math.abs(g.p.z-near.z)>5.8||g.fromTruck)return 0;
    const p=this.local.copy(g.p).applyMatrix4(this.bedInverse),a=this.prev.copy(previous).applyMatrix4(this.lastBedInverse);
    const skin=g.radius*.64,below=p.y-this.cargo.height(p.x,p.z)-skin,above=a.y-this.cargo.height(a.x,a.z)-skin;
    if(a.y>=FLOOR-.06&&below<=0&&below<=above+.0001){
      const t=clamp(above/Math.max(1e-7,above-below),0,1),x=a.x+(p.x-a.x)*t,z=a.z+(p.z-a.z)*t;
      if(x>=REAR&&x<=FRONT&&Math.abs(z)<=WIDTH/2&&(a.y>WALL+.08||a.x>=REAR-.04&&a.x<=FRONT+.04&&Math.abs(a.z)<WIDTH/2+.04)){
        const k=this.cargoKinematics,lever=k.lever.copy(g.p).sub(this.body.position);
        const pointVelocity=k.omega.copy(this.body.angularVelocity).cross(lever).add(this.body.velocity);
        const v=k.relative.copy(g.v).sub(pointVelocity).applyMatrix3(this.bedVelocityMatrix);
        v.x+=k.angular*p.y;v.y-=k.angular*p.x;
        const accepted=this.cargo.receive(x,z,g.volume,v.x,v.y,v.z);
        if(accepted>0){this.received+=accepted;return accepted;}
        const side=Math.sign(p.z)||1;
        g.p.set(p.x,Math.max(WALL+.08,p.y),side*(WIDTH/2+.13)).applyMatrix4(this.bed.matrixWorld);
        g.v.set(0,.15,side*.7).transformDirection(this.bed.matrixWorld).multiplyScalar(.72).add(this.body.velocity);
        return 0;
      }
    }
    this.bounceOffPanel(g);return 0;
  }
}
