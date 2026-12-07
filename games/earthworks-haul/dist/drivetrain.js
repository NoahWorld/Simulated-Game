import {World,Body,Box,Vec3,SAPBroadphase} from './vendor/cannon-es.js';
import {VehicleRest} from './vehicle-rest.js';

const M=21400, G=9.81, CG=1.18, GAUGE=2.22, CONTACTS=24;
const clip=(v,l,h)=>Math.max(l,Math.min(h,v));
const follow=(v,target,rate,dt)=>v+(target-v)*(1-Math.exp(-rate*dt));
const V=(x=0,y=0,z=0)=>new Vec3(x,y,z);
const UP=V(0,1,0), X=V(1,0,0);
const contactHeight=.044;
const spring=M*G/(CONTACTS*contactHeight);
const damping=2*.64*Math.sqrt(spring*M/CONTACTS);

export class CrawlerDrive {
  constructor(player,soil,colliders) {
    this.player=player;this.soil=soil;
    this.world=new World({gravity:V(0,-G,0),allowSleep:false});
    this.world.broadphase=new SAPBroadphase(this.world);
    this.world.solver.iterations=14;
    this.world.defaultContactMaterial.friction=.58;
    this.world.defaultContactMaterial.restitution=.025;
    this.body=new Body({mass:M,linearDamping:.018,angularDamping:.22});
    this.body.addShape(new Box(V(1.89,.39,1.37)),V(0,.55-CG,0));
    this.world.addBody(this.body);
    // Use the inertia of the rotating upper structure and counterweight as well as the tracks.
    this.body.inertia.set(24500,48000,45500);
    this.body.invInertia.set(1/24500,1/48000,1/45500);
    this.body.updateInertiaWorld(true);
    this.pads=[];
    for(const side of [-1,1])for(const x of [-1.54,-.95,-.32,.32,.95,1.54])for(const edge of [-.21,.21]){
      this.pads.push({side,local:V(x,-CG-contactHeight,side*GAUGE/2+edge)});
    }
    // Sample the actual grouser envelope, including the curved approach around each idler.
    // These unilateral contacts supplement the compliant soil under the flat track runs.
    this.hull=[];
    for(const side of [-1,1])for(const edge of [-.313,-.115,.115,.313]){
      for(let i=0;i<=34;i++){
        const x=-1.99+i*3.98/34;
        const end=Math.max(0,Math.abs(x)-1.52),bottom=.495-Math.sqrt(.523*.523-end*end);
        this.hull.push(V(x,bottom-CG,side*GAUGE*.5+edge));
      }
    }
    for(const x of [-1.65,-.85,0,.85,1.65])for(const z of [-.74,0,.74])this.hull.push(V(x,.406-CG,z));
    for(const o of colliders){
      const b=new Body({mass:0,shape:new Box(V(o.size[0]/2,o.size[2]/2,o.size[1]/2))});
      b.position.set(o.center[0],o.center[2],-o.center[1]);b.quaternion.setFromAxisAngle(UP,o.yaw||0);
      b.updateAABB();this.world.addBody(b);
    }
    this.rest=new VehicleRest(this.body,.67);this.reset();
  }

  get parkingBrake(){return this.rest.requested;}
  get parkingLocked(){return this.rest.locked;}
  get stationary(){return this.rest.stationary;}
  setParkingBrake(enabled){return this.rest.set(enabled);}

  reset(){
    this.rest.reset();this.pushed=false;this.driving=false;this.lastMomentX=NaN;this.lastMomentZ=NaN;this.lastLoadKg=0;
    const b=this.body;b.position.set(0,CG,0);b.quaternion.set(0,0,0,1);
    b.velocity.setZero();b.angularVelocity.setZero();b.force.setZero();b.torque.setZero();b.aabbNeedsUpdate=true;
    this.left=this.right=this.leftPhase=this.rightPhase=this.load=this.heading=this.slip=0;this.penetration=0;
    this.travelSpeed=this.markDistance=0;this.sync();
  }

