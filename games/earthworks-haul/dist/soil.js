// WorkSoil is the regular, metre-scale grid authored in Blender. Interior samples
// each represent dx*dz of plan area, so a change in height has a definite volume.
import * as THREE from 'three';

const clamp=THREE.MathUtils.clamp;
const saturate=x=>clamp(x,0,1);

function installSurfaceShader(mat, clay, gravel, mutable) {
  if(!mat.map)return;
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{
      earthClay:{value:clay?.map || mat.map},earthRock:{value:gravel?.map || mat.map},
      earthClayN:{value:clay?.normalMap || mat.normalMap || mat.map},
      earthRockN:{value:gravel?.normalMap || mat.normalMap || mat.map}
    });
    shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
      ${mutable?'attribute float soilDisturbance; attribute float haulSurface;':''} varying float soilFresh; varying float haulMix; varying vec3 earthPosition;`)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        soilFresh=${mutable?'soilDisturbance':'0.0'}; haulMix=${mutable?'haulSurface':'0.0'}; earthPosition=(modelMatrix*vec4(transformed,1.)).xyz;`);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      varying float soilFresh; varying float haulMix; varying vec3 earthPosition;
      uniform sampler2D earthClay; uniform sampler2D earthRock;
      uniform sampler2D earthClayN; uniform sampler2D earthRockN;
      float eh(vec2 p){vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
      float enoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(eh(i),eh(i+vec2(1,0)),f.x),mix(eh(i+vec2(0,1)),eh(i+1.),f.x),f.y);}
      // Barycentric blend of three translated and quarter-turned tiles. Derivatives
      // are transformed separately so the texture sampler never sees the tile seam.
      void triangleGrid(vec2 p,out vec3 weights,out vec2 a,out vec2 b,out vec2 c){
        vec2 q=vec2(p.x-p.y*.57735027,p.y*1.15470054);
        vec2 i=floor(q),f=fract(q);
        if(f.x+f.y<1.){a=i;b=i+vec2(1,0);c=i+vec2(0,1);weights=vec3(1.-f.x-f.y,f.x,f.y);}
        else{a=i+1.;b=i+vec2(0,1);c=i+vec2(1,0);weights=vec3(f.x+f.y-1.,1.-f.x,1.-f.y);}
        weights=weights*weights;weights/=dot(weights,vec3(1.));}
      mat2 turn(vec2 id){float n=floor(eh(id+19.)*4.)*1.57079633;float s=sin(n),c=cos(n);return mat2(c,s,-s,c);}
      vec3 tileColor(sampler2D tex,vec2 p,vec2 dx,vec2 dy,vec2 id){
        mat2 r=turn(id);vec2 off=vec2(eh(id+7.7),eh(id+32.1));
        return textureGrad(tex,r*p+off,r*dx,r*dy).rgb;}
      vec3 tileNormal(sampler2D tex,vec2 p,vec2 dx,vec2 dy,vec2 id){
        mat2 r=turn(id);vec3 n=tileColor(tex,p,dx,dy,id)*2.-1.;n.xy=transpose(r)*n.xy;return n;}
    `).replace('#include <map_fragment>',`
      vec2 earthUv=vMapUv;
      vec2 eDx=dFdx(earthUv),eDy=dFdy(earthUv);
      vec2 ta,tb,tc;vec3 tw;triangleGrid(earthUv*.87,tw,ta,tb,tc);
      vec3 dry=tileColor(map,earthUv,eDx,eDy,ta)*tw.x+
        tileColor(map,earthUv,eDx,eDy,tb)*tw.y+tileColor(map,earthUv,eDx,eDy,tc)*tw.z;
      vec2 site=earthPosition.xz;
      float macro=.58*enoise(site*.11+3.)+.29*enoise(site*.29)+.13*enoise(site*.75);
      float wet=smoothstep(.44,.76,macro);
      float rockPatch=.56*smoothstep(.42,.78,.63*enoise(site*.34+7.8)+.37*enoise(site*.92))* (1.-soilFresh*.85);
      vec2 rockUv=mat2(.871,.491,-.491,.871)*earthUv*1.17;
      vec3 rock=texture2D(earthRock,rockUv).rgb;
      vec2 clayUv=earthUv*1.22+vec2(earthPosition.y*.17,earthPosition.y*.38);
      vec3 clayColor=texture2D(earthClay,clayUv).rgb;
      float clayMix=clamp(.12*wet+soilFresh*.82,0.,.92);
      float road=haulMix*(1.-smoothstep(.08,.84,soilFresh));
      rockPatch=mix(rockPatch,.90,road);
      vec3 boundGravel=rock*vec3(.88,.92,.97);
      vec3 mixed=mix(mix(dry,mix(rock,boundGravel,road),rockPatch),clayColor,clayMix);
      mixed*=mix(vec3(1.07,1.045,1.015),vec3(.69,.68,.66),wet*.84);
      diffuseColor.rgb*=mixed;
    `).replace('#include <normal_fragment_maps>',`
      #ifdef USE_NORMALMAP_TANGENTSPACE
        vec3 dryN=tileNormal(normalMap,earthUv,eDx,eDy,ta)*tw.x+
          tileNormal(normalMap,earthUv,eDx,eDy,tb)*tw.y+tileNormal(normalMap,earthUv,eDx,eDy,tc)*tw.z;
        vec3 coarseN=texture2D(earthRockN,rockUv).xyz*2.-1.;
        coarseN.xy=mat2(.871,-.491,.491,.871)*coarseN.xy;
        vec3 clayN=texture2D(earthClayN,clayUv).xyz*2.-1.;
        vec3 mapN=normalize(mix(mix(dryN,coarseN,rockPatch),clayN,clayMix));
        mapN.xy*=normalScale;normal=normalize(tbn*mapN);
      #else
        #include <normal_fragment_maps>
      #endif
    `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      roughnessFactor=clamp(roughnessFactor-.18*wet-.095*soilFresh,.59,1.);`);
  };
  mat.customProgramCacheKey=()=> mutable?'worked-soil-triplanar-3':'yard-soil-triplanar-3';mat.needsUpdate=true;
}

