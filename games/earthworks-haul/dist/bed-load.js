// Each column holds cubic metres in the bed's own coordinates. A static heap
// retains its local shape until a fresh impact or an unstable face wakes it.
import * as THREE from 'three';

export const BED={rear:.03,front:4.81,width:2.14,floor:.07,wall:1.17,capacity:8.6,nx:32,nz:15};
const {rear,front,width,floor,wall,capacity,nx,nz}=BED;
const dx=(front-rear)/nx,dz=width/nz,area=dx*dz,count=nx*nz;
const columnLimit=(wall-floor+.14)*area;
const staticSlope=.82,flowSlope=.53,stopBand=.020,basalStatic=.66,basalRolling=.49;
const clamp=THREE.MathUtils.clamp;
const neighbors=[[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]].map(([a,b])=>{
  const len=Math.hypot(a*dx,b*dz);
  return {a,b,step:a+b*nx,len,x:-a*dx/len,z:-b*dz/len};
});
const adjacency=new Int16Array(count*8).fill(-1);
for(let j=0;j<count;j++)for(let k=0;k<8;k++){
  const e=neighbors[k],x=j%nx+e.a,z=Math.floor(j/nx)+e.b;
  if(x>=0&&x<nx&&z>=0&&z<nz)adjacency[j*8+k]=j+e.step;
}
function range(attr,lo,hi){
  if(hi<lo)return;
  const first=attr.updateRanges[0];
  if(first){const end=Math.max(first.start+first.count,hi+1);first.start=Math.min(lo,first.start);first.count=end-first.start;}
  else attr.addUpdateRange(lo,hi-lo+1);
  attr.needsUpdate=true;
}