  sync(){
    const b=this.body, offset=b.vectorToWorldFrame(V(0,-CG,0));
    this.player.position.set(b.position.x+offset.x,b.position.y+offset.y,b.position.z+offset.z);
    this.player.quaternion.copy(b.quaternion);
    const f=b.vectorToWorldFrame(X);this.heading=Math.atan2(-f.z,f.x);
    this.travelSpeed=b.velocity.dot(f);
  }

  advanceWorld(dt){
    this.world.step(dt);
    this.afterVehicleContacts?.(dt);
  }

  limitFence(){
    const b=this.body,f=b.vectorToWorldFrame(X),z=b.vectorToWorldFrame(V(0,0,1));
    const hx=Math.abs(f.x)*1.99+Math.abs(z.x)*1.426+.06;
    const hz=Math.abs(f.z)*1.99+Math.abs(z.z)*1.426+.06;
    const x=clip(b.position.x,-36+hx,138-hx),zz=clip(b.position.z,-32+hz,34-hz);
    const hitX=x!==b.position.x,hitZ=zz!==b.position.z;
    if(hitX){if((b.position.x-x)*b.velocity.x>0)b.velocity.x=0;b.position.x=x;}
    if(hitZ){if((b.position.z-zz)*b.velocity.z>0)b.velocity.z=0;b.position.z=zz;}
    if(hitX||hitZ)b.aabbNeedsUpdate=true;
    return hitX||hitZ;
  }

  limitPenetration(dt,power){
    const b=this.body,soil=this.soil, p=V(),r=V(),n=V(),rn=V(),inv=V(),dv=V(),impulse=V();
    const forward=b.vectorToWorldFrame(X),f=V(),l=V(),rf=V(),rl=V();
    let maximum=0;
    for(const local of this.hull){
      b.vectorToWorldFrame(local,r);b.position.vadd(r,p);
      const depth=soil.sample(p.x,p.z)-p.y;
      if(depth<=.010)continue;
      maximum=Math.max(maximum,depth);
      const e=.12;
      n.set((soil.sample(p.x-e,p.z)-soil.sample(p.x+e,p.z))/(2*e),1,(soil.sample(p.x,p.z-e)-soil.sample(p.x,p.z+e))/(2*e));n.normalize();
      b.getVelocityAtWorldPoint(p,dv);r.cross(n,rn);b.invInertiaWorld.vmult(rn,inv);
      const target=Math.min(.75,.24*(depth-.010)*n.y/dt);
      const j=clip((target-dv.dot(n))/(b.invMass+rn.dot(inv)),0,M*.16);
      if(j<=0)continue;
      n.scale(j,impulse);b.applyImpulse(impulse,r);
      // Hard support at a toe, heel or shoulder must transmit the same belt traction as a loaded flat shoe.
      forward.addScaledVector(-forward.dot(n),n,f);f.normalize();f.cross(n,l);l.normalize();
      r.cross(f,rf);b.invInertiaWorld.vmult(rf,inv);const inverseF=b.invMass+rf.dot(inv);
      r.cross(l,rl);b.invInertiaWorld.vmult(rl,inv);const inverseL=b.invMass+rl.dot(inv);
      b.getVelocityAtWorldPoint(p,dv);
      const belt=Math.abs(local.z)<.79?0:local.z<0?this.left:this.right;
      const along=(belt-dv.dot(f))/inverseF,across=-dv.dot(l)/inverseL;
      const powered=this.driving||this.parkingBrake;
      const ellipse=Math.max(1,Math.hypot(along/(powered?.86*power:.065),across/(powered?.60:.29))/j);
      impulse.set((along*f.x+across*l.x)/ellipse,(along*f.y+across*l.y)/ellipse,(along*f.z+across*l.z)/ellipse);
      b.applyImpulse(impulse,r);
    }
    // Position stabilisation for very sharp crests or a freshly deposited pile under a stationary shoe.
    if(maximum>.017){b.position.y+=maximum-.017;b.aabbNeedsUpdate=true;}
    this.penetration=Math.min(maximum,.017);
  }

