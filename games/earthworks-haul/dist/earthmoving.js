// Bank volumes stay in m³ throughout. The ledger is ground + bucket + parcels in flight;
// a parcel enters the terrain only at its own collision/settling point.
import * as THREE from 'three';
const G=9.81,DENSITY=1650,WIDTH=1.03,CAPACITY=.82;
const clamp=THREE.MathUtils.clamp,saturate=x=>clamp(x,0,1);
const v3=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
const transform=new THREE.Object3D();
function prng(seed){return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};}

function grainGeometry(prototype, type){
  const source=prototype.geometry;
  const geometry=source.clone();
  const pos=source.getAttribute('position'), output=new Float32Array(pos.count*3),uv=[],colors=[];
  source.computeBoundingBox();
  const c=source.boundingBox.getCenter(v3()),extent=source.boundingBox.getSize(v3());
  const p=v3(),color=new THREE.Color();
  for(let i=0;i<pos.count;i++){
    p.fromBufferAttribute(pos,i).sub(c);
    const x=p.x/(extent.x*.5), y=p.y/(extent.y*.5), z=p.z/(extent.z*.5);
    const shape=1+.106*Math.sin(x*3.1+y*5.7+type*2)*Math.cos(z*4.6-x*2.3)+.068*Math.cos(y*6.4+type+z*5.3);
    output.set([x*shape*(type===2?.84:1),y*shape*(type===1?.72:1),z*shape],i*3);
    uv.push(.19+type*.221+x*.064+y*.029,.27+type*.173+z*.062-y*.044);
    const shade=clamp(.85+.10*y+.048*Math.sin(x*17.1+z*13.3+y*21.6),.58,1);
    color.setRGB(shade,shade*.974,shade*.94);colors.push(color.r,color.g,color.b);
  }
  geometry.setAttribute('position',new THREE.BufferAttribute(output,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.deleteAttribute('normal');geometry.computeVertexNormals();geometry.computeBoundingSphere();return geometry;
}
function grainMaterial(soil,clay){
  const src=clay?.map?clay:soil.mesh.material;
  return new THREE.MeshStandardMaterial({map:src.map,normalMap:src.normalMap,normalScale:new THREE.Vector2(.55,.55),
    color:0xc7ae97,roughness:.87,metalness:0,vertexColors:true});
}
function instanced(g,m,limit,parent,name){
  const mesh=new THREE.InstancedMesh(g,m,limit);mesh.name=name;mesh.count=0;mesh.castShadow=true;mesh.receiveShadow=true;
  mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);parent.add(mesh);return mesh;
}
// Bucket inside profile from the Blender shell, looking into the transverse opening.
const profile=[[-.584,-.754],[-.25,-.80],[.032,-.802],[.25,-.732],[.409,-.593],[.477,-.425],[.49,-.28]];
function bottom(x){
  for(let i=1;i<profile.length;i++)if(x<=profile[i][0]){
    const a=profile[i-1],b=profile[i];return a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]);
  }
  return profile.at(-1)[1];
}
function rim(x){
  if(x<.24)return -.75+.97*(x+.584);
  return .05-(x-.24)*1.35;
}