export class WorkSurface {
  constructor(mesh) {
    this.mesh=mesh;
    mesh.geometry=mesh.geometry.clone();
    const geo=mesh.geometry, source=geo.getAttribute('position'), colors=geo.getAttribute('color_1')||geo.getAttribute('color');
    const vertices=new Float32Array(source.count*3), world=new Float32Array(vertices.length);
    const haul=new Float32Array(source.count);
    if(mesh.userData.haul_surface&&colors?.itemSize===4)for(let i=0;i<source.count;i++)haul[i]=1-colors.getW(i);
    geo.setAttribute('haulSurface',new THREE.BufferAttribute(haul,1));
    const p=new THREE.Vector3(), xs=new Set(), zs=new Set();
    mesh.updateWorldMatrix(true,false);
    for(let i=0;i<source.count;i++){
      p.fromBufferAttribute(source,i).toArray(vertices,i*3);
      mesh.localToWorld(p);
      p.x=Math.round(p.x*10000)/10000; p.z=Math.round(p.z*10000)/10000;
      xs.add(p.x);zs.add(p.z);p.toArray(world,i*3);
    }
    this.x=[...xs].sort((a,b)=>a-b); this.z=[...zs].sort((a,b)=>a-b);
    this.nx=this.x.length; this.nz=this.z.length;
    this.dx=(this.x.at(-1)-this.x[0])/(this.nx-1);
    this.dz=(this.z.at(-1)-this.z[0])/(this.nz-1);
    this.area=this.dx*this.dz;
    const size=this.nx*this.nz;
    this.heights=new Float64Array(size); this.loose=new Float32Array(size);
    this.trackMarks=new Float32Array(size);
    // A glTF exporter may split a logical grid vertex at an attribute seam.
    this.first=new Int32Array(size).fill(-1); this.next=new Int32Array(source.count);
    this.baseColor=new Float32Array(vertices.length);
    for(let i=0;i<source.count;i++){
      const ci=Math.round((world[i*3]-this.x[0])/this.dx), ck=Math.round((world[i*3+2]-this.z[0])/this.dz);
      const j=ck*this.nx+ci; this.next[i]=this.first[j];this.first[j]=i;
      this.heights[j]=world[i*3+1];
      this.baseColor.set(colors ? [colors.getX(i),colors.getY(i),colors.getZ(i)] : [1,1,1],i*3);
    }
    for(let k=0;k<this.nz;k++)for(let i=0;i<this.nx;i++){
      const x=this.x[i],z=this.z[k]; if(x< -10.4||x>1.55) continue;
      const centre=.18*Math.sin((x+1.5)*.46)-.16;
      const edge=saturate((.38-Math.abs(Math.abs(z-centre)-1.11))/.13);
      const fade=saturate((x+10.4)*1.3)*saturate((1.55-x)*2.2);
      this.trackMarks[k*this.nx+i]=edge*fade*(.50+.23*Math.cos(13.8*x+2.8*z));
    }
    this.initialMarks=this.trackMarks.slice(); this.base=this.heights.slice(); this.original=vertices.slice();
    const inverse=mesh.matrixWorld.clone().invert();
    this.localUp=new THREE.Vector3(0,1,0).applyMatrix4(inverse).sub(new THREE.Vector3().applyMatrix4(inverse));
    this.normalToLocal=new THREE.Matrix3().setFromMatrix4(mesh.matrixWorld).transpose();
    // The renderer updates a single VBO for all attributes of a changed vertex.
    // Consecutive runs of 32 source vertices usually cover just one strip of a tread.
    this.vertexBuffer=new THREE.InterleavedBuffer(new Float32Array(source.count*10),10).setUsage(THREE.DynamicDrawUsage);
    this.uploadBlocks=new Uint8Array(Math.ceil(source.count/32));this.blockLo=this.uploadBlocks.length;this.blockHi=-1;
    this.vertexBuffer.onUpload(()=>{
      this.vertexBuffer.clearUpdateRanges();
      this.uploadBlocks.fill(0,this.blockLo,this.blockHi+1);this.blockLo=this.uploadBlocks.length;this.blockHi=-1;
    });
    const attribute=(name,width,offset)=>{
      const a=new THREE.InterleavedBufferAttribute(this.vertexBuffer,width,offset);geo.setAttribute(name,a);return a;
    };
    this.position=attribute('position',3,0);this.normals=attribute('normal',3,3);
    this.color=attribute('color',3,6);this.disturbed=attribute('soilDisturbance',1,9);
    this.dirtyRowsLo=new Int32Array(this.nz).fill(this.nx);this.dirtyRowsHi=new Int32Array(this.nz).fill(-1);
    this.neighborSteps=[[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,1],[1,-1]]
      .map(([i,k])=>[i+k*this.nx,Math.hypot(i*this.dx,k*this.dz)]);
    this.relaxQueue=new Int32Array(2600);
    this.brushIndices=new Int32Array(256);this.brushWeights=new Float64Array(256);
    this.yardMaterial=mesh.material;
    mesh.material=mesh.material.clone();mesh.material.vertexColors=true;mesh.frustumCulled=true;
    this.stockpiles=[];this.pileMaterial=null;this.stockParent=null;
    this.unstable=new Set();this.relaxClock=0;this.bounds=null;this.normal=new THREE.Vector3();
    this.touch(0,0,this.nx-1,this.nz-1);this.flush();
    geo.computeBoundingSphere();this.restRadius=geo.boundingSphere.radius;this.upScale=this.localUp.length();this.maxOffset=0;
  }
  touch(i,k,i2=i,k2=k) {
    // Include the one-cell halo needed by central-difference surface normals.
    const i0=Math.max(0,i-1),i1=Math.min(this.nx-1,i2+1);
    for(let row=Math.max(0,k-1);row<=Math.min(this.nz-1,k2+1);row++){
      this.dirtyRowsLo[row]=Math.min(i0,this.dirtyRowsLo[row]);this.dirtyRowsHi[row]=Math.max(i1,this.dirtyRowsHi[row]);
    }
    if(!this.bounds) this.bounds=[i,k,i2,k2];
    else{const b=this.bounds;b[0]=Math.min(b[0],i);b[1]=Math.min(b[1],k);b[2]=Math.max(b[2],i2);b[3]=Math.max(b[3],k2);}
  }
  get dirty(){return !!this.bounds;}
  get settling(){return this.unstable.size>0;}
  contains(x,z,margin=0){return x>=this.x[0]+margin && x<=this.x.at(-1)-margin && z>=this.z[0]+margin && z<=this.z.at(-1)-margin;}
  enableStockpiles(scene,clay){
    this.stockParent=scene;
    let gravel;
    scene.traverse(o=>{
      if(!o.isMesh)return;
      const mats=Array.isArray(o.material)?o.material:[o.material];
      for(const mat of mats)if(mat.name?.startsWith('Stockpiled coarse aggregate'))gravel=mat;
    });
    installSurfaceShader(this.yardMaterial,clay,gravel,false);
    installSurfaceShader(this.mesh.material,clay,gravel,true);
    const source=this.mesh.material;
    this.pileMaterial=new THREE.MeshStandardMaterial({color:0xb69b80,map:source.map,normalMap:source.normalMap,roughness:.92,side:THREE.DoubleSide});
  }
  stockHeight(x,z){
    let h=0;
    for(const pile of this.stockpiles) {
      const d=Math.hypot(x-pile.x,z-pile.z);
      if(d<pile.r)h=Math.max(h,pile.h*(1-d/pile.r));
    }
    return h;
  }
  addStock(x,z,volume){
    if(!this.stockParent)return 0;
    let pile=this.stockpiles.find(p=>Math.hypot(x-p.x,z-p.z)<Math.max(.68,p.r*.95));
    if(!pile){
      const radials=26,rings=8,vertices=[],uv=[],tri=[];
      for(let j=0;j<=rings;j++)for(let i=0;i<=radials;i++){
        const a=i*2*Math.PI/radials,t=j/rings;
        const r=t*(1+.047*Math.sin(a*5+.9)+.031*Math.cos(a*9));
        vertices.push(r*Math.cos(a),1-t,r*Math.sin(a));uv.push(.5+.48*r*Math.cos(a),.5+.48*r*Math.sin(a));
        if(j<rings&&i<radials){const n=j*(radials+1)+i;tri.push(n,n+1,n+radials+1,n+1,n+radials+2,n+radials+1);}
      }
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(tri);g.computeVertexNormals();
      const mesh=new THREE.Mesh(g,this.pileMaterial);mesh.name='Discharged yard stockpile';mesh.castShadow=true;mesh.receiveShadow=true;
      this.stockParent.add(mesh);pile={x,z,r:0,h:0,volume:0,mesh};this.stockpiles.push(pile);
    }
    const old=pile.volume;pile.volume+=volume;
    pile.x=(pile.x*old+x*volume)/pile.volume;pile.z=(pile.z*old+z*volume)/pile.volume;
    pile.r=Math.cbrt(3*pile.volume/(Math.PI*.67));pile.h=.67*pile.r;
    pile.mesh.position.set(pile.x,.004,pile.z);pile.mesh.scale.set(pile.r,pile.h,pile.r);return volume;
  }
  sample(x,z) {
    if(!this.contains(x,z))return this.stockHeight(x,z);
    const fx=clamp((x-this.x[0])/this.dx,0,this.nx-1),fz=clamp((z-this.z[0])/this.dz,0,this.nz-1);
    const i=Math.min(Math.floor(fx),this.nx-2),k=Math.min(Math.floor(fz),this.nz-2),j=k*this.nx+i,h=this.heights;
    const t=fx-i,u=fz-k;
    const h0=(1-u)*(h[j]*(1-t)+h[j+1]*t)+u*(h[j+this.nx]*(1-t)+h[j+this.nx+1]*t);
    return this.stockpiles.length ? Math.max(h0,this.stockHeight(x,z)||-Infinity) : h0;
  }
  normalAt(x,z,out=new THREE.Vector3()) {
    return out.set((this.sample(x-this.dx,z)-this.sample(x+this.dx,z))/(2*this.dx),1,
      (this.sample(x,z-this.dz)-this.sample(x,z+this.dz))/(2*this.dz)).normalize();
  }
  hardness(x,z) {
    const i=clamp(Math.round((x-this.x[0])/this.dx),0,this.nx-1),k=clamp(Math.round((z-this.z[0])/this.dz),0,this.nz-1);
    const j=k*this.nx+i;
    return clamp(.85+.10*Math.sin(x*1.27+z*.31)+.08*Math.sin(z*1.08-x*.35)+Math.min(.35,Math.max(0,this.base[j]-this.heights[j])*.22)-this.loose[j]*.52,.30,1.5);
  }
  wake(i,k) {
    if(i<1||k<1||i>=this.nx-1||k>=this.nz-1)return;
    const j=k*this.nx+i;this.unstable.add(j);
    this.unstable.add(j-1);this.unstable.add(j+1);this.unstable.add(j-this.nx);this.unstable.add(j+this.nx);
  }
  ensureBrush(r){
    const n=Math.min(this.nx,2*r+1)*Math.min(this.nz,2*r+1);if(n<=this.brushIndices.length)return;
    this.brushIndices=new Int32Array(n);this.brushWeights=new Float64Array(n);
  }
  // The teeth cut a transverse band. No sample below the current failure wedge can enter the bucket.
  cut(x,z,lateralX,lateralZ,floor,halfLength,requested) {
    if(requested<=0 || !this.contains(x,z)) return 0;
    const ci=Math.round((x-this.x[0])/this.dx), ck=Math.round((z-this.z[0])/this.dz);
    const r=Math.ceil(Math.hypot(halfLength,.57)/Math.min(this.dx,this.dz))+1;
    this.ensureBrush(r);let available=0,n=0;
    for(let k=Math.max(1,ck-r);k<=Math.min(this.nz-2,ck+r);k++){
      for(let i=Math.max(1,ci-r);i<=Math.min(this.nx-2,ci+r);i++){
        const dx=this.x[i]-x,dz=this.z[k]-z, lateral=dx*lateralX+dz*lateralZ;
        const longitudinal=dx*lateralZ-dz*lateralX;
        if(Math.abs(lateral)>.57||Math.abs(longitudinal)>halfLength)continue;
        const j=k*this.nx+i;
        const edge=saturate((.57-Math.abs(lateral))/.13)*saturate((halfLength-Math.abs(longitudinal))/.16);
        // Five tooth grooves gradually blend into the continuous path of the cutting edge.
        const tooth=.017*Math.cos(lateral*2*Math.PI/.19);
        const limit=Math.max(this.base[j]-2.35,floor+tooth+.13*Math.abs(longitudinal));
        const v=Math.max(0,this.heights[j]-limit)*edge*this.area;
        if(v>1e-9){this.brushIndices[n]=j;this.brushWeights[n++]=v;available+=v;}
      }
    }
    const ratio=available>0 ? Math.min(1,requested/available) : 0;
    for(let p=0;p<n;p++){
      const j=this.brushIndices[p],i=j%this.nx,k=(j-i)/this.nx,v=this.brushWeights[p];
      this.heights[j]-=v*ratio/this.area;this.loose[j]=Math.max(.36,this.loose[j]*.9);
      this.touch(i,k);this.wake(i,k);
    }
    return available*ratio;
  }
  deposit(x,z,volume,radius=.19) {
    if(volume<=0)return 0;
    if(!this.contains(x,z))return this.addStock(x,z,volume);
    const ci=clamp(Math.round((x-this.x[0])/this.dx),1,this.nx-2),ck=clamp(Math.round((z-this.z[0])/this.dz),1,this.nz-2);
    x=clamp(x,this.x[1],this.x.at(-2));z=clamp(z,this.z[1],this.z.at(-2));
    radius=Math.max(radius,this.dx*1.55,this.dz*1.55);
    const r=Math.ceil(radius/Math.min(this.dx,this.dz));this.ensureBrush(r);
    let sum=0,n=0;
    for(let k=Math.max(1,ck-r);k<=Math.min(this.nz-2,ck+r);k++)for(let i=Math.max(1,ci-r);i<=Math.min(this.nx-2,ci+r);i++){
      const f=1-((this.x[i]-x)**2+(this.z[k]-z)**2)/(radius**2);
      if(f<=0)continue;const w=f*f;this.brushIndices[n]=k*this.nx+i;this.brushWeights[n++]=w;sum+=w;
    }
    for(let p=0;p<n;p++){
      const j=this.brushIndices[p],i=j%this.nx,k=(j-i)/this.nx,w=this.brushWeights[p];
      this.heights[j]+=volume*w/(sum*this.area);this.loose[j]=1;
      this.touch(i,k);this.wake(i,k);
    }
    return sum?volume:0;
  }
  relax(dt) {
    this.relaxClock+=dt;
    if(this.relaxClock<1/30||!this.unstable.size)return false;
    this.relaxClock=0;
    let count=0;
    for(const j of this.unstable){this.relaxQueue[count++]=j;if(count===this.relaxQueue.length)break;}
    let changed=false;
    for(let item=0;item<count;item++){
      const j=this.relaxQueue[item];
      this.unstable.delete(j);
      const i=j%this.nx,k=(j-i)/this.nx;
      if(i<2||i>this.nx-3||k<2||k>this.nz-3)continue;
      let excess=.002, neighbour=-1;
      const tanAngle=1.40-.73*this.loose[j];
      for(const [offset,distance] of this.neighborSteps){
        const other=j+offset;
        const slope=this.heights[j]-this.heights[other]-distance*tanAngle;
        if(slope>excess){excess=slope;neighbour=other;}
      }
      if(neighbour<0)continue;
      const slide=excess*.39, ni=neighbour%this.nx,nk=(neighbour-ni)/this.nx;
      this.heights[j]-=slide;this.heights[neighbour]+=slide;
      this.loose[neighbour]=Math.max(.78,this.loose[neighbour]);
      this.touch(i,k);this.touch(ni,nk);this.wake(i,k);this.wake(ni,nk);changed=true;
    }
    return changed;
  }
  markTrack(x,z,heading,phase) {
    if(!this.contains(x,z,.56))return;
    const ci=Math.round((x-this.x[0])/this.dx), ck=Math.round((z-this.z[0])/this.dz);
    const cs=Math.cos(heading),sn=Math.sin(heading),r=Math.ceil(.61/Math.min(this.dx,this.dz));
    const rim=[];let loaded=0,weight=0;const treadBar=.70+.22*Math.cos(phase*21);
    for(let k=Math.max(1,ck-r);k<=Math.min(this.nz-2,ck+r);k++)for(let i=Math.max(1,ci-r);i<=Math.min(this.nx-2,ci+r);i++){
      const dx=this.x[i]-x,dz=this.z[k]-z,side=Math.abs(dx*sn+dz*cs),along=Math.abs(dx*cs-dz*sn);
      if(along>.30||side>.51)continue;
      const j=k*this.nx+i;
      if(side>.32){const w=saturate(1-Math.abs(side-.40)/.11); if(w>0){rim.push([i,k,j,w]);weight+=w;} continue;}
      const stamp=saturate((.345-side)/.14)*saturate((.30-along)/.14)*treadBar;
      const fresh=Math.max(0,stamp-this.trackMarks[j]);
      if(!fresh)continue;
      this.trackMarks[j]=stamp;
      const compression=fresh*(.016+.032*this.loose[j]); this.heights[j]-=compression;loaded+=compression;
      this.touch(i,k);
    }
    if(loaded>0&&weight>0)for(const [i,k,j,w] of rim){this.heights[j]+=loaded*w/weight;this.touch(i,k);}
  }
  reset(){
    for(const p of this.stockpiles){p.mesh.removeFromParent();p.mesh.geometry.dispose();}
    this.stockpiles.length=0;this.heights.set(this.base);this.trackMarks.set(this.initialMarks);this.loose.fill(0);this.unstable.clear();
    this.relaxClock=0;this.touch(0,0,this.nx-1,this.nz-1);this.flush();
  }
  flush(){
    if(!this.bounds)return false;
    const b=this.bounds,buffer=this.vertexBuffer.array;
    let displacement=this.maxOffset||0;
    for(let k=Math.max(0,b[1]-1);k<=Math.min(this.nz-1,b[3]+1);k++){
      const rowEnd=this.dirtyRowsHi[k],rowStart=this.dirtyRowsLo[k];
      this.dirtyRowsLo[k]=this.nx;this.dirtyRowsHi[k]=-1;
      for(let i=rowStart;i<=rowEnd;i++){
        const j=k*this.nx+i,d=this.heights[j]-this.base[j],loose=this.loose[j];
        displacement=Math.max(displacement,Math.abs(d));
        const w=Math.min(i+1,this.nx-1),e=Math.max(i-1,0),s=Math.min(k+1,this.nz-1),q=Math.max(k-1,0);
        const normal=this.normal.set((this.heights[k*this.nx+e]-this.heights[k*this.nx+w])/((w-e)*this.dx),1,
          (this.heights[q*this.nx+i]-this.heights[s*this.nx+i])/((s-q)*this.dz)).applyMatrix3(this.normalToLocal).normalize();
        const fresh=saturate(Math.max(Math.abs(d)*2,loose*.83)), cut=saturate(-d*2.7);
        const dark=(1-.28*cut-.13*loose)*(1-.33*this.trackMarks[j]*Math.max(0,1-Math.abs(d)*5));
        const stratum=1-cut*.055*(1+Math.sin(d*19+this.x[i]*.7+this.z[k]*.4));
        for(let v=this.first[j];v>=0;v=this.next[v]){
          const h=v*3,t=v*10,block=v>>5;
          buffer[t]=this.original[h]+this.localUp.x*d;buffer[t+1]=this.original[h+1]+this.localUp.y*d;buffer[t+2]=this.original[h+2]+this.localUp.z*d;
          buffer[t+3]=normal.x;buffer[t+4]=normal.y;buffer[t+5]=normal.z;
          buffer[t+6]=this.baseColor[h]*dark*stratum;buffer[t+7]=this.baseColor[h+1]*dark*stratum*(1-.068*fresh);buffer[t+8]=this.baseColor[h+2]*dark*(1-.13*fresh);
          buffer[t+9]=fresh;this.uploadBlocks[block]=1;
          this.blockLo=Math.min(this.blockLo,block);this.blockHi=Math.max(this.blockHi,block);
        }
      }
    }
    // Keep pending blocks until WebGL acknowledges the upload. Several physics
    // steps, or a culled tile, can accumulate changes before the next draw.
    this.vertexBuffer.clearUpdateRanges();
    for(let block=this.blockLo;block<=this.blockHi;block++){
      if(!this.uploadBlocks[block])continue;
      const first=block;
      while(block<this.blockHi&&this.uploadBlocks[block+1])block++;
      const start=first*320,end=Math.min((block+1)*320,buffer.length);
      this.vertexBuffer.addUpdateRange(start,end-start);
    }
    this.vertexBuffer.needsUpdate=true;
    if(this.restRadius!==undefined&&displacement>this.maxOffset){
      this.maxOffset=displacement;this.mesh.geometry.boundingSphere.radius=this.restRadius+displacement*this.upScale;
    }
    this.bounds=null;return true;
  }
}