  // The long shoe beams bridge local ruts and isolated high stones. Fit their broad
  // supporting plane in the horizontal track frame; a single tooth contact alone
  // otherwise becomes a numerical hinge when cresting a pile.
  supportNormal(sole, forward) {
    const len=Math.max(1e-6,Math.hypot(forward.x,forward.z));
    const fx=forward.x/len,fz=forward.z/len,rx=-fz,rz=fx;
    let xx=0,zz=0,xh=0,zh=0;
    for(const x of [-1.55,-.93,-.31,.31,.93,1.55])for(const z of [-1.30,-.92,.92,1.30]){
      const h=this.soil.sample(sole.x+fx*x+rx*z,sole.z+fz*x+rz*z);
      xx+=x*x;zz+=z*z;xh+=x*h;zh+=z*h;
    }
    const gx=xh/xx,gz=zh/zz;
    const n=V(-gx*fx-gz*rx,1,-gx*fz-gz*rz);n.normalize();return n;
  }

  stabilizeSupport(dt, supported, braking) {
    const b=this.body;
    if(!supported)return 0;
    const up=b.vectorToWorldFrame(UP),soleOffset=up.scale(-CG),sole=b.position.vadd(soleOffset);
    const ground=this.supportNormal(sole,b.vectorToWorldFrame(X));
    const swing=up.cross(ground),angle=Math.atan2(swing.length(),clip(up.dot(ground),-1,1));
    // Spring and dashpot on tilt only. A small free range preserves suspension
    // compression, boom/load transfer, and a natural response on uneven ground.
    if(angle>.0001){
      const free=.036, gain=Math.max(0,angle-free)/Math.max(.0001,swing.length());
      const speed=braking?8.0:6.5, damping=braking?9.0:7.5;
      b.angularVelocity.x=follow(b.angularVelocity.x,swing.x*gain*speed,damping,dt);
      b.angularVelocity.z=follow(b.angularVelocity.z,swing.z*gain*speed,damping,dt);
    }
    return Math.hypot(ground.x,ground.z)/Math.max(.001,ground.y);
  }