class BucketContents{
  constructor(bucket,soil,geometries,material,rand){
    this.root=new THREE.Group();this.root.name='Loose aggregate in bucket';bucket.add(this.root);
    this.nx=28;this.nz=21; const count=this.nx*this.nz;
    this.p=new Float32Array(count*3);this.floors=new Float32Array(count);this.top=new Float32Array(count);
    this.disturb=new Float32Array(count);this.depth=new Float32Array(count);
    this.usableDepth=0;this.counts=new Uint16Array(3);
    const uv=new Float32Array(count*2), color=new Float32Array(count*3);
    const seed=prng(30561);
    for(let j=0;j<this.nz;j++)for(let i=0;i<this.nx;i++){
      const n=j*this.nx+i, x=-.576+1.056*i/(this.nx-1),z=-.475+.95*j/(this.nz-1);
      const side=Math.abs(z)/.475,mid=Math.sin(Math.PI*i/(this.nx-1));
      this.p.set([x,0,z],n*3);
      this.floors[n]=bottom(x)+.012+side**5*.026;
      this.top[n]=rim(x)+mid*(.10+.19*(1-side**2))+.012;
      this.usableDepth+=Math.max(0,this.top[n]-this.floors[n]);
      this.disturb[n]=.011*Math.sin(29*x+17*z)+.012*(seed()-.5);
      uv.set([.27+x*.28+z*.08,.44+z*.31-x*.047],n*2);
      const shade=.82+seed()*.18; color.set([shade,shade*.97,shade*.94],n*3);
    }
    this.geo=new THREE.BufferGeometry();
    this.geo.setAttribute('position',new THREE.BufferAttribute(this.p,3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));this.geo.setAttribute('color',new THREE.Float32BufferAttribute(color,3));
    this.geo.setIndex(new THREE.BufferAttribute(new Uint16Array((this.nx-1)*(this.nz-1)*6),1).setUsage(THREE.DynamicDrawUsage));
    const surf=material.clone();surf.color.set(0xbda48f);surf.side=THREE.DoubleSide;
    const body=new THREE.Mesh(this.geo,surf);body.frustumCulled=false;body.castShadow=true;body.receiveShadow=true;this.root.add(body);
    this.grains=geometries.map((g,k)=>instanced(g,material,280,this.root,'Bucket aggregate '+k));
    this.scatter=[];
    const tints=new THREE.Color();
    for(let k=0;k<495;k++){
      const x=rand()*(this.nx-2)+.5,z=rand()*(this.nz-2)+.5;
      const size=.012+rand()**2.35*.064,type=k%3;
      const grey=rand()<.16,lum=.65+rand()*.36;
      tints.setRGB(lum*(grey?1.08:1),lum*(grey?1.05:.95),lum*(grey?1.04:.88));
      this.scatter.push({x,z,size,type,rx:rand()*6,ry:rand()*6,rz:rand()*6,sx:.69+rand()*.50,sy:.6+rand()*.4,color:tints.clone()});
    }
    this.root.visible=false; this.slope=0;this.cross=0;this.lastLoad=-1;
  }
  redraw(load,pitch,cross,dt,shake){
    if(load<.00015){this.root.visible=false;this.lastLoad=-1;return;}
    this.root.visible=true;
    // A granular surface can sustain residual inclination until its friction cone is exceeded.
    const target=clamp(-Math.tan(pitch)*.68,-1.3,1.3),side=clamp(cross,-.37,.37);
    this.slope=THREE.MathUtils.damp(this.slope,target,6.2,dt);this.cross=THREE.MathUtils.damp(this.cross,side,4.4,dt);
    if(Math.abs(this.lastLoad-load)<.001 && Math.abs(this.lastSlope-this.slope)<.008&&Math.abs(this.lastCross-this.cross)<.018)return;
    this.lastLoad=load;this.lastSlope=this.slope;this.lastCross=this.cross;
    const count=this.floors.length;
    const want=this.usableDepth*saturate(load/CAPACITY);
    let low=-2,high=1.4;
    for(let pass=0;pass<13;pass++){
      const level=.5*(low+high);let sum=0;
      for(let n=0;n<count;n++){
        const x=this.p[n*3],z=this.p[n*3+2];
        sum+=Math.max(0,Math.min(this.top[n],level+x*this.slope+z*this.cross+this.disturb[n])-this.floors[n]);
      }
      if(sum<want)low=level;else high=level;
    }
    const level=.5*(low+high);
    for(let n=0;n<count;n++){
      const x=this.p[3*n],z=this.p[3*n+2];
      const d=Math.max(0,Math.min(this.top[n],level+x*this.slope+z*this.cross+this.disturb[n])-this.floors[n]);
      this.depth[n]=d;this.p[3*n+1]=this.floors[n]+d;
    }
    let used=0;const index=this.geo.index.array;
    for(let j=0;j<this.nz-1;j++)for(let i=0;i<this.nx-1;i++){
      const a=j*this.nx+i,b=a+1,c=a+this.nx,d=c+1;
      if(this.depth[a]+this.depth[b]+this.depth[c]+this.depth[d]<.014)continue;
      index[used++]=a;index[used++]=c;index[used++]=b;index[used++]=b;index[used++]=c;index[used++]=d;
    }
    // Keep the shortened index buffer degenerate past the active range for normal generation.
    index.fill(0,used);
    this.geo.setDrawRange(0,used);this.geo.index.needsUpdate=true;this.geo.attributes.position.needsUpdate=true;this.geo.computeVertexNormals();
    const counts=this.counts;counts.fill(0);
    for(const g of this.scatter){
      const i=Math.floor(g.x),k=Math.floor(g.z),a=k*this.nx+i,fx=g.x-i,fz=g.z-k;
      const depth=this.depth[a];if(depth<g.size*.82)continue;
      const h=(1-fz)*((1-fx)*this.p[a*3+1]+fx*this.p[(a+1)*3+1])+fz*((1-fx)*this.p[(a+this.nx)*3+1]+fx*this.p[(a+this.nx+1)*3+1]);
      const x=-.576+1.056*g.x/(this.nx-1),z=-.475+.95*g.z/(this.nz-1);
      transform.position.set(x,h-g.size*.48,z);transform.rotation.set(g.rx,g.ry,g.rz);transform.scale.set(g.size*g.sx,g.size*g.sy,g.size);transform.updateMatrix();
      const id=counts[g.type]++,m=this.grains[g.type];m.setMatrixAt(id,transform.matrix);m.setColorAt(id,g.color);
    }
    this.grains.forEach((m,k)=>{m.count=counts[k];m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true;});
  }
}

