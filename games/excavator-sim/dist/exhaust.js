import * as THREE from 'three';

// World-space parcels leave the tail pipe carrying its initial velocity. Air entrainment
// then slows the jet, gives the plume buoyancy, and dilutes its optical density.
export class Exhaust {
  constructor(scene,nozzle) {
    this.nozzle=nozzle;this.time=0;this.credit=0;this.count=128;this.cursor=0;
    this.parcels=Array.from({length:this.count},()=>({p:new THREE.Vector3(),v:new THREE.Vector3(),age:99,life:1,soot:0,r:0}));
    const geometry=new THREE.InstancedBufferGeometry();
    const quad=new THREE.PlaneGeometry(1,1);
    geometry.index=quad.index;geometry.attributes.position=quad.attributes.position;geometry.attributes.uv=quad.attributes.uv;
    this.centers=new THREE.InstancedBufferAttribute(new Float32Array(this.count*3),3).setUsage(THREE.DynamicDrawUsage);
    this.properties=new THREE.InstancedBufferAttribute(new Float32Array(this.count*4),4).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('centre',this.centers);geometry.setAttribute('puff',this.properties);geometry.instanceCount=0;
    this.material=new THREE.ShaderMaterial({
      transparent:true,depthTest:true,depthWrite:false,side:THREE.DoubleSide,uniforms:{clock:{value:0}},
      vertexShader:`attribute vec3 centre;attribute vec4 puff;varying vec2 vUV;varying vec4 data;
      void main(){data=puff;vUV=uv;float c=cos(puff.w),s=sin(puff.w);vec2 q=mat2(c,-s,s,c)*position.xy;
      vec4 view=modelViewMatrix*vec4(centre,1.);view.xy+=q*puff.x;gl_Position=projectionMatrix*view;}`,
      fragmentShader:`varying vec2 vUV; varying vec4 data;uniform float clock;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
      void main(){vec2 q=(vUV-.5)*2.;vec2 p=q*2.1+vec2(data.w*11.,clock*.21);
      float wobble=noise(p)*.54+noise(p*2.1+.8)*.27+noise(p*4.25+4.)*.14+noise(p*8.6)*.05;
      float rho=max(0.,1.-dot(q,q)+.85*(wobble-.56));
      float a=smoothstep(.03,.81,rho)*mix(.42,1.,wobble)*data.y;
      if(a<.003)discard;vec3 c=mix(vec3(.32,.30,.275),vec3(.042,.040,.038),data.z);
      gl_FragColor=vec4(c,a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`});
    this.object=new THREE.Mesh(geometry,this.material);this.object.frustumCulled=false;this.object.renderOrder=4;scene.add(this.object);
    this.origin=new THREE.Vector3();this.dir=new THREE.Vector3();this.q=new THREE.Quaternion();
    this.drawList=[];this.rate=0;
  }
  reset(){for(const p of this.parcels)p.age=99;this.object.geometry.instanceCount=0;this.credit=0;this.rate=0;}
  step(dt,engine,vehicleVelocity) {
    this.time+=dt;
    this.rate=1.5+31*engine.smoke;
    this.credit+=this.rate*dt;
    this.nozzle.getWorldPosition(this.origin);this.nozzle.getWorldQuaternion(this.q);
    this.dir.set(-.89,.45,0).applyQuaternion(this.q);
    while(this.credit>=1){
      this.credit--;const p=this.parcels[this.cursor++%this.count];
      p.p.copy(this.origin);p.v.copy(this.dir).multiplyScalar(1.15+2.2*engine.fuel);
      p.v.x+=vehicleVelocity.x+(Math.random()-.5)*.24;p.v.z+=vehicleVelocity.z+(Math.random()-.5)*.24;
      p.life=1.1+engine.smoke*1.85+Math.random()*.48;p.age=0;p.soot=engine.smoke;
      p.seed=Math.random()*6.28;p.r=.095+.075*Math.random();
    }
    for(const p of this.parcels){
      if(p.age>=p.life)continue;
      p.age+=dt;const drag=1-Math.exp(-1.5*dt),t=this.time;
      p.v.x+=(.60+.27*Math.sin(t*1.3+p.p.y*2.3)-p.v.x)*drag;
      p.v.z+=(.13+.20*Math.cos(t*1.7+p.seed)-p.v.z)*drag;
      p.v.y+=(.8+.38*p.soot-p.v.y)*drag;p.p.addScaledVector(p.v,dt);
    }
  }
  render(camera){
    const list=this.drawList;list.length=0;
    for(const p of this.parcels)if(p.age<p.life){p.depth=p.p.distanceToSquared(camera.position);list.push(p);}
    list.sort((a,b)=>b.depth-a.depth);
    for(let i=0;i<list.length;i++){
      const p=list[i],t=p.age/p.life;
      const alpha=(.034+.43*p.soot)*Math.min(1,.24+p.age*10)*Math.pow(1-t,1.55);
      this.centers.setXYZ(i,p.p.x,p.p.y,p.p.z);
      this.properties.setXYZW(i,p.r+p.age*(.44+.48*p.soot),alpha,p.soot,p.seed+p.age*.22);
    }
    this.object.geometry.instanceCount=list.length;this.centers.needsUpdate=true;this.properties.needsUpdate=true;
    this.material.uniforms.clock.value=this.time;
  }
}