  step(dt,left,right,power,{geometry,slewReaction,bucketPosition,loadKg,cutResistance,pressing}){
    const b=this.body, terrain=this.soil;
    const forward=b.vectorToWorldFrame(X);
    if(this.parkingBrake){left=0;right=0;}
    const command=Math.max(Math.abs(left),Math.abs(right));
    const armMotion=(this.jointsMoving??(Math.abs(geometry.momentX-this.lastMomentX)+Math.abs(geometry.momentZ-this.lastMomentZ)>6))||
      Math.abs(loadKg-this.lastLoadKg)>1||Math.abs(slewReaction)>45||pressing;
    this.lastMomentX=geometry.momentX;this.lastMomentZ=geometry.momentZ;this.lastLoadKg=loadKg;
    this.driving=command>.01||armMotion;
    const ground=terrain.sample(b.position.x,b.position.z);
    const inactive=this.rest.begin(this.driving||this.pushed,ground);
    if(inactive){
      this.left=this.right=0;this.advanceWorld(dt);this.sync();
      this.load=follow(this.load,0,5,dt);return;
    }
    const vMax=1.46;
    this.left=follow(this.left,left*vMax,Math.abs(left)>.01?3.5:6,dt);
    this.right=follow(this.right,right*vMax,Math.abs(right)>.01?3.5:6,dt);
    const relative=V(),p=V(),velocity=V(),n=V(),force=V(),f=V(),l=V();
    let tractionWork=0,slip=0,supported=false;
    for(const pad of this.pads){
      b.vectorToWorldFrame(pad.local,relative);b.position.vadd(relative,p);
      const surface=terrain.sample(p.x,p.z);
      const depth=surface-p.y; if(depth>-.018)supported=true;if(depth<=0)continue;
      const e=.14;
      n.set((terrain.sample(p.x-e,p.z)-terrain.sample(p.x+e,p.z))/(2*e),1,
        (terrain.sample(p.x,p.z-e)-terrain.sample(p.x,p.z+e))/(2*e));n.normalize();
      b.getVelocityAtWorldPoint(p,velocity);
      const fn=clip(spring*depth*n.y-damping*velocity.dot(n),0,5*M*G/CONTACTS);
      forward.addScaledVector(-n.dot(forward),n,f);f.normalize();
      f.cross(n,l);l.normalize();
      const belt=pad.side<0?this.left:this.right;
      const vf=velocity.dot(f), vl=velocity.dot(l);
      const moving=command>.01||Math.abs(belt)>.10;
      const requested=moving?((belt-vf)*5.6+G*f.y)*M/CONTACTS:-vf*M*.86/CONTACTS;
      // Neutral hydraulic drag opposes slip at the present location. When a
      // collision overcomes that drag the tracks can skid to a new resting place.
      const motor=clip(requested,-fn*(moving?.86*power:.23),fn*(moving?.86*power:.23));
      const lateral=clip((-vl*5.1+G*l.y)*M/CONTACTS,-fn*.56,fn*.56);
      const combined=Math.max(1,Math.hypot(motor/.86,lateral/.60)/Math.max(1,fn));
      force.set(n.x*fn+f.x*motor/combined+l.x*lateral/combined,
        n.y*fn+f.y*motor/combined+l.y*lateral/combined,n.z*fn+f.z*motor/combined+l.z*lateral/combined);
      b.applyForce(force,relative);
      tractionWork+=Math.abs(motor* Math.max(.26,Math.abs(belt)))+Math.abs(lateral*vl);
      slip+=Math.abs(belt-vf);
    }
    // The lifted payload acts at its actual reach. A cutting edge pressed into earth bears some of the load.
    const arm=V(bucketPosition.x-b.position.x,bucketPosition.y-b.position.y,bucketPosition.z-b.position.z);
    b.applyForce(V(0,-loadKg*G,0),arm);
    b.torque.x+=G*geometry.momentZ;b.torque.z-=G*geometry.momentX;
    b.torque.y-=slewReaction;
    if(pressing && cutResistance>.02)b.applyForce(V(0,cutResistance*37000,0),arm);
    this.advanceWorld(dt);
    const atFence=this.limitFence();this.limitPenetration(dt,power);
    const braking=Math.max(Math.abs(left),Math.abs(right),Math.abs(this.left),Math.abs(this.right))<.075;
    const hasSupport=supported||this.penetration>0;
    const grade=this.stabilizeSupport(dt,hasSupport,braking);
    this.rest.finish(dt,{supported:hasSupport,quiet:braking&&!armMotion&&!this.pushed,gentle:grade<.18,ground});
    this.sync();
    this.leftPhase-=this.left*dt;this.rightPhase-=this.right*dt;
    this.slip=slip/CONTACTS;
    const demand=(Math.abs(left)+Math.abs(right))*.5;
    this.load=follow(this.load,clip(tractionWork/90000+demand*(atFence?.88:.19),0,1),5,dt);
    this.markDistance+=(Math.abs(this.left)+Math.abs(this.right))*.5*dt;
    if(this.markDistance>.15){
      this.markDistance=0;
      for(const sign of [-1,1]){
        const belt=sign<0?this.left:this.right;
        for(const x of [-1.28,0,1.28]){
          const g=b.pointToWorldFrame(V(x,-CG,sign*GAUGE/2));
          if(Math.abs(belt)>.045) terrain.markTrack(g.x,g.z,this.heading,sign<0?this.leftPhase:this.rightPhase);
        }
      }
    }
  }
}

