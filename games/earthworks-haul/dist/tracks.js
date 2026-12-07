import * as THREE from 'three';

// Centre line used for the 54 shoes in the Blender crawler fabrication.
const HALF_BASE = 1.52, RADIUS = .444, HEIGHT = .495, SHOES = 54;
const STRAIGHT = 2 * HALF_BASE, BEND = Math.PI * RADIUS;
const LENGTH = 2 * (STRAIGHT + BEND);
const modulo = value => ((value % LENGTH) + LENGTH) % LENGTH;

// x / y in the glTF crawler's sagittal plane, followed by tangent angle.
function frame(s,out){
  if(s<STRAIGHT){out[0]=-HALF_BASE+s;out[1]=HEIGHT-RADIUS;out[2]=0;return out;}
  if(s<STRAIGHT+BEND){
    const angle=(s-STRAIGHT)/RADIUS;
    out[0]=HALF_BASE+RADIUS*Math.sin(angle);out[1]=HEIGHT-RADIUS*Math.cos(angle);out[2]=angle;return out;
  }
  if(s<2*STRAIGHT+BEND){out[0]=HALF_BASE-(s-STRAIGHT-BEND);out[1]=HEIGHT+RADIUS;out[2]=Math.PI;return out;}
  const angle=Math.PI+(s-2*STRAIGHT-BEND)/RADIUS;
  out[0]=-HALF_BASE+RADIUS*Math.sin(angle);out[1]=HEIGHT-RADIUS*Math.cos(angle);out[2]=angle;return out;
}
const rest=Array.from({length:SHOES},(_,i)=>frame(i*LENGTH/SHOES,new Float64Array(3)));
const currentFrame=new Float64Array(3);
function writeFrames(table,distance){
  for(let i=0;i<SHOES;i++){
    const d=i*LENGTH/SHOES+distance;
    const now=frame(d>=LENGTH?d-LENGTH:d,currentFrame),base=rest[i];
    const c=Math.cos(now[2]-base[2]),s=Math.sin(now[2]-base[2]),offset=i*4;
    table[offset]=c;table[offset+1]=s;
    table[offset+2]=now[0]-c*base[0]+s*base[1];
    table[offset+3]=now[1]-s*base[0]-c*base[1];
  }
}

// Group the disconnected plates, grousers and fasteners before assigning them to a shoe.
// A plate stays rigid at a sprocket even when its two edges straddle adjacent path samples.
function indexShoes(geometry, toCrawler) {
  const positions = geometry.getAttribute('position'), count = positions.count;
  const vertex = new THREE.Vector3(), parent = Uint32Array.from({length:count}, (_,i) => i);
  function root(i) {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  }
  const keys = new Map();
  for (let i = 0; i < count; i++) {
    vertex.fromBufferAttribute(positions,i);
    // glTF separates coincident positions at hard-normal and UV seams.
    const key = Math.round(vertex.x*1e5)+','+Math.round(vertex.y*1e5)+','+Math.round(vertex.z*1e5);
    if (keys.has(key)) parent[i] = keys.get(key);
    else keys.set(key,i);
  }
  const indices = geometry.index;
  const triangles = indices ? indices.count : count;
  for (let i = 0; i < triangles; i += 3) {
    const a = root(indices ? indices.getX(i) : i);
    parent[root(indices ? indices.getX(i+1) : i+1)] = a;
    parent[root(indices ? indices.getX(i+2) : i+2)] = a;
  }
  const pieces = new Map();
  for (let i = 0; i < count; i++) {
    const id = root(i);
    vertex.fromBufferAttribute(positions,i).applyMatrix4(toCrawler);
    let bounds = pieces.get(id);
    if (!bounds) { bounds = [Infinity,Infinity,-Infinity,-Infinity]; pieces.set(id,bounds); }
    bounds[0] = Math.min(bounds[0],vertex.x); bounds[1] = Math.min(bounds[1],vertex.y);
    bounds[2] = Math.max(bounds[2],vertex.x); bounds[3] = Math.max(bounds[3],vertex.y);
  }
  const ownership = new Map();
  for (const [id,bounds] of pieces) {
    const x = (bounds[0]+bounds[2])/2, y = (bounds[1]+bounds[3])/2;
    let selected = 0, nearest = Infinity;
    for (let i = 0; i < SHOES; i++) {
      const d = (x-rest[i][0])**2 + (y-rest[i][1])**2;
      if (d < nearest) { selected = i; nearest = d; }
    }
    ownership.set(id,selected);
  }
  const shoes = new Uint8Array(count);
  let reach=0,minZ=Infinity,maxZ=-Infinity;
  for(let i=0;i<count;i++){
    const shoe=ownership.get(root(i));shoes[i]=shoe;
    vertex.fromBufferAttribute(positions,i).applyMatrix4(toCrawler);
    reach=Math.max(reach,Math.hypot(vertex.x-rest[shoe][0],vertex.y-rest[shoe][1]));
    minZ=Math.min(minZ,vertex.z);maxZ=Math.max(maxZ,vertex.z);
  }
  // Any orientation of every rigid plate fits inside the swept crawler bounds.
  const radius=Math.hypot(HALF_BASE+RADIUS+reach,RADIUS+reach,(maxZ-minZ)/2);
  geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,HEIGHT,(minZ+maxZ)/2),radius)
    .applyMatrix4(toCrawler.clone().invert());
  return new THREE.BufferAttribute(shoes,1);
}