class Dust {
  constructor(scene,rand){
    this.rand=rand;this.cloud=[];this.pos=new Float32Array(160*3);this.data=new Float32Array(160*3);
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.BufferAttribute(this.pos,3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('dustState',new THREE.BufferAttribute(this.data,3).setUsage(THREE.DynamicDrawUsage));
    this.material=new THREE.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{screenScale:{value:600}},
      vertexShader:`attribute vec3 dustState; varying vec2 life; uniform float screenScale;
      void main(){vec4 mv=modelViewMatrix*vec4(position,1.0);gl_Position=projectionMatrix*mv;gl_PointSize=clamp(dustState.x*screenScale/max(.1,-mv.z),1.,120.);life=dustState.yz;}`,
      fragmentShader:`varying vec2 life;
        float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float noise(vec2 p){vec2 q=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(q),hash(q+vec2(1,0)),f.x),mix(hash(q+vec2(0,1)),hash(q+1.),f.x),f.y);}
        void main(){vec2 p=gl_PointCoord*2.-1.;float n=.55*noise(p*3.+life.y)+.3*noise(p*7.-life.y)+.15*noise(p*15.+life.y);
          float a=life.x*(1.-smoothstep(.12,1.03,length(p)+(n-.5)*.47))*(.42+n*.58);if(a<.004)discard;
          gl_FragColor=vec4(vec3(.34,.27,.20)*(1.+n*.22),a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`});
    this.mesh=new THREE.Points(geo,this.material);this.mesh.frustumCulled=false;this.mesh.renderOrder=3;geo.setDrawRange(0,0);scene.add(this.mesh);
  }
  emit(p,energy){
    if(this.cloud.length>=160 || energy<.15)return;
    const r=this.rand;
    this.cloud.push({p:p.clone(),v:v3((r()-.5)*.38,.12+r()*.35,(r()-.5)*.38),age:0,life:.52+r()*.75,
      radius:.08+r()*.14,seed:r()*140,opacity:clamp(energy*.075,.022,.15)});
  }
  update(dt){
    let i=0;
    for(let j=this.cloud.length-1;j>=0;j--){
      const d=this.cloud[j];d.age+=dt;
      if(d.age>d.life){this.cloud.splice(j,1);continue;}
      d.v.x+=.13*dt;d.v.y*=Math.exp(-dt*1.25);d.p.addScaledVector(d.v,dt);
      d.p.toArray(this.pos,3*i);
      const t=d.age/d.life;this.data[3*i]=d.radius+d.age*.66;this.data[3*i+1]=d.opacity*Math.min(t*10,1)*(1-t)**1.5;this.data[3*i+2]=d.seed;
      i++;
    }
    const h=globalThis.innerHeight||750;this.material.uniforms.screenScale.value=h*1.2;
    this.mesh.geometry.setDrawRange(0,i);this.mesh.geometry.attributes.position.needsUpdate=true;this.mesh.geometry.attributes.dustState.needsUpdate=true;
  }
}

