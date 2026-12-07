import * as THREE from 'three';

const fullscreenVertex = `
  varying vec2 tex;
  void main() {
    tex = position.xy * .5 + .5;
    gl_Position = vec4(position.xy, 0., 1.);
  }`;

// The EX220's perspective camera also uses an off-axis view in exterior mode.
// Carry its projection centre as well as its focal lengths when reconstructing geometry.
const depthHelpers = `
  uniform sampler2D depthTex;
  uniform vec2 clipRange;
  float eyeDepth(float d) {
    return clipRange.x * clipRange.y / (clipRange.y - d * (clipRange.y - clipRange.x));
  }`;

const contactFragment = `
  varying vec2 tex;
  uniform vec2 fullPixel, focal, projectionOffset;
  uniform float strength;
  ${depthHelpers}
  vec3 viewAt(vec2 uv) {
    float z = eyeDepth(texture2D(depthTex, uv).r);
    return vec3((2. * uv - 1. + projectionOffset) * z / (2. * focal), -z);
  }
  vec3 sameSurface(vec3 positive, vec3 negative) {
    if (dot(positive,positive) < 1e-12) return negative;
    if (dot(negative,negative) < 1e-12) return positive;
    return abs(positive.z) < abs(negative.z) ? positive : negative;
  }
  void main() {
    vec2 low = fullPixel * .5, high = vec2(1.) - low;
    vec2 uv = clamp(tex, low, high);
    vec3 p = viewAt(uv);
    float z = -p.z;
    if (z >= 52.) { gl_FragColor = vec4(1.,z,0.,1.); return; }

    // Use the depth change on the same side of a silhouette. A screen derivative
    // through a boom edge would otherwise invent a surface connecting it to the yard.
    vec2 dx = vec2(fullPixel.x,0.), dy = vec2(0.,fullPixel.y);
    vec3 vx = sameSurface(viewAt(min(uv+dx,high))-p, p-viewAt(max(uv-dx,low)));
    vec3 vy = sameSurface(viewAt(min(uv+dy,high))-p, p-viewAt(max(uv-dy,low)));
    vec3 n = cross(vx,vy);
    float n2 = dot(n,n);
    if (n2 < 1e-16) { gl_FragColor = vec4(1.,z,0.,1.); return; }
    n *= inversesqrt(n2);
    if (dot(n,p)>0.) n=-n;

    float rot = 6.2831853 * fract(dot(mod(floor(gl_FragCoord.xy),4.),vec2(.1875,.3125)));
    vec2 direction = vec2(cos(rot),sin(rot));
    const mat2 golden = mat2(-.737369,.675490,-.675490,-.737369);
    float occlusion=0.;
    for(int i=0;i<8;i++) {
      float radius=.085+.082*float(i);
      vec2 stepUV = direction * min(focal * radius / max(.20,z),vec2(.14));
      vec2 at=uv+stepUV;
      if(all(greaterThanEqual(at,low)) && all(lessThanEqual(at,high))) {
        vec3 d=viewAt(at)-p;
        float l2=max(dot(d,d),1e-8);
        float facing=max(0.,dot(n,d)*inversesqrt(l2)-.13);
        float falloff=1.-smoothstep(.018,radius*1.72,sqrt(l2));
        occlusion+=facing*falloff;
      }
      direction=golden*direction;
    }
    float visibility=1.-strength*clamp(occlusion/5.65,0.,.72)*(1.-smoothstep(20.,52.,z));
    // Store contact visibility together with the depth of the sampled surface.
    gl_FragColor=vec4(visibility,z,0.,1.);
  }`;