function patchMaterial(material, table, toCrawler) {
  const identity = toCrawler.equals(new THREE.Matrix4());
  const fromCrawler = toCrawler.clone().invert();
  material.customProgramCacheKey = () => 'excavator-track-v1-' + (identity ? 'local' : 'mapped');
  material.onBeforeCompile = shader => {
    shader.uniforms.treadFrames = {value:table};
    let declarations = `attribute float treadIndex;
      uniform vec4 treadFrames[${SHOES}];
      vec2 treadRotate(vec2 p, vec4 f) {return vec2(f.x*p.x-f.y*p.y,f.y*p.x+f.x*p.y);}`;
    if (!identity) {
      declarations += `
        uniform mat4 treadToCrawler, treadFromCrawler;
        uniform mat3 treadNormalTo, treadNormalFrom;`;
      shader.uniforms.treadToCrawler = {value:toCrawler};
      shader.uniforms.treadFromCrawler = {value:fromCrawler};
      shader.uniforms.treadNormalTo = {value:new THREE.Matrix3().getNormalMatrix(toCrawler)};
      shader.uniforms.treadNormalFrom = {value:new THREE.Matrix3().getNormalMatrix(fromCrawler)};
    }
    const movedPosition = identity ?
      'transformed.xy = treadRotate(transformed.xy, shoeFrame) + shoeFrame.zw;' :
      `vec3 trackPos = (treadToCrawler * vec4(transformed,1.)).xyz;
       trackPos.xy = treadRotate(trackPos.xy, shoeFrame) + shoeFrame.zw;
       transformed = (treadFromCrawler * vec4(trackPos,1.)).xyz;`;
    const movedNormal = identity ?
      'objectNormal.xy = treadRotate(objectNormal.xy, shoeFrame);' :
      `vec3 trackNormal = treadNormalTo * objectNormal;
       trackNormal.xy = treadRotate(trackNormal.xy, shoeFrame);
       objectNormal = treadNormalFrom * trackNormal;`;
    const movedTangent = identity ?
      'objectTangent.xy = treadRotate(objectTangent.xy, shoeFrame);' :
      `vec3 trackTangent = mat3(treadToCrawler) * objectTangent;
       trackTangent.xy = treadRotate(trackTangent.xy, shoeFrame);
       objectTangent = mat3(treadFromCrawler) * trackTangent;`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + declarations)
      .replace('void main() {', 'void main() {\n vec4 shoeFrame = treadFrames[int(treadIndex + .5)];')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + movedPosition)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + movedNormal +
        '\n#ifdef USE_TANGENT\n' + movedTangent + '\n#endif');
  };
  return material;
}

export function setupTracks(machine) {
  const crawler = machine.getObjectByName('Crawler');
  const sides = ['TrackShoesL','TrackShoesR'].map(name => {
    const node = machine.getObjectByName(name);
    if (!node || !crawler) throw new Error('模型缺少履带节点 ' + name);
    crawler.updateWorldMatrix(true,true);
    const crawlerInverse = crawler.matrixWorld.clone().invert();
    const frames = new Float32Array(SHOES*4);
    writeFrames(frames,0);
    node.traverse(mesh => {
      if (!mesh.isMesh) return;
      const toCrawler = new THREE.Matrix4().multiplyMatrices(crawlerInverse, mesh.matrixWorld);
      // The new attribute belongs only to this shoe mesh; other Blender geometry stays shared.
      mesh.geometry = mesh.geometry.clone();
      mesh.geometry.setAttribute('treadIndex',indexShoes(mesh.geometry,toCrawler));
      const patch = material => patchMaterial(material,frames,toCrawler);
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(m => patch(m.clone())) : patch(mesh.material.clone());
      mesh.customDepthMaterial = patch(new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking}));
      mesh.customDistanceMaterial = patch(new THREE.MeshDistanceMaterial());
      mesh.frustumCulled = true;
    });
    return {frames, distance:0};
  });
  return {
    update(leftMeters,rightMeters) {
      for (let i=0; i<2; i++) {
        const next = i === 0 ? leftMeters : rightMeters;
        if (!Number.isFinite(next) || next === sides[i].distance) continue;
        sides[i].distance = next;
        writeFrames(sides[i].frames, modulo(next));
      }
    }
  };
}
