import * as THREE from 'three';

const TAU = Math.PI * 2;
const asset = name => new URL(`../assets/forest-${name}.webp`, import.meta.url).href;
const clamp = THREE.MathUtils.clamp;
function smooth(lo, hi, v) { const t = clamp((v - lo) / (hi - lo), 0, 1); return t*t*(3-2*t); }
function randomSource(s) { return () => { s = (Math.imul(s,1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
function roadX(z) { return 1.4*Math.sin(z*.095) + .78*Math.sin(z*.056+.3) - 5.2*Math.exp(-((z-7)**2)/152); }
function height(x,z) {
  const side = Math.abs(x - roadX(z));
  const verge = smooth(5,21,side);
  const distant = smooth(22,67,side);
  const base = -.04*z + .35*Math.sin(z*.082) + .13*Math.sin(z*.18+.2);
  const humps = .62*Math.sin(.12*x+.035*z) + .38*Math.cos(.15*z-.07*x) + .23*Math.sin(.37*x+.23*z);
  const flank = (5.7 + 3.7*Math.sin(z*.055 + (x>0?0:2)) + 1.9*Math.cos(x*.066+.05*z))*distant;
  const track = Math.exp(-Math.pow((side-1.38)/.33,2)) * .07;
  return base + verge*humps + flank - track;
}

function terrain(scene, tex) {
  const g = new THREE.PlaneGeometry(176,196,176,196);
  g.rotateX(-Math.PI/2); g.translate(0,0,16);
  const pos=g.attributes.position;
  for(let i=0;i<pos.count;i++) pos.setY(i,height(pos.getX(i),pos.getZ(i)));
  g.computeVertexNormals();
  const ground=new THREE.MeshStandardMaterial({map:tex.soil,normalMap:tex.normal,normalScale:new THREE.Vector2(.37,.37),roughness:1});
  ground.onBeforeCompile = shader => {
    shader.uniforms.landLitter={value:tex.litter}; shader.uniforms.landGravel={value:tex.gravel};
    shader.vertexShader=shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 landXZ;').replace('#include <begin_vertex>','#include <begin_vertex>\nlandXZ=position.xz;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 landXZ;
      uniform sampler2D landLitter;
      uniform sampler2D landGravel;
      float rnd(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float noise2(vec2 p) { vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(rnd(i),rnd(i+vec2(1,0)),f.x),mix(rnd(i+vec2(0,1)),rnd(i+1.),f.x),f.y); }
    `).replace('#include <map_fragment>', `
      vec2 p=landXZ;
      float n=noise2(p*.18)*.60+noise2(p*.72)*.29+noise2(p*2.9)*.11;
      float mid=1.4*sin(p.y*.095)+.78*sin(p.y*.056+.3)-5.2*exp(-(p.y-7.)*(p.y-7.)/152.);
      float d=abs(p.x-mid);
      float landing=(1.-smoothstep(5.5,9.0,abs(p.x-1.)))*(1.-smoothstep(4.5,8.0,abs(p.y-38.)));
      float lane=max(1.-smoothstep(2.25+n*.8,3.75+n*1.2,d),landing);
      float rut=(1.-smoothstep(.12,.48,abs(d-1.38+(n-.5)*.23)))*(1.-landing*.7);
      vec3 soilA=texture2D(map,p*.31).rgb;
      vec3 soilB=texture2D(map,mat2(.69,-.73,.73,.69)*p*.17+17.).rgb;
      vec3 soil=mix(soilA,soilB,.36)*1.58;
      vec3 leaves=texture2D(landLitter,mat2(.97,-.24,.24,.97)*p*.43).rgb;
      vec3 gravel=texture2D(landGravel,p*.39).rgb;
      float litterPatch=smoothstep(.33,.70,n+sin(p.y*.28+p.x*.16)*.09);
      vec3 verge=mix(soil,mix(leaves*vec3(.80,.81,.60),soil,.35),litterPatch*.72);
      verge*=mix(vec3(.76,.91,.57),vec3(1.07,1.,.93),smoothstep(.28,.73,n));
      vec3 track=mix(soil,gravel*vec3(.89,.78,.65),.18+.24*n);
      track*=1.-rut*.34;
      vec3 albedo=mix(verge,track,lane)*(.77+.39*n);
      diffuseColor.rgb *= albedo;
    `).replace('#include <normal_fragment_maps>',`{
      vec2 coord=landXZ*.35; vec3 mapN=texture2D(normalMap,coord).xyz*2.-1.; mapN.xy*=normalScale;
      mat3 landTBN=getTangentFrame(-vViewPosition,normal,coord); normal=normalize(landTBN*mapN);
    }`);
  };
  const bed = new THREE.Mesh(g,ground); bed.receiveShadow=true; scene.add(bed);
}

function buffer(store, normals=false) {
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(store.pos,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(store.uv,2));
  if(store.col.length) g.setAttribute('color',new THREE.Float32BufferAttribute(store.col,3));
  g.setIndex(store.idx); if(normals)g.setAttribute('normal',new THREE.Float32BufferAttribute(store.norm,3));else g.computeVertexNormals();g.computeBoundingSphere(); return g;
}
function data() {return {pos:[],uv:[],col:[],norm:[],idx:[]};}
function branchWood(arr, from, to, r0, r1, radial=5, tint=.83) {
  const single=new THREE.Vector3().subVectors(to,from),len=single.length(); single.normalize();
  const u=new THREE.Vector3().crossVectors(single, Math.abs(single.y)>.94?new THREE.Vector3(1,0,0):new THREE.Vector3(0,1,0)).normalize();
  const v=new THREE.Vector3().crossVectors(single,u);
  const off=arr.pos.length/3;
  for(let j=0;j<2;j++)for(let i=0;i<=radial;i++) {
    const phi=TAU*i/radial, a=Math.cos(phi),b=Math.sin(phi),pt=j?to:from,r=j?r1:r0;
    arr.pos.push(pt.x+r*(a*u.x+b*v.x),pt.y+r*(a*u.y+b*v.y),pt.z+r*(a*u.z+b*v.z));
    arr.norm.push(a*u.x+b*v.x,a*u.y+b*v.y,a*u.z+b*v.z);
    arr.uv.push(i/radial*1.25,(j?to.y:from.y)/1.7+j*len*.15);arr.col.push(tint,tint*.96,tint*.89);
    if(j&&i){const k=off+i;arr.idx.push(k-1,k,k+radial+1,k-1,k+radial+1,k+radial);}
  }
}
function makeSpruce(seed) {
  const rn=randomSource(seed), wood=data(),green=data(), ht=17.2;
  const lower=5.15+rn()*1.95, spread=2.3+rn()*.65, center=y=>new THREE.Vector3(Math.sin(y*.15)*.075,y, Math.sin(y*.22)*.06);
  for(let t=0;t<8;t++) {
    const f=t/8,e=(t+1)/8;
    branchWood(wood,center(f*ht),center(e*ht),.28*(1-f)**.82+(t===0?.045:0),Math.max(.008,.28*(1-e)**.82),12,.87+f*.12);
  }
  for(let n=0;n<6;n++) {
    const a=rn()*TAU,len=.36+rn()*.33;branchWood(wood,new THREE.Vector3(0,.09,0),new THREE.Vector3(Math.sin(a)*len,-.025,Math.cos(a)*len),.13,.019,6,.84);
  }
  for(let n=0;n<20;n++) {
    const y=.8+rn()*Math.min(lower+1,7.6),a=rn()*TAU,l=.13+rn()**1.5*.84;
    const end=new THREE.Vector3(Math.sin(a)*l,y+.04+rn()*.44,Math.cos(a)*l);branchWood(wood,center(y),end,.018+rn()*.025,.006,4,.70);
    if(l>.6){const p=center(y).lerp(end,.55);branchWood(wood,p,end.clone().add(new THREE.Vector3(.19,.17,-.16)),.014,.004,3,.72);}
  }
  for(let level=0;level<26;level++){
    const f=level/26, y=lower+(ht-lower-.22)*f;const count=level<4?5:Math.round(6.3-f*1.7); const start=rn()*TAU;
    for(let n=0;n<count;n++) {
      const a=start+TAU*n/count+(rn()-.5)*.38, l=spread*(1-f)**.76*(.69+rn()*.44), yy=y+(rn()-.5)*.35;
      const radial=new THREE.Vector3(Math.sin(a),0,Math.cos(a));const across=new THREE.Vector3(Math.cos(a),0,-Math.sin(a));
      const end=center(yy).addScaledVector(radial,l*.64);end.y-=l*.27*(1-f*.45);if(level%2===0)branchWood(wood,center(yy),end,.029*(1-f)+.004,.005,4,.80);
      const off=green.pos.length/3; const shade=.82+.24*f+rn()*.13; const droop=(.28+rn()*.27)*(1-f*.47);
      for(let s=0;s<=4;s++) {
        const t=s/4, w=l*(.065+Math.sin(t*Math.PI*.96)**.63*.32)*(1-.29*t);
        for(let k=-1;k<=1;k++){
          const p=center(yy).addScaledVector(radial,.035+l*t).addScaledVector(across,k*w);
          p.y+=l*(-droop*Math.sin(t*2.25)+.14*t)-Math.abs(k)*w*.68;
          green.pos.push(p.x,p.y,p.z);green.uv.push(t,(k+1)/2);const brightness=shade*(.74+.26*t)*(1-.035*Math.abs(k));green.col.push(brightness*.97,brightness*1.06,brightness*1.03);
          green.norm.push(radial.x*.28, .94,radial.z*.28);
          if(s&&k>-1){const i=off+s*3+k+1;green.idx.push(i-4,i-1,i,i-4,i,i-3);}
        }
      }
    }
  }
  // Smaller pendent sprays attached to the main boughs break up their profile at shallow viewing angles.
  const limbCount=green.pos.length/45;
  for(let j=0;j<limbCount;j++) {
    if(j%2===1&&rn()>.63)continue;
    const b=j*45,ex=green.pos[b+39],ez=green.pos[b+41];const len=Math.hypot(ex,ez),a=Math.atan2(ex,ez);
    if(len<.40)continue;
    for(const k of [-1,1]){
      const p0=new THREE.Vector3(green.pos[b+21],green.pos[b+22],green.pos[b+23]);
      const phi=a+k*(.55+rn()*.25),dir=new THREE.Vector3(Math.sin(phi),0,Math.cos(phi)),side=new THREE.Vector3(Math.cos(phi),0,-Math.sin(phi));
      const l=len*(.41+rn()*.19),off=green.pos.length/3,tilt=.29+rn()*.49;
      for(let q=0;q<=3;q++)for(let t=-1;t<=1;t++) {
        const f=q/3,w=l*(.10+Math.sin(f*Math.PI*.97)*.19); const p=p0.clone().addScaledVector(dir,l*f).addScaledVector(side,w*t);
        p.y-=l*(Math.sin(f*2)*tilt+.04*f)+w*Math.abs(t)*.37;
        green.pos.push(p.x,p.y,p.z);green.norm.push(dir.x*.4,.84,dir.z*.4);green.uv.push(f,(t+1)/2);green.col.push(.89,.98,.86);
        if(q&&t>-1){const m=off+q*3+t+1;green.idx.push(m-4,m-1,m,m-4,m,m-3);}
      }
    }
  }
  return [buffer(wood,true),buffer(green,true)];
}

function makePaint() {
  const c=document.createElement('canvas');c.width=192;c.height=64;const ctx=c.getContext('2d'),rn=randomSource(47);
  ctx.fillStyle='#ef8538';ctx.beginPath();ctx.moveTo(0,13);for(let i=0;i<=192;i+=4)ctx.lineTo(i,10+rn()*11);for(let i=192;i>=0;i-=4)ctx.lineTo(i,43+rn()*12);ctx.closePath();ctx.fill();
  ctx.globalCompositeOperation='destination-out';for(let i=0;i<200;i++){ctx.globalAlpha=.15+rn()*.7;ctx.fillRect(rn()*192,rn()*64,1+rn()*2,2+rn()*6);}
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return new THREE.MeshStandardMaterial({map:t,transparent:true,depthWrite:false,roughness:1,polygonOffset:true,polygonOffsetFactor:-1});
}
function instanced(scene,geo,material,entries,cast=false,receive=true) {
  if(!entries.length)return;const mesh=new THREE.InstancedMesh(geo,material,entries.length);mesh.castShadow=cast;mesh.receiveShadow=receive;
  const tag=new THREE.Object3D();entries.forEach(([x,y,z,sx,sy,sz,yaw=0,tint=null],i)=>{tag.position.set(x,y,z);tag.rotation.set(0,yaw,0);tag.scale.set(sx,sy,sz);tag.updateMatrix();mesh.setMatrixAt(i,tag.matrix);if(tint)mesh.setColorAt(i,tint);});mesh.computeBoundingSphere(); scene.add(mesh);return mesh;
}

const marked=[[2,7,17.2,.28],[6.7,4,16.4,.30],[7.8,11.7,18,.31],[12.1,6,19.3,.33],[-8.2,11.2,15.8,.25],[8.4,18,17.7,.30],[-8.9,18.6,19.4,.34],[12.9,22.3,16,.26],[-9.6,-3.8,18.3,.28],[8.4,-5.7,17,.27]];
function openZone(x,z,margin=0) {
  return Math.abs(x-roadX(z))<4.4+margin || (Math.abs(x-1)<12.5+margin && z>-9-margin && z<17+margin) || (Math.abs(x)<10+margin && z>29-margin && z<47+margin);
}
function vegetation(scene,tex,rn,obstacles) {
  const bark=new THREE.MeshStandardMaterial({map:tex.bark,vertexColors:true,roughness:1});
  const leaf=new THREE.MeshLambertMaterial({map:tex.bough,alphaTest:.28,side:THREE.DoubleSide,vertexColors:true});leaf.shadowSide=THREE.DoubleSide;
  const templates=[makeSpruce(544),makeSpruce(106),makeSpruce(880)];
  const paint=makePaint(),paintGeo=new THREE.CylinderGeometry(.27,.28,.39,24,1,true),trees=[];
  marked.forEach(([x,z,h,rad],i)=>{
    const root=new THREE.Group();root.position.set(x,height(x,z),z);root.name='林班标记木 '+(i+1);
    const tree=new THREE.Group();tree.rotation.y=rn()*TAU; tree.scale.set(rad/.28,h/17.2,rad/.28);root.add(tree);
    templates[i%3].forEach((g,j)=>{const m=new THREE.Mesh(g,j?leaf:bark);m.castShadow=true;m.receiveShadow=!j;tree.add(m);});
    const ring=new THREE.Mesh(paintGeo,paint);ring.position.copy(new THREE.Vector3(.013,1.55,.02));tree.add(ring);scene.add(root);
    trees.push({id:'P'+String(i+1).padStart(2,'0'),root,height:h,radius:rad});
  });
  const close=[[],[],[]],far=[[],[],[]];
  // A broken, naturally spaced edge leaves windows into the distant valley from the trail.
  for(let z=-70;z<102;z+=5.6) for(let x=-76;x<78;x+=5.6) {
    const xx=x+(rn()-.5)*4.7,zz=z+(rn()-.5)*4.7; if(openZone(xx,zz,1)||marked.some(([a,b])=>Math.hypot(a-xx,b-zz)<3))continue;
    const near=Math.abs(xx)<16&&zz>-12&&zz<33; const stand=rn(); if(stand<(near?.40:.30))continue;
    const corridor=zz>42&&Math.abs(xx)<8+Math.min(22,(zz-42)*.31);if(corridor&&rn()<.84)continue;
    const tc=Math.floor(rn()*3),h=near?12+rn()*10:9+rn()*12.5,width=.42+rn()*.10;
    if(near) {const scale=h/17.2,wd=scale*(.76+rn()*.27);close[tc].push([xx,height(xx,zz),zz,wd,scale,wd,rn()*TAU]);obstacles.push({x:xx,z:zz,radius:.28*wd});}
    else {const mult=1.00+rn()*.14;const color=new THREE.Color(mult*(.94+rn()*.07),mult*(.99+rn()*.03),mult*(.87+rn()*.1));
      far[tc].push([xx,height(xx,zz)-.08,zz,h*width,h,h*width,0,color]); if(Math.abs(xx)<56&&zz>-33&&zz<70)obstacles.push({x:xx,z:zz,radius:h*.017});}
  }
  // Young growth closes the distant end of the haul road beyond the operating area.
  for(let n=0;n<45;n++) {
    const x=(rn()-.5)*75,z=97+rn()*12,h=6+rn()*8,ty=Math.floor(rn()*3);
    far[ty].push([x,height(x,z)-.1,z,h*.44,h,h*.44,0,new THREE.Color(.98,1.04,.91)]);
  }
  close.forEach((entries,i)=>templates[i].forEach((g,j)=>instanced(scene,g,j?leaf:bark,entries,true,!j)));
  const quad=new THREE.PlaneGeometry(1,1);quad.translate(0,.5,0);
  // The distant treeline uses cylindrical impostors so its twigs stay fine without rendering millions of needles.
  far.forEach((entries,i)=>{
    const m=new THREE.MeshBasicMaterial({map:tex.silhouettes[i],alphaTest:.34,side:THREE.DoubleSide,color:0xffffff});
    m.onBeforeCompile=shader=>{shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>', `
      vec4 origin=modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
      vec2 dir=normalize(cameraPosition.xz-origin.xz);
      vec3 right=vec3(dir.y,0.,-dir.x);
      vec3 wp=origin.xyz+right*position.x*length(instanceMatrix[0].xyz)+vec3(0.,position.y*length(instanceMatrix[1].xyz),0.);
      vec4 mvPosition=viewMatrix*vec4(wp,1.); gl_Position=projectionMatrix*mvPosition;
    `);};instanced(scene,quad,m,entries,false,false);
  });
  return trees;
}

function groundCover(scene,tex,rn,obstacles) {
  const fernData=data();
  for(let k=0;k<9;k++){
    const a=TAU*k/9+(rn()-.5)*.5,len=.49+rn()*.37,spread= .22+rn()*.33;
    const start=fernData.pos.length/3;
    for(let i=0;i<=4;i++)for(let s=0;s<=1;s++){
      const t=i/4,w=.079*Math.sin(t*Math.PI)**.64+.009,r=spread*t*t, v=(s-.5)*2*w;
      fernData.pos.push(Math.sin(a)*r+Math.cos(a)*v,len*(.75*t+.5*Math.sin(t*Math.PI)),Math.cos(a)*r-Math.sin(a)*v);fernData.uv.push(s,t);
      fernData.norm.push(Math.sin(a)*.45,.86,Math.cos(a)*.45);
      if(s&&i){const j=start+i*2+s;fernData.idx.push(j-3,j-2,j,j-3,j,j-1);}
    }
  }
  const ferns=[],grass=[],stones=[],smallStones=[];
  for(let n=0;n<2650;n++) {
    const x=(rn()-.5)*110,z=rn()*134-47;
    const roadGap=Math.abs(x-roadX(z)),court=Math.abs(x-1)<8 && Math.abs(z-38)<7;
    if(roadGap<3.7||court)continue;
    const v=rn(),s=.44+rn()*1.2,thinSpace=openZone(x,z);
    if(v<.23 && (!thinSpace||rn()<.17))ferns.push([x,height(x,z),z,s,s,s,rn()*TAU,new THREE.Color(.77+rn()*.2,.88+rn()*.2,.69+rn()*.14)]);
    else if(v<.86&&(!thinSpace||rn()<.28)) grass.push([x,height(x,z)-.018,z,s,s,s,rn()*TAU,new THREE.Color(.9+rn()*.25,.8+rn()*.28,.69+rn()*.16)]);
    else if(v>.96&&!thinSpace){const ss=(rn()**2)*1.0+.12; stones.push([x,height(x,z)-ss*.1,z,ss,ss*(.48+rn()*.36),ss*(.59+rn()*.58),rn()*TAU,new THREE.Color(.72+rn()*.25,.75+rn()*.18,.68+rn()*.19)]);if(ss>.65)obstacles.push({x,z,radius:ss*.7});}
  }
  for(let n=0;n<510;n++){const z=rn()*85-20,x=roadX(z)+(rn()-.5)*7.9;const s=.026+rn()**2*.085;smallStones.push([x,height(x,z)-s*.1,z,s,s*.47,s*(.6+rn()*.6),rn()*TAU,new THREE.Color(.74+rn()*.2,.71+rn()*.2,.69+rn()*.15)]);}
  instanced(scene,buffer(fernData,true),new THREE.MeshLambertMaterial({map:tex.fern,alphaTest:.25,side:THREE.DoubleSide}),ferns,false,true);
  const blade=data();
  for(let i=0;i<30;i++){
    const x=(rn()-.5)*.53,z=(rn()-.5)*.53,a=rn()*TAU,h=.17+rn()**1.3*.40,w=.009+rn()*.012,lean=.13*rn(); const o=blade.pos.length/3;
    const vx=Math.cos(a)*w,vz=Math.sin(a)*w,tx=Math.sin(a)*lean,tz=-Math.cos(a)*lean;blade.pos.push(x-vx,0,z-vz,x+vx,0,z+vz,x+vx*.6+tx*.4,h*.62,z+vz*.6+tz*.4,x-vx*.6+tx*.4,h*.62,z-vz*.6+tz*.4,x+tx,h,z+tz);
    blade.uv.push(0,0,1,0,1,.5,0,.5,.5,1);blade.idx.push(o,o+1,o+2,o,o+2,o+3,o+3,o+2,o+4);
    for(let j=0;j<5;j++){const v=j<2?.39:j===4?.82:.63;blade.col.push(v*.81,v,v*.52);blade.norm.push(0,.95,.10);}
  }
  instanced(scene,buffer(blade,true),new THREE.MeshLambertMaterial({color:0x9b9768,vertexColors:true,side:THREE.DoubleSide}),grass,false,true);
  const rockGeo=new THREE.IcosahedronGeometry(1,1);const rp=rockGeo.attributes.position;
  for(let i=0;i<rp.count;i++){const x=rp.getX(i),y=rp.getY(i),z=rp.getZ(i);const w=.94+.12*Math.sin(x*7.3+y*1.7)*Math.cos(z*4.8+y*6.1);rp.setXYZ(i,x*w,y*w,z*w);}rockGeo.computeVertexNormals();
  const rock=new THREE.MeshStandardMaterial({color:0x949288,roughness:1});instanced(scene,rockGeo,rock,stones,true,true);instanced(scene,new THREE.IcosahedronGeometry(1,0),rock,smallStones,false,true);
}
function signTexture(top,bottom) {
  const c=document.createElement('canvas');c.width=512;c.height=160;const ctx=c.getContext('2d');ctx.fillStyle='#252d27';ctx.fillRect(0,0,512,160);ctx.fillStyle='#c8d1ac';ctx.fillRect(9,10,494,4);ctx.fillRect(9,147,494,3);
  ctx.textAlign='center';ctx.fillStyle='#f1eacd';ctx.font='600 60px sans-serif';ctx.fillText(top,256,88);ctx.fillStyle='#bec3aa';ctx.font='500 22px sans-serif';ctx.fillText(bottom,256,124);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t;
}
function depotScenery(scene,tex,rn,obstacles) {
  const mat=(color)=>new THREE.MeshStandardMaterial({color,roughness:.92});
  const wood=mat(0x795538), timber=mat(0xa98459),steel=mat(0x3b4646), concrete=mat(0x77786c), roof=mat(0x526559),trims=mat(0xc8bb93),windowMat=mat(0x365354),mark=mat(0xd4ae5c);
  const cube=new THREE.BoxGeometry(1,1,1), group=new THREE.Group();scene.add(group);
  function box(x,y,z,w,h,d,m,rz=0){const obj=new THREE.Mesh(cube,m);obj.position.set(x,y,z);obj.scale.set(w,h,d);obj.rotation.z=rz;obj.castShadow=true;obj.receiveShadow=true;group.add(obj);return obj;}
  // Sloped tin roof and the boarded dispatcher cabin anchor the landing at the bend in the road.
  const cx=-10.8,cz=35.2,base=height(cx,cz);box(cx,base+.10,cz,5.1,.35,3.7,concrete);
  box(cx,base+1.42,cz,4.8,2.6,3.36,wood);box(cx,base+2.93,cz,5.42,.20,3.95,roof,-.095);
  for(let i=-11;i<=11;i++) box(cx+i*.205,base+1.42,cz-1.69,.022,2.56,.026,timber);
  box(cx+.6,base+1.05,cz-1.73,.87,2.08,.09,roof);box(cx+.57,base+1.51,cz-1.79,.58,.63,.04,windowMat);
  box(cx-1.09,base+1.6,cz-1.755,1.65,1.03,.09,trims);box(cx-1.09,base+1.6,cz-1.81,1.52,.90,.07,windowMat);box(cx-1.09,base+1.6,cz-1.86,.038,.91,.04,trims);
  box(cx,base+2.67,cz-1.82,4.97,.11,.11,trims);box(cx+2.43,base+1.5,cz, .07,.88,1.49,trims);box(cx+2.48,base+1.5,cz,.05,.75,1.35,windowMat);
  obstacles.push({x:cx,z:cz,radius:2.55});
  const cylinder=new THREE.CylinderGeometry(1,1,1,9);
  const barkMat=new THREE.MeshStandardMaterial({map:tex.bark,color:0xaa9273,roughness:1});
  const stem=(x,y,z,r,h,lying=false)=>{const m=new THREE.Mesh(cylinder,barkMat);m.position.set(x,y,z);m.scale.set(r,h,r);if(lying)m.rotation.x=Math.PI/2;m.castShadow=true;m.receiveShadow=true;group.add(m);return m;};
  // A small, existing stack sits outside the receiving bay, making delivered logs easy to identify.
  const stackX=8.5,stackZ=40,stackGround=height(stackX,stackZ);
  const ends=[];for(let row=0;row<3;row++)for(let i=0;i<5-row;i++){
    const x=stackX+(i-(4-row)/2)*.52, y=stackGround+.28+row*.438, z=stackZ+(rn()-.5)*.32,len=3.8+rn()*.55;
    stem(x,y,z,.244,len,true);ends.push([x,y,z-len/2-.006,.232,.232,.232,0],[x,y,z+len/2+.006,.232,.232,.232,0]);
  }
  obstacles.push({x:stackX,z:stackZ,radius:2});
  const diskGeo=new THREE.CircleGeometry(1,13), disk=new THREE.MeshStandardMaterial({color:0xc79c61,roughness:1,side:THREE.DoubleSide});instanced(scene,diskGeo,disk,ends,false,true);
  // Low cross-beams define the delivery rack. The route along x≈0 remains accessible.
  for(const z of [36.7,39.3]) {const b=height(4,z);box(4,b+.13,z,3.25,.24,.24,timber);for(const x of [2.42,5.58])box(x,b+.36,z,.12,.64,.16,steel,x<4?-.12:.12);}
  for(const [x,z] of [[-3.9,34.1],[6.7,34.1],[-3.9,42.4],[6.7,42.4]]){const b=height(x,z);box(x,b+.41,z,.105,.82,.105,steel);box(x,b+.66,z,.115,.22,.115,mark);}
  function sign(x,z,top,bottom,angle) {
    const poleH=2.35,b=height(x,z);box(x,b+poleH*.5,z,.16,poleH,.16,wood);
    const parent=new THREE.Group();scene.add(parent);parent.position.set(x,b+2.04,z);parent.rotation.y=angle;
    const back=new THREE.Mesh(new THREE.BoxGeometry(2.10,.69,.12),steel);parent.add(back);back.castShadow=true;
    const board=new THREE.Mesh(new THREE.PlaneGeometry(2.05,.65),new THREE.MeshStandardMaterial({map:signTexture(top,bottom),roughness:1}));board.position.z=.065;parent.add(board);
  }
  sign(-4.8,30.6,'贮 木 场','LOG LANDING',Math.PI-.20);sign(-6.7,-5.3,'采 伐 区','CUTTING BLOCK',.12);
  // Local stumps give the clearing an irregular harvested edge, leaving the work path clear.
  const stumpGeo=new THREE.CircleGeometry(1,17);stumpGeo.rotateX(-Math.PI/2);const tops=[];
  for(const [x,z] of [[-9.6,4.4],[12.9,1.4],[9.3,-1.4],[-6.8,22.1],[8.1,24.7],[-11.1,26.4],[5.2,-11.3]]){
    const b=height(x,z),r=.22+rn()*.11,h=.21+rn()*.14;const cut=stem(x,b+h*.5,z,r,h);cut.scale.z*=1.05;tops.push([x,b+h+.004,z,r*.93,1,r*.96]);
  }
  instanced(scene,stumpGeo,disk,tops,false,true);
  // Draw the cabin siding, poles and stored timber in batches in both the main and shadow passes.
  const batches=new Map();
  for(const mesh of group.children){const key=mesh.geometry.uuid+mesh.material.uuid;if(!batches.has(key))batches.set(key,[]);batches.get(key).push(mesh);}
  for(const meshes of batches.values()){
    if(meshes.length<2)continue;
    const first=meshes[0], batch=new THREE.InstancedMesh(first.geometry,first.material,meshes.length);
    batch.castShadow=true;batch.receiveShadow=true;
    meshes.forEach((mesh,i)=>{mesh.updateMatrix();batch.setMatrixAt(i,mesh.matrix);group.remove(mesh);});
    batch.computeBoundingSphere();group.add(batch);
  }
}

export function createLandscape(scene) {
  const loader=new THREE.TextureLoader(),rn=randomSource(33529185);
  function load(name,color=true,tile=false){const t=loader.load(asset(name));if(color)t.colorSpace=THREE.SRGBColorSpace;if(tile)t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=tile?6:4;return t;}
  const tex={soil:load('soil',true,true),gravel:load('gravel',true,true),litter:load('litter',true,true),normal:load('soil-normal',false,true),bark:load('bark',true,true),bough:load('spruce-bough'),fern:load('fern'),silhouettes:[0,1,2].map(i=>load('tree-'+i))};
  scene.background=new THREE.Color(0xb8cbd1);scene.fog=new THREE.FogExp2(0xb5c5bc,.0060);
  loader.load(asset('panorama'),t=>{t.mapping=THREE.EquirectangularReflectionMapping;t.colorSpace=THREE.SRGBColorSpace;scene.background=t;scene.backgroundIntensity=.89;scene.backgroundRotation.y=1.48;scene.environment=t;scene.environmentIntensity=.30;scene.environmentRotation.y=1.48;});
  const sky=new THREE.HemisphereLight(0xe2ebf2,0xa99b78,1.48);scene.add(sky);
  const sun=new THREE.DirectionalLight(0xffedc9,2.23);sun.position.set(-36,53,1);sun.target.position.set(0,0,13);scene.add(sun,sun.target);
  sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-35,right:35,top:35,bottom:-35,near:.5,far:122});sun.shadow.camera.updateProjectionMatrix();sun.shadow.normalBias=.035;sun.shadow.bias=-.00022;
  const obstacles=[];terrain(scene,tex);const trees=vegetation(scene,tex,rn,obstacles);groundCover(scene,tex,rn,obstacles);depotScenery(scene,tex,rn,obstacles);
  let regionZ=13,regionX=0;
  return {height,trees,obstacles,roadX,barkTexture:tex.bark,depot:{x:0,z:38,rackX:4,rackZ:38},bounds:{minX:-80,maxX:80,minZ:-65,maxZ:95},
    update(dt,camera){if(!camera)return;const {x,z}=camera.position;
      // Recenter infrequently, in whole shadow texels, retaining crisp stationary shadows while driving.
      if(Math.abs(x-regionX)>12||Math.abs(z-regionZ)>14){regionX=Math.round(x*.5)*2;regionZ=Math.round(z*.5)*2;sun.target.position.set(regionX,0,regionZ);sun.position.set(regionX-36,53,regionZ-12);}
    }};
}