const compositeFragment = `
  varying vec2 tex;
  uniform sampler2D beauty,contact;
  uniform vec2 contactSize;
  ${depthHelpers}
  vec2 weightAt(vec2 index, float bilinearWeight, float z, float tolerance) {
    vec2 uv=(clamp(index,vec2(0.),contactSize-1.)+.5)/contactSize;
    vec2 sampleData=texture2D(contact,uv).rg;
    float difference=abs(z-sampleData.g)/tolerance;
    float edgeWeight=bilinearWeight/(1.+difference*difference*6.);
    return vec2(sampleData.r*edgeWeight,edgeWeight);
  }
  void main() {
    vec3 col=texture2D(beauty,tex).rgb;
    float z=eyeDepth(texture2D(depthTex,tex).r);
    if(z<52.) {
      vec2 grid=tex*contactSize-.5,origin=floor(grid),f=fract(grid);
      float tol=max(.035,.018*z);
      vec2 sum=weightAt(origin,(1.-f.x)*(1.-f.y),z,tol);
      sum+=weightAt(origin+vec2(1.,0.),f.x*(1.-f.y),z,tol);
      sum+=weightAt(origin+vec2(0.,1.),(1.-f.x)*f.y,z,tol);
      sum+=weightAt(origin+1.,f.x*f.y,z,tol);
      // A thin foreground edge can miss every reduced-resolution sample. Keep its
      // native lighting instead of borrowing occlusion from a different surface.
      float visibility=mix(1.,sum.x/max(sum.y,1e-6),smoothstep(.005,.10,sum.y));
      col*=visibility;
    }
    gl_FragColor=vec4(col,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class Photography {
  constructor(renderer) {
    this.renderer=renderer;
    this.enabled=renderer.extensions.has('EXT_color_buffer_float');
    if(!this.enabled)return;

    this.bufferSize=new THREE.Vector2();
    const samples=renderer.getPixelRatio()>1.3 ? 0 : Math.min(2,renderer.capabilities.maxSamples);
    this.target=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,
      minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,generateMipmaps:false,
      depthBuffer:true,stencilBuffer:false,samples});
    this.target.texture.colorSpace=THREE.LinearSRGBColorSpace;
    this.target.depthTexture=new THREE.DepthTexture(1,1,THREE.UnsignedIntType);
    this.target.depthTexture.minFilter=THREE.NearestFilter;
    this.target.depthTexture.magFilter=THREE.NearestFilter;
    this.contact=new THREE.WebGLRenderTarget(1,1,{format:THREE.RGFormat,type:THREE.HalfFloatType,
      minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,generateMipmaps:false,
      depthBuffer:false,stencilBuffer:false,samples:0});
    this.contact.texture.colorSpace=THREE.NoColorSpace;

    const depthTex={value:this.target.depthTexture},clipRange={value:new THREE.Vector2()};
    this.uniforms={depthTex,clipRange,fullPixel:{value:new THREE.Vector2()},
      focal:{value:new THREE.Vector2()},projectionOffset:{value:new THREE.Vector2()},strength:{value:.65}};
    const post={vertexShader:fullscreenVertex,depthTest:false,depthWrite:false};
    this.shadowPass=new THREE.ShaderMaterial({...post,uniforms:this.uniforms,fragmentShader:contactFragment,toneMapped:false});
    this.composite=new THREE.ShaderMaterial({...post,uniforms:{depthTex,clipRange,beauty:{value:this.target.texture},
      contact:{value:this.contact.texture},contactSize:{value:new THREE.Vector2()}},fragmentShader:compositeFragment,toneMapped:true});

    const triangle=new THREE.BufferGeometry();
    triangle.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
    this.screen=new THREE.Mesh(triangle,this.composite);
    this.screen.frustumCulled=false;
    this.scene=new THREE.Scene();this.scene.add(this.screen);
    this.camera=new THREE.Camera();
    this.resize();
  }
  resize() {
    if(!this.enabled)return;
    this.renderer.getDrawingBufferSize(this.bufferSize);
    const w=Math.max(1,this.bufferSize.x),h=Math.max(1,this.bufferSize.y);
    // Geometry and material detail stay at native drawing-buffer resolution.
    const scale=Math.min(.5,Math.sqrt(660000/(w*h)));
    const aw=Math.max(1,Math.ceil(w*scale)),ah=Math.max(1,Math.ceil(h*scale));
    this.target.setSize(w,h);this.contact.setSize(aw,ah);
    this.uniforms.fullPixel.value.set(1/w,1/h);
    this.composite.uniforms.contactSize.value.set(aw,ah);
  }
  render(scene,camera) {
    const r=this.renderer;
    if(!this.enabled || !camera.isPerspectiveCamera){r.render(scene,camera);return;}
    const p=camera.projectionMatrix.elements;
    this.uniforms.clipRange.value.set(camera.near,camera.far);
    this.uniforms.focal.value.set(p[0]*.5,p[5]*.5);
    this.uniforms.projectionOffset.value.set(p[8],p[9]);
    const previous=r.getRenderTarget(),autoClear=r.autoClear;
    try {
      r.setRenderTarget(this.target);r.render(scene,camera);
      r.autoClear=false;
      this.screen.material=this.shadowPass;r.setRenderTarget(this.contact);r.render(this.scene,this.camera);
      this.screen.material=this.composite;r.setRenderTarget(previous);r.render(this.scene,this.camera);
    } finally {
      r.autoClear=autoClear;
      if(r.getRenderTarget()!==previous)r.setRenderTarget(previous);
    }
  }
  dispose() {
    if(!this.enabled)return;
    this.target.dispose();this.contact.dispose();this.shadowPass.dispose();this.composite.dispose();this.screen.geometry.dispose();
  }
}