export function createEarthmoving(options){return new Earthmoving(options);}
class Earthmoving{
  constructor({scene,soil,bucket,tip,fillPrototype,clodPrototype,onDeposit}){
    this.onDeposit=onDeposit;
    this.soil=soil;this.bucket=bucket;this.tip=tip;this.capacity=CAPACITY;this.rand=prng(98273);
    soil.enableStockpiles(scene,clodPrototype.material);
    fillPrototype.visible=false;clodPrototype.visible=false;
    const geometries=[0,1,2].map(k=>grainGeometry(clodPrototype,k));
    const material=grainMaterial(soil,clodPrototype.material);
    this.carried=new BucketContents(bucket,soil,geometries,material,this.rand);
    this.airMeshes=geometries.map((g,k)=>instanced(g,material,570,scene,'Falling earth fraction '+k));
    this.dust=new Dust(scene,this.rand);
    this.p=v3();this.last=v3();this.side=v3();this.axis=v3();this.vel=v3();this.previousVel=v3();this.normal=v3();this.q=new THREE.Quaternion();
    this.air=[];this.freeParcels=[];this.airCounts=new Uint16Array(3);this.groundVersion=0;
    this.previousParcel=v3();this.lastSide=v3();this.flowPosition=v3();this.flowVelocity=v3();this.fractureKick=v3();this.reset();
  }
  get active(){return this.air.length>0||this.dust.cloud.length>0||this.soil.settling||this.soil.dirty||this.resistance>.015||this.dumping||this.cutting||this.relaxLoad>.001;}
  get massKg(){return this.load*DENSITY;}
  reset(){
    this.soil.reset();this.groundVersion++;this.load=0;this.moved=0;this.airborne=0;this.excavated=0;this.resistance=0;this.forceKN=0;
    this.cutting=false;this.dumping=false;this.strokeFloor=Infinity;this.strokeTime=0;this.cutTimer=0;this.emitClock=0;this.renderClock=0;
    this.ready=false;this.lastPitch=0;this.relaxLoad=0;while(this.air.length)this.freeParcels.push(this.air.pop());
    this.vel.set(0,0,0);this.previousVel.set(0,0,0);
    this.dust.cloud.length=0;this.dust.update(0);this.airMeshes.forEach(m=>{m.count=0;});this.carried.root.visible=false;
  }
  // Simplified passive soil wedge: unit weight term + cohesive shear + bucket surcharge.
  cuttingResistance(depth,hardness){
    const d=clamp(depth,0,.72),friction=.61,passive=(1+Math.sin(friction))/(1-Math.sin(friction));
    const cohesion=13500*hardness, surcharge=this.load*DENSITY*G/(WIDTH*.60);
    return WIDTH*(.5*DENSITY*G*d*d*passive + 2*cohesion*d*Math.sqrt(passive) + surcharge*d*passive);
  }
  emitParcel(volume,position,velocity,secondary=false,fromTruck=false){
    const r=this.rand,type=Math.floor(r()*3);
    const radius=Math.cbrt(3*volume/(4*Math.PI));
    const cal=type===1 ? 1.11 : 1.02;
    const shade=.66+r()*.33, rock=r()<.13;
    const g=this.freeParcels.pop()||{p:v3(),v:v3(),axis:v3(),color:new THREE.Color()};
    g.p.copy(position);g.v.copy(velocity);g.volume=volume;g.radius=radius;g.type=type;g.secondary=secondary;g.fromTruck=fromTruck;g.age=0;g.hits=0;
    g.sx=cal*(.78+r()*.42);g.sy=cal*(.69+r()*.38);g.sz=cal*(.82+r()*.34);g.angle=r()*6;g.spin=(r()-.5)*12;
    g.axis.set(r()-.5,r()-.5,r()-.5).normalize();g.color.setRGB(shade*(rock?1.1:1),shade*(rock?1.06:.94),shade*(rock?1.02:.86));
    this.air.push(g);
  }
  recycleParcel(index){
    const ended=this.air[index],last=this.air.pop();
    if(index<this.air.length)this.air[index]=last;
    this.freeParcels.push(ended);
  }
  emitHaulParcel(volume,position,velocity){
    this.emitParcel(volume,position,velocity,false,true);this.airborne+=volume;
  }
  release(volume,worldVelocity,volumeFraction){
    if(volume<=0)return;
    const batches=Math.max(1,Math.ceil(volume/.0011)),r=this.rand;
    let remaining=volume;
    for(let i=0;i<batches;i++){
      const v=i===batches-1?remaining:Math.min(remaining,volume/batches*(.62+.65*r()));
      remaining-=v;
      // Flow converges at the tooth edge. Partial loads make a narrower stream.
      const w=.20+.64*Math.sqrt(volumeFraction);
      const p=this.flowPosition.set(-.65-r()*.09,-.75+(r()-.5)*.045,(r()-.5)*w).applyMatrix4(this.bucket.matrixWorld);
      const speed=this.flowVelocity.copy(worldVelocity).multiplyScalar(.81).addScaledVector(this.axis,-(.39+r()*.45));
      speed.y-=.15+r()*.28;speed.addScaledVector(this.side,(r()-.5)*.18);
      this.emitParcel(v,p,speed);
    }
    this.airborne+=volume;this.load-=volume;
    if(this.load<1e-10)this.load=0;
  }
  settle(dt){
    const {soil}=this,r=this.rand;
    for(let i=this.air.length-1;i>=0;i--){
      const g=this.air[i];g.age+=dt;this.previousParcel.copy(g.p);
      // A midpoint ballistic step with mild drag. Substeps prevent tunnelling through steep fresh spoil.
      g.p.addScaledVector(g.v,dt);g.p.y-=.5*G*dt*dt;
      g.v.multiplyScalar(Math.exp(-.11*dt));g.v.y-=G*dt;g.angle+=g.spin*dt;
      if(this.haulTruck&&!g.fromTruck){
        const received=this.haulTruck.interceptParcel(this.previousParcel,g);
        if(received>0){
          this.airborne=Math.max(0,this.airborne-received);g.volume-=received;
          if(g.volume<=1e-12){this.recycleParcel(i);continue;}
          g.radius=Math.cbrt(3*g.volume/(4*Math.PI));
        }
      }
      const h=soil.sample(g.p.x,g.p.z),distance=g.p.y-g.radius*.67-h;
      if(distance>0 && g.age<5)continue;
      soil.normalAt(g.p.x,g.p.z,this.normal);const impact=-g.v.dot(this.normal);
      if(impact>2.7&&g.volume>.00082&&!g.secondary&&this.air.length<1250&&r()<.49){
        // Fracture retains the parent's exact volume. Finer clods lose more impact energy.
        const fraction=.35+r()*.28;g.p.y=h+g.radius+.014;
        g.v.addScaledVector(this.normal,impact*1.15).multiplyScalar(.44);
        const tangent=this.fractureKick.set(r()-.5,.06,r()-.5).multiplyScalar(.83);
        this.emitParcel(g.volume*fraction,g.p,this.flowVelocity.copy(g.v).add(tangent),true,g.fromTruck);
        this.emitParcel(g.volume*(1-fraction),g.p,this.flowVelocity.copy(g.v).sub(tangent),true,g.fromTruck);
        this.dust.emit(g.p,impact*.85);this.recycleParcel(i);continue;
      }
      if(impact>.82&&g.hits<2&&g.age<3.6){
        g.p.y=h+g.radius*.70;
        const normalVel=g.v.dot(this.normal);
        g.v.addScaledVector(this.normal,-normalVel).multiplyScalar(.39).addScaledVector(this.normal,-normalVel*.13);
        g.spin*=.48;g.hits++;if(impact>2&&r()<.28)this.dust.emit(g.p,impact*.67);continue;
      }
      const placed=soil.deposit(g.p.x,g.p.z,g.volume,Math.max(soil.dx*1.55,g.radius*2.35));
      if(placed>0){
        this.airborne=Math.max(0,this.airborne-placed);this.moved+=placed;g.volume-=placed;
        this.onDeposit?.(g.p.x,g.p.z,placed);
        if(g.fromTruck&&this.haulTruck){
          this.haulTruck.delivered+=placed;this.haulTruck.onUnload?.(g.p.x,g.p.z,placed);
        }
        if(impact>1.4&&r()<.17)this.dust.emit(g.p,impact*.65);
        if(g.volume<=1e-12)this.recycleParcel(i);else g.radius=Math.cbrt(3*g.volume/(4*Math.PI));
      }
    }
  }
  drawAir(){
    const counts=this.airCounts;counts.fill(0);
    for(const g of this.air){
      const m=this.airMeshes[g.type],n=counts[g.type];
      if(n>=m.instanceMatrix.count)continue;
      transform.position.copy(g.p);transform.quaternion.setFromAxisAngle(g.axis,g.angle);
      transform.scale.set(g.radius*g.sx,g.radius*g.sy,g.radius*g.sz);transform.updateMatrix();
      m.setMatrixAt(n,transform.matrix);m.setColorAt(n,g.color);counts[g.type]++;
    }
    this.airMeshes.forEach((m,k)=>{m.count=counts[k];m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true;});
  }
  step(dt,{curl=0,stick=0,boom=0,swing=0}={}){
    if(!(dt>0))return false;
    const soil=this.soil,wasActive=this.active;
    this.tip.getWorldPosition(this.p);this.bucket.getWorldQuaternion(this.q);
    this.axis.set(1,0,0).applyQuaternion(this.q);this.side.set(0,0,1).applyQuaternion(this.q);
    const downX=Math.asin(clamp(this.axis.y,-1,1));
    if(!this.ready){this.last.copy(this.p);this.lastSide.copy(this.side);this.lastPitch=downX;this.ready=true;}
    const dx=this.p.x-this.last.x, dz=this.p.z-this.last.z,dy=this.p.y-this.last.y;
    this.previousVel.copy(this.vel);
    this.vel.set(dx/dt,dy/dt,dz/dt);
    const angularDelta=downX-this.lastPitch,travel=Math.hypot(dx,dz);
    const supported=soil.contains(this.p.x,this.p.z);
    let ground=soil.sample(this.p.x,this.p.z);
    // Check the corners as well as the centre when the cutting edge enters a sloping pile.
    for(const k of [-.41,.41])ground=Math.max(ground,soil.sample(this.p.x+this.side.x*k,this.p.z+this.side.z*k)-this.side.y*k);
    const penetration=ground-this.p.y, commanded=Math.max(0,curl,-stick,-boom);
    const hardness=soil.hardness(this.p.x,this.p.z);
    const f=supported?this.cuttingResistance(penetration,hardness):0;
    const stall=commanded*(penetration>.12?1:clamp(penetration/.12,0,1));
    this.forceKN=THREE.MathUtils.damp(this.forceKN,f*.001*stall,10,dt);
    this.resistance=clamp(this.forceKN/64,0,1);
    if(supported&&penetration>-.035&&commanded>.06){
      this.strokeFloor=Math.min(this.strokeFloor,this.p.y);this.strokeTime=.64;
    }else{
      this.strokeTime-=dt;
      if(this.strokeTime<=0||penetration<-.44||curl<-.2)this.strokeFloor=Infinity;
    }
    const stroke=this.strokeFloor!==Infinity&&supported;
    let captured=0;
    if(stroke && this.load<CAPACITY && (curl>.032||stick<-.04)){
      const rake=saturate(curl*.92+Math.max(0,-stick)*.82);
      const angularSweep=Math.max(0,-angularDelta)*.72;
      const course=travel+angularSweep+Math.max(0,-dy)*.32;
      const slices=clamp(Math.ceil((travel+angularSweep+Math.abs(dy)*.45)/.05),1,32);
      for(let n=0;n<slices;n++){
        const t=(n+.5)/slices,x=this.last.x+dx*t,z=this.last.z+dz*t,y=this.last.y+dy*t;
        const lx=this.lastSide.x+(this.side.x-this.lastSide.x)*t,ly=this.lastSide.y+(this.side.y-this.lastSide.y)*t,lz=this.lastSide.z+(this.side.z-this.lastSide.z)*t;
        const span=Math.hypot(lx,lz)||1;
        // Cohesive soil directly ahead of the edge can follow the tooth a short distance.
        // Retaining the deepest point for the whole upstroke would cut soil below an empty bucket.
        const floor=Math.max(this.strokeFloor,y-.105)-.043;
        const surface=Math.max(soil.sample(x,z),soil.sample(x-lx*.41,z-lz*.41)+ly*.41,soil.sample(x+lx*.41,z+lz*.41)-ly*.41);
        const bite=clamp(surface-floor+.007,0,.62),halfLength=.43+Math.min(.22,bite*.54);
        const requested=Math.min(CAPACITY-this.load-captured,WIDTH*(bite+.09)*(course/slices)*(.53+.51*rake));
        if(requested>0)captured+=soil.cut(x,z,lx/span,lz/span,floor,halfLength,requested);
      }
      this.load+=captured;this.excavated+=captured;
      if(captured>1e-6){
        this.cutTimer=.13;this.emitClock+=captured;
        if(this.emitClock>.013){this.dust.emit(this.p,.48+this.resistance);this.emitClock=0;}
      }
    }
    this.cutTimer=Math.max(0,this.cutTimer-dt);this.cutting=this.cutTimer>0;
    // Gravity plus chassis/bucket acceleration projected along the path from the
    // carried material to the lip. Granules flow when this exceeds internal friction.
    const fraction=saturate(this.load/CAPACITY);
    const inertia=clamp((this.vel.x-this.previousVel.x)*this.axis.x/Math.max(dt,.006)/G+
      (this.vel.z-this.previousVel.z)*this.axis.z/Math.max(dt,.006)/G,-.20,.20);
    const lipAngle=downX+Math.atan2(.13+.19*Math.sqrt(fraction),.72)+.16*inertia;
    const internalAngle=(curl<-.04? .46 : .57);
    const excess=lipAngle-internalAngle;
    const canPour=penetration<-.07 && !this.cutting;
    this.dumping=this.load>.00001&&canPour&&excess>.004;
    if(this.dumping){
      const flow=(.10+1.9*Math.sqrt(fraction+.025))*Math.sqrt(G*.27)*Math.sqrt(Math.max(0,Math.sin(Math.min(1.48,excess))));
      const take=Math.min(this.load,flow*dt);
      this.release(take,this.vel,fraction);
    }
    const airborneBefore=this.air.length;
    let time=dt;while(time>1e-8){const t=Math.min(time,1/90);this.settle(t);time-=t;}
    if(this.dust.cloud.length)this.dust.update(dt);
    if(airborneBefore||this.air.length)this.drawAir();
    this.relaxLoad=Math.max(0,this.relaxLoad-dt);if(captured>.00001||this.dumping||Math.abs(angularDelta)>.0001)this.relaxLoad=this.load>.00001?.65:0;
    this.carried.redraw(this.load,downX,clamp(this.side.y+.011*swing,-.40,.40),dt,!!captured);
    const relaxed=soil.relax(dt);
    this.renderClock+=dt;
    const changed=soil.dirty&&(this.renderClock>1/28||!soil.settling)&&soil.flush();
    if(changed){this.renderClock=0;this.groundVersion++;}
    this.last.copy(this.p);this.lastSide.copy(this.side);this.lastPitch=downX;
    return wasActive||this.active||!!changed||relaxed||captured>0;
  }
}