export class BedLoad{
  constructor(parent,earth){
    this.cells=new Float64Array(count);this.todo=new Int16Array(count);this.spare=new Int16Array(count);
    this.queued=new Uint8Array(count);this.moving=new Uint8Array(count);this.todoN=0;
    this.steep=new Float64Array(8);this.grade=new Float64Array(8);this.flux=new Float64Array(count);
    this.changed=new Uint8Array(count);this.changeList=new Int16Array(count);this.changeN=0;
    this.splashIds=new Int16Array(81);this.splashWeights=new Float64Array(81);
    const p=[],uv=[],colors=[],tri=new Uint16Array(count*6);
    for(let k=0;k<=nz;k++)for(let i=0;i<=nx;i++){
      const x=rear+i*dx,z=-width/2+k*dz;
      p.push(x,floor,z);uv.push(x*.40+z*.07,z*.42-x*.12);
      const shade=.87+.085*Math.sin(i*17.31+k*23.71);colors.push(shade,shade*.97,shade*.92);
      if(i<nx&&k<nz){const a=k*(nx+1)+i;tri.set([a,a+nx+1,a+1,a+1,a+nx+1,a+nx+2],(k*nx+i)*6);}
    }
    this.tri=tri;const geometry=new THREE.BufferGeometry();
    this.pos=new THREE.Float32BufferAttribute(p,3).setUsage(THREE.DynamicDrawUsage);
    this.norm=new THREE.BufferAttribute(new Float32Array(p.length),3).setUsage(THREE.DynamicDrawUsage);
    for(let i=0;i<this.norm.count;i++)this.norm.setY(i,1);
    geometry.setAttribute('position',this.pos);geometry.setAttribute('normal',this.norm);
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(tri.length),1).setUsage(THREE.DynamicDrawUsage));
    const mat=earth.airMeshes[0].material.clone();mat.side=THREE.DoubleSide;mat.color.set(0xbda48f);
    this.mesh=new THREE.Mesh(geometry,mat);this.mesh.name='Soil resting in the dump body';
    this.mesh.castShadow=this.mesh.receiveShadow=true;this.mesh.frustumCulled=false;parent.add(this.mesh);
    this.grainsPerCell=2;const grainCount=count*this.grainsPerCell;
    this.detail=new THREE.InstancedMesh(earth.airMeshes[0].geometry,earth.airMeshes[0].material,grainCount);
    this.detail.name='Clods on the hauled soil';this.detail.castShadow=this.detail.receiveShadow=true;
    this.detail.frustumCulled=false;this.detail.instanceMatrix.setUsage(THREE.DynamicDrawUsage);parent.add(this.detail);
    this.slots=new Int16Array(grainCount).fill(-1);this.slotOwner=new Int16Array(grainCount);
    let seed=73019;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
    this.grains=Array.from({length:grainCount},(_,id)=>{
      const j=Math.floor(id/this.grainsPerCell);
      return {x:rear+(j%nx+.12+.76*rand())*dx,z:-width/2+(Math.floor(j/nx)+.12+.76*rand())*dz,
        size:.015+.052*rand()**2,turn:rand()*Math.PI*2,tint:new THREE.Color().setRGB(.72+.18*rand(),.67+.16*rand(),.60+.16*rand())};
    });
    this.grain=new THREE.Object3D();this.slotColor=new THREE.Color();this.slotMatrix=new THREE.Matrix4();
    this.renderVersion=0;this.reset();
  }
  reset(){
    this.cells.fill(0);this.steep.fill(-Infinity);this.queued.fill(0);this.moving.fill(0);this.changed.fill(0);
    this.volume=this.momentX=this.momentZ=this.slideSpeed=this.todoN=this.changeN=this.restTime=0;
    const index=this.mesh.geometry.index;index.array.fill(0);range(index,0,index.array.length-1);this.mesh.visible=false;
    for(let i=0;i<this.pos.count;i++){this.pos.setY(i,floor);this.norm.setXYZ(i,0,1,0);}
    range(this.pos,0,this.pos.array.length-1);range(this.norm,0,this.norm.array.length-1);
    this.slots.fill(-1);this.detail.count=0;this.dirty=false;this.limitsDirty=false;this.renderVersion++;
  }
  get cx(){return this.volume>1e-9?this.momentX/this.volume:(front+rear)*.5;}
  get cz(){return this.volume>1e-9?this.momentZ/this.volume:0;}
  cell(x,z){return clamp(Math.floor((x-rear)/dx),0,nx-1)+nx*clamp(Math.floor((z+width/2)/dz),0,nz-1);}
  height(x,z){
    const fx=clamp((x-rear)/dx-.5,0,nx-1),fz=clamp((z+width/2)/dz-.5,0,nz-1);
    const i=Math.floor(fx),k=Math.floor(fz),u=fx-i,v=fz-k;
    const a=i+k*nx,b=i<nx-1?a+1:a,c=k<nz-1?a+nx:a,d=c+b-a,s=this.cells;
    return floor+((1-v)*((1-u)*s[a]+u*s[b])+v*((1-u)*s[c]+u*s[d]))/area;
  }
  wake(j){if(!this.queued[j]){this.queued[j]=1;this.todo[this.todoN++]=j;}}
  change(j,volume){
    this.cells[j]+=volume;
    this.momentX+=volume*(rear+(j%nx+.5)*dx);this.momentZ+=volume*(-width/2+(Math.floor(j/nx)+.5)*dz);
    if(!this.changed[j]){this.changed[j]=1;this.changeList[this.changeN++]=j;}
    this.dirty=this.limitsDirty=true;
  }
  receive(x,z,volume,vx=0,vy=0,vz=0){
    const allowed=Math.max(0,Math.min(volume,capacity-this.volume));if(!allowed)return 0;
    // The contact impulse has a short, bounded runout in the bed reference frame.
    const t=clamp(.026+Math.max(0,-vy)*.007,.026,.085);
    x=clamp(x+clamp(vx*t,-.26,.26),rear+.01,front-.01);z=clamp(z+clamp(vz*t,-.26,.26),-width/2+.01,width/2-.01);
    const radius=clamp(.13+.016*Math.max(0,-vy)+Math.cbrt(volume)*.30,.15,.31);
    const pivot=this.cell(x,z),ix=pivot%nx,kz=Math.floor(pivot/nx);
    let n=0,total=0,accepted=0;
    for(let k=Math.max(0,kz-2);k<=Math.min(nz-1,kz+2);k++)for(let i=Math.max(0,ix-2);i<=Math.min(nx-1,ix+2);i++){
      const ox=rear+(i+.5)*dx-x,oz=-width/2+(k+.5)*dz-z;
      const w=Math.max(0,1-(ox*ox+oz*oz)/(radius*radius));if(!w)continue;
      const j=k*nx+i;if(this.cells[j]>=columnLimit-1e-10)continue;
      this.splashIds[n]=j;this.splashWeights[n++]=w*w;total+=w*w;
    }
    for(let i=0;i<n;i++){
      const j=this.splashIds[i],q=Math.min(columnLimit-this.cells[j],allowed*this.splashWeights[i]/total);
      if(q<=0)continue;this.change(j,q);this.wake(j);accepted+=q;
    }
    if(accepted){this.volume+=accepted;this.restTime=0;}return accepted;
  }
  cacheFaces(){
    this.steep.fill(-Infinity);
    for(let j=0;j<count;j++)if(this.cells[j]>1e-11){
      for(let k=0;k<8;k++){
        const n=adjacency[8*j+k];if(n<0||this.cells[n]>=columnLimit-1e-10)continue;
        const slope=(this.cells[j]-this.cells[n])/(area*neighbors[k].len);
        if(slope>this.steep[k])this.steep[k]=slope;
      }
    }
    this.limitsDirty=false;
  }
  flow(dt,slopeX,slopeZ,gateGap,release,bedGrade=slopeX){
    if(this.volume<1e-12||dt<=0)return;
    const threshold=this.slideSpeed>.035?basalRolling:basalStatic;
    if(slopeX>threshold && bedGrade>.46){
      const a=9.81*(slopeX-basalRolling)/Math.hypot(1,slopeX);
      this.slideSpeed=Math.min(3.6,this.slideSpeed+a*dt);
      this.convey(dt,gateGap,release);
    }else this.slideSpeed=0;
    // Soil deposited at speed settles into its neighbours over the next two seconds.
    // After that a compacted clump can withstand more shear than loose surface grains.
    this.restTime=this.slideSpeed>.035?0:Math.min(2,this.restTime+dt);
    const packed=this.restTime*.5,start=staticSlope+.09*packed,stop=flowSlope+.08*packed;
    for(let k=0;k<8;k++)this.grade[k]=slopeX*neighbors[k].x+slopeZ*neighbors[k].z;
    if(!this.todoN){
      if(this.limitsDirty)this.cacheFaces();
      let unstable=false;
      for(let k=0;k<8;k++)if(this.steep[k]+this.grade[k]>start+stopBand){unstable=true;break;}
      if(!unstable)return;
      for(let j=0;j<count;j++)if(this.cells[j]>1e-11)this.wake(j);
    }
    const current=this.todo,n=this.todoN;this.todo=this.spare;this.spare=current;this.todoN=0;
    for(let i=0;i<n;i++)this.queued[current[i]]=0;
    const fraction=Math.min(.45,dt*(12-5*packed));
    for(let i=0;i<n;i++){
      const j=current[i];let face=-1;
      let best=(this.moving[j]?stop:start)+stopBand;
      if(this.cells[j]>1e-11)for(let k=0;k<8;k++){
        const b=adjacency[j*8+k];if(b<0||this.cells[b]>=columnLimit-1e-10)continue;
        const g=(this.cells[j]-this.cells[b])/(area*neighbors[k].len)+this.grade[k];
        if(g>best){best=g;face=k;}
      }
      if(face<0){this.moving[j]=0;continue;}
      const b=adjacency[j*8+face],q=Math.min(this.cells[j],columnLimit-this.cells[b],(best-stop)*neighbors[face].len*area*fraction);
      this.change(j,-q);this.change(b,q);this.moving[j]=1;
      if(q>area*.025)this.moving[b]=1;
      this.wake(j);this.wake(b);
      for(let k=0;k<8;k++){const neighbor=adjacency[j*8+k];if(neighbor>=0&&this.cells[neighbor]>1e-11)this.wake(neighbor);}
    }
  }
  convey(dt,gap,release){
    // Conservative, slope-limited upwinding moves the bed toward its rear. A
    // closed tailgate blocks the outlet while material can still heap against it.
    const f=clamp(this.slideSpeed*dt/dx,0,.82),q=this.cells;
    const open=clamp((gap-.012)/.30,0,1);
    const aperture=Math.max(0,gap-.012);
    for(let k=0;k<nz;k++){
      const row=k*nx;
      for(let i=0;i<nx;i++){
        const j=row+i,up=i+1<nx?q[j+1]:0,down=i?q[j-1]:q[j];
        const left=q[j]-down,right=up-q[j];
        const slope=left*right>0?Math.sign(left)*Math.min(Math.abs(left),Math.abs(right)):0;
        const gateFlow=aperture*dz*Math.sqrt(2*9.81*Math.min(q[j]/area,aperture))*.69*dt;
        const space=i?Math.max(0,columnLimit-q[j-1]+this.flux[j-1]):gateFlow;
        this.flux[j]=Math.min(space,q[j],Math.max(0,f*(q[j]-.5*(1-f)*slope))*(i?1:open));
      }
      const out=this.flux[row];
      if(out>0){this.volume-=out;release(out,-width/2+(k+.5)*dz,this.slideSpeed);}
      for(let i=0;i<nx;i++){
        const j=row+i,delta=(i+1<nx?this.flux[j+1]:0)-this.flux[j];
        if(delta!==0){this.change(j,delta);if(q[j]>1e-11)this.wake(j);}
      }
    }
    if(open>.98&&this.volume<2e-6){
      for(let j=0;j<count;j++)if(q[j]>0){const left=q[j];release(left,-width/2+(Math.floor(j/nx)+.5)*dz,this.slideSpeed);this.change(j,-left);}
      this.volume=this.momentX=this.momentZ=0;
    }
  }
  updateGrain(id){
    const g=this.grains[id],j=Math.floor(id/this.grainsPerCell),h=this.height(g.x,g.z)-floor;
    let slot=this.slots[id];const visible=this.cells[j]>1e-8&&h>g.size*.40;
    if(!visible){
      if(slot<0)return;
      const last=--this.detail.count;
      if(slot!==last){
        const owner=this.slotOwner[last];this.slotOwner[slot]=owner;this.slots[owner]=slot;
        this.detail.getMatrixAt(last,this.slotMatrix);this.detail.setMatrixAt(slot,this.slotMatrix);
        this.detail.getColorAt(last,this.slotColor);this.detail.setColorAt(slot,this.slotColor);
      }
      this.slots[id]=-1;
    }else{
      if(slot<0){slot=this.detail.count++;this.slots[id]=slot;this.slotOwner[slot]=id;this.detail.setColorAt(slot,g.tint);}
      const size=Math.min(g.size,h*1.4);
      this.grain.position.set(g.x,floor+h-size*.27,g.z);this.grain.rotation.set(g.turn*.31,g.turn,g.turn*.72);
      this.grain.scale.set(size,size*.68,size*.86);this.grain.updateMatrix();this.detail.setMatrixAt(slot,this.grain.matrix);
    }
    this.slotLo=Math.min(this.slotLo,slot);this.slotHi=Math.max(this.slotHi,slot);
  }
  redraw(){
    if(!this.dirty)return;
    this.dirty=false;this.mesh.visible=this.volume>.000005;this.slotLo=Infinity;this.slotHi=-1;
    const index=this.mesh.geometry.index,positions=this.pos,normals=this.norm;
    let loX=nx,hiX=-1,loZ=nz,hiZ=-1,loCell=count,hiCell=-1;
    for(let p=0;p<this.changeN;p++){
      const j=this.changeList[p],x=j%nx,z=Math.floor(j/nx);
      this.changed[j]=0;loX=Math.min(loX,x);hiX=Math.max(hiX,x);loZ=Math.min(loZ,z);hiZ=Math.max(hiZ,z);
      loCell=Math.min(loCell,j);hiCell=Math.max(hiCell,j);
      for(let t=j*6;t<j*6+6;t++)index.array[t]=this.cells[j]>.000004?this.tri[t]:0;
    }
    this.changeN=0;if(hiCell<0)return;this.renderVersion++;
    loX=Math.max(0,loX-1);hiX=Math.min(nx,hiX+2);loZ=Math.max(0,loZ-1);hiZ=Math.min(nz,hiZ+2);
    for(let k=loZ;k<=hiZ;k++)for(let i=loX;i<=hiX;i++){
      const j=k*(nx+1)+i,x=rear+i*dx,z=-width/2+k*dz;
      positions.setY(j,this.height(x,z)+.003);
      const gx=(this.height(x-dx*.48,z)-this.height(x+dx*.48,z))/(dx*.96);
      const gz=(this.height(x,z-dz*.48)-this.height(x,z+dz*.48))/(dz*.96);
      const m=1/Math.hypot(gx,1,gz);normals.setXYZ(j,gx*m,m,gz*m);
      if(i<nx&&k<nz)for(let s=0;s<this.grainsPerCell;s++)this.updateGrain((k*nx+i)*this.grainsPerCell+s);
    }
    const first=(loZ*(nx+1)+loX)*3,last=(hiZ*(nx+1)+hiX)*3+2;
    range(positions,first,last);range(normals,first,last);range(index,loCell*6,hiCell*6+5);
    if(this.slotHi>=0){range(this.detail.instanceMatrix,this.slotLo*16,this.slotHi*16+15);range(this.detail.instanceColor,this.slotLo*3,this.slotHi*3+2);}
  }
}
