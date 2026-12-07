import * as THREE from 'three';
import { WorkSurface } from './soil.js';

// Tile lookup follows Blender's metric grid. Every subsystem samples the same deformable surface.
export class YardGround {
  constructor(meshes){
    this.tiles=meshes.map(mesh=>new WorkSurface(mesh));
    this.cells=new Map();this.dx=this.dz=.125;
    for(const t of this.tiles){
      const ix=Math.round((t.x[0]+39)/26),iz=Math.round((t.z[0]+39)/26);
      this.cells.set(ix+3*iz,t);
    }
    this.center=this.cells.get(4);this.mesh=this.center.mesh;
    // Coarse edge nodes are shared unknowns. A fine edge midpoint derives half
    // its displacement from each adjacent coarse node, including its share of area.
    this.seams=new Map();this.edgeRelax=new Set();this.edgeClock=0;
    for(const t of this.tiles){
      t.edgeNodes=new Map();
      for(let k=0;k<t.nz;k++)for(let i=0;i<t.nx;i++){
        const edgeX=i===0||i===t.nx-1,edgeZ=k===0||k===t.nz-1;
        if(!edgeX&&!edgeZ)continue;
        const x=t.x[i],z=t.z[k],j=k*t.nx+i;
        const area=t.area*(edgeX?.5:1)*(edgeZ?.5:1);
        const spots=t===this.center && edgeX && k%2 ? [[x,z-t.dz,.5],[x,z+t.dz,.5]] :
          t===this.center && edgeZ && i%2 ? [[x-t.dx,z,.5],[x+t.dx,z,.5]] : [[x,z,1]];
        for(const [px,pz,w] of spots){
          const key=Math.round(px*1000)+','+Math.round(pz*1000);
          let g=this.seams.get(key);
          if(!g){g={x:px,z:pz,area:0,refs:[]};this.seams.set(key,g);}
          g.area+=area*w;g.refs.push({t,j,i,k,w});
          if(w===1){t.edgeNodes.set(j,g);g.t=t;g.j=j;}
          else t.edgeNodes.set(j,null);
        }
      }
    }
  }
  tile(x,z){
    if(x< -39||x>39||z< -39||z>39)return null;
    return this.cells.get(Math.min(2,Math.floor((x+39)/26))+3*Math.min(2,Math.floor((z+39)/26)));
  }
  contains(x,z,margin=0){return Math.max(Math.abs(x),Math.abs(z))<=39-margin;}
  sample(x,z){const t=this.tile(x,z);return t?t.sample(x,z):this.center.stockHeight(x,z);}
  normalAt(x,z,out=new THREE.Vector3()){const e=this.tile(x,z)?.dx||.125;return out.set((this.sample(x-e,z)-this.sample(x+e,z))/(2*e),1,(this.sample(x,z-e)-this.sample(x,z+e))/(2*e)).normalize();}
  hardness(x,z){return (this.tile(x,z)||this.center).hardness(x,z);}
  enableStockpiles(scene,mat){for(const t of this.tiles)t.enableStockpiles(scene,mat);}
  neighbors(x,z,r){
    return this.tiles.filter(t=>x+r>=t.x[0]&&x-r<=t.x.at(-1)&&z+r>=t.z[0]&&z-r<=t.z.at(-1));
  }
  // Trapezoidal plan areas integrate the heightfield across tile edges and corners.
  brush(tiles,x,z,r,weight){
    const found=[],seen=new Set();let total=0;
    for(const t of tiles){
      const i0=Math.max(0,Math.ceil((x-r-t.x[0])/t.dx)),i1=Math.min(t.nx-1,Math.floor((x+r-t.x[0])/t.dx));
      const k0=Math.max(0,Math.ceil((z-r-t.z[0])/t.dz)),k1=Math.min(t.nz-1,Math.floor((z+r-t.z[0])/t.dz));
      for(let k=k0;k<=k1;k++)for(let i=i0;i<=i1;i++){
        const j=k*t.nx+i,g=t.edgeNodes.get(j);
        if(g===null||g&&seen.has(g))continue;
        if(g)seen.add(g);
        const a=g?.area||t.area;
        const f=weight(t.x[i]-x,t.z[k]-z,t.heights[j],t.base[j]);
        if(f<=0)continue;
        total+=f*a;found.push({t,i,k,j,g,f});
      }
    }
    return {total,found};
  }
  displace(brush,amount,loose){
    if(!brush.total)return 0;
    const scale=amount/brush.total;
    for(const {t,i,k,j,g,f} of brush.found){
      const delta=f*scale;
      if(g){
        this.edgeRelax.add(g);
        for(const ref of g.refs){
          const v=ref.t;v.heights[ref.j]+=delta*ref.w;v.loose[ref.j]=Math.max(v.loose[ref.j],loose);
          v.touch(ref.i,ref.k);v.wake(ref.i,ref.k);
        }
      }else{t.heights[j]+=delta;t.loose[j]=Math.max(t.loose[j],loose);t.touch(i,k);t.wake(i,k);}
    }
    return Math.abs(amount);
  }
  cut(x,z,lx,lz,h,len,q){
    if(q<=0||!this.contains(x,z))return 0;
    const r=Math.hypot(.57,len),tile=this.tile(x,z);
    if(tile?.contains(x,z,r))return tile.cut(x,z,lx,lz,h,len,q);
    const tiles=this.neighbors(x,z,r);
    if(tiles.length===1)return tiles[0].cut(x,z,lx,lz,h,len,q);
    const brush=this.brush(tiles,x,z,r,(dx,dz,y,base)=>{
      const lat=dx*lx+dz*lz,along=dx*lz-dz*lx;
      const edge=THREE.MathUtils.clamp((.57-Math.abs(lat))/.13,0,1)*THREE.MathUtils.clamp((len-Math.abs(along))/.16,0,1);
      return edge*Math.max(0,y-Math.max(base-2.35,h+.017*Math.cos(lat*2*Math.PI/.19)+.13*Math.abs(along)));
    });
    return this.displace(brush,-Math.min(q,brush.total),.36);
  }
  deposit(x,z,q,r=.19){
    if(q<=0)return 0;
    const tile=this.tile(x,z);
    if(!tile)return this.center.addStock(x,z,q);
    const radius=Math.max(r,tile.dx*1.55,tile.dz*1.55);
    const reach=Math.max(radius,.39);
    if(tile.contains(x,z,reach))return tile.deposit(x,z,q,r);
    const tiles=this.neighbors(x,z,reach);
    if(tiles.length===1)return tile.deposit(x,z,q,r);
    const span=Math.max(radius,...tiles.map(t=>t.dx*1.55));
    const brush=this.brush(tiles,x,z,span,(dx,dz)=>Math.max(0,1-(dx*dx+dz*dz)/(span*span))**2);
    return this.displace(brush,q,1);
  }
  markTrack(x,z,yaw,phase){
    const tile=this.tile(x,z);
    if(tile?.contains(x,z,.61)){tile.markTrack(x,z,yaw,phase);return;}
    const tiles=this.neighbors(x,z,.61);
    if(tiles.length===1){tiles[0].markTrack(x,z,yaw,phase);return;}
    if(!tiles.length)return;
    const cs=Math.cos(yaw),sn=Math.sin(yaw),treadBar=.70+.22*Math.cos(phase*21);
    const stamp=(dx,dz)=>{
      const side=Math.abs(dx*sn+dz*cs),along=Math.abs(dx*cs-dz*sn);
      if(side>.32||along>.30)return 0;
      return THREE.MathUtils.clamp((.345-side)/.14,0,1)*THREE.MathUtils.clamp((.30-along)/.14,0,1)*treadBar;
    };
    const contact=this.brush(tiles,x,z,.61,stamp);
    let displaced=0;
    for(const v of contact.found){
      const fresh=Math.max(0,v.f-v.t.trackMarks[v.j]);
      const volume=fresh*(.016+.032*v.t.loose[v.j])*(v.g?.area||v.t.area);
      if(!volume)continue;
      const mark=ref=>{ref.t.trackMarks[ref.j]=Math.max(ref.t.trackMarks[ref.j],v.f*ref.w);};
      if(v.g)v.g.refs.forEach(mark);else v.t.trackMarks[v.j]=v.f;
      this.displace({total:v.f*(v.g?.area||v.t.area),found:[v]},-volume,0);displaced+=volume;
    }
    if(!displaced)return;
    const shoulder=this.brush(tiles,x,z,.64,(dx,dz)=>Math.abs(dx*cs-dz*sn)>.31?0:Math.max(0,1-Math.abs(Math.abs(dx*sn+dz*cs)-.41)/.15));
    this.displace(shoulder,displaced,0);
  }
  get dirty(){return this.tiles.some(t=>t.dirty);}
  get settling(){return this.edgeRelax.size>0||this.tiles.some(t=>t.settling);}
  relax(dt){
    let changed=false;for(const t of this.tiles)if(t.settling)changed=t.relax(dt)||changed;
    this.edgeClock+=dt;
    if(this.edgeClock<1/30||!this.edgeRelax.size)return changed;
    this.edgeClock=0;
    // Compare each common boundary with the next two interior rows. Their
    // differing support areas determine how far each surface moves under gravity.
    for(const g of [...this.edgeRelax]){
      this.edgeRelax.delete(g);
      for(const ref of g.refs){
        if(ref.w!==1)continue;
        const {t,i,k}=ref,di=i===0?1:i===t.nx-1?-1:0,dk=k===0?1:k===t.nz-1?-1:0;
        for(const n of [1,2]){
          const ni=i+n*di,nk=k+n*dk,j=ni+nk*t.nx;
          if(t.edgeNodes.has(j))continue;
          const diff=g.t.heights[g.j]-t.heights[j];
          const slope=1.40-.73*(diff>0?g.t.loose[g.j]:t.loose[j]);
          const excess=Math.abs(diff)-slope*Math.hypot(n*di*t.dx,n*dk*t.dz);
          if(excess<.002)continue;
          const volume=.5*excess*Math.sign(diff)/(1/g.area+1/t.area);
          this.displace({total:g.area,found:[{g,f:1}]},-volume,.78);
          this.displace({total:t.area,found:[{t,i:ni,k:nk,j,f:1}]},volume,.78);
          changed=true;
        }
      }
    }
    return changed;
  }
  flush(){let changed=false;for(const t of this.tiles)if(t.dirty)changed=t.flush()||changed;return changed;}
  reset(){this.edgeRelax.clear();this.edgeClock=0;for(const t of this.tiles)t.reset();}
}