// An equivalent 22-tonne diesel and variable-displacement hydraulic pump.
// Q=A·dx/dt, cylinder torque=p·A·dL/dθ, shaft power=p·Q/efficiency.
const cylinders={
  boom:{bore:.12,rod:.080,count:2,maxRate:19},
  stick:{bore:.139,rod:.094,count:1,maxRate:34},
  bucket:{bore:.118,rod:.081,count:1,maxRate:55}
};
export class Powertrain {
  constructor(){this.reset();}
  reset(){this.swingOmega=0;this.slewReaction=0;this.rpm=900;this.load=.085;this.boost=.09;this.fuel=.08;this.smoke=.018;this.pressure=2.8;this.activeTime=0;this.valves={boom:0,stick:0,bucket:0,swing:0};}
  step(dt,input,geometry,earth,drive,mechanicalStop){
    const axisDemand=Math.max(...Object.values(input).map(Math.abs));
    if(axisDemand>.045)this.activeTime=2.5;else this.activeTime=Math.max(0,this.activeTime-dt);
    const ratedKW=128, pressureCeiling=34.5;
    const speedFactor=clip(this.rpm/1830,.43,1.04);
    const requested={},rates={boom:0,stick:0,bucket:0,swing:0};let qTotal=0,kwTotal=0,peak=2;
    for(const name of Object.keys(cylinders)){
      const c=cylinders[name],g=geometry[name];
      this.valves[name]=follow(this.valves[name],input[name],9,dt);
      const cmd=name==='bucket'?-this.valves[name]:this.valves[name];
      const rate=cmd*c.maxRate*Math.PI/180;
      const area=Math.PI/4*c.count*(c.bore*c.bore-(rate*g.jac<0?c.rod*c.rod:0));
      const lever=Math.max(.08,Math.abs(g.jac));
      const soilForce=earth.resistance*92000;
      const cutting=cmd<0;
      const workTorque=Math.max(0,-Math.sign(cmd)*g.gravityTorque)+(cutting?soilForce*g.soilLever:0);
      const reqP=2.2+workTorque/(area*lever*1e6);
      const pressure=mechanicalStop[name] && Math.abs(cmd)>.10 ? pressureCeiling : Math.min(pressureCeiling,reqP);
      const reduction=clip((pressureCeiling-reqP)/7.0,.095,1);
      const q=area*lever*Math.abs(rate)*1000; // litres/second
      requested[name]={rate:c.maxRate*cmd*reduction,q};
      qTotal+=q;kwTotal+=q*pressure/.84;
      if(Math.abs(cmd)>.08)peak=Math.max(peak,pressure);
    }
    this.valves.swing=follow(this.valves.swing,input.swing,5.5,dt);
    const swingFlow=Math.abs(this.valves.swing)*1.9, trackFlow=(Math.abs(input.left)+Math.abs(input.right))*1.15;
    qTotal+=swingFlow+trackFlow;
    kwTotal+=swingFlow*(8+8*Math.abs(input.swing-this.valves.swing))+trackFlow*(10+22*drive.load);
    const wanted=clip(.09+kwTotal/ratedKW+.16*drive.load,.06,1.10);
    this.load=follow(this.load,Math.min(1,wanted),wanted>this.load?4.7:1.65,dt);
    const governor=this.activeTime>0 ? 1740+190*this.load : 900;
    this.rpm=follow(this.rpm,governor-130*Math.max(0,this.load-this.boost),this.activeTime>0?2.0:1.2,dt);
    this.fuel=follow(this.fuel,clip(.08+.90*this.load+.20*Math.max(0,(governor-this.rpm)/800),0,1),5.5,dt);
    this.boost=follow(this.boost,this.fuel,this.fuel>this.boost?.95:1.6,dt);
    this.smoke=clip(.018+.50*this.load**2+1.6*Math.max(0,this.fuel-this.boost),.014,1);
    this.pressure=follow(this.pressure,peak,6,dt);
    const flowShare=Math.min(1,7.15*speedFactor/Math.max(qTotal,.001));
    const powerShare=Math.min(1,(ratedKW*speedFactor)/Math.max(kwTotal,.1));
    for(const name of Object.keys(cylinders))rates[name]=requested[name].rate*Math.min(flowShare,powerShare)*speedFactor;
    const swingTarget=this.valves.swing*.96*Math.min(flowShare,powerShare)*speedFactor;
    const holding=Math.abs(input.swing)<.02;
    const slewTorque=clip((swingTarget-this.swingOmega)*geometry.slewInertia*(holding?4.9:3.0),-71000,71000);
    this.swingOmega+=slewTorque/geometry.slewInertia*dt;
    this.slewReaction=slewTorque;
    if(holding&&Math.abs(this.swingOmega)<.0003)this.swingOmega=0;
    rates.swing=this.swingOmega*180/Math.PI;
    return rates;
  }
}
