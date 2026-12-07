"""Generate the EX220 articulated excavator. Run with Blender --background --python."""
import math
import random
from collections import defaultdict
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix

ROOT = Path(__file__).resolve().parents[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = random.Random(124)
TAU = math.tau
rad = math.radians
MATERIALS = {}
GROUPS = {}

def lin(value):
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4

def surface(name, hexcolor, roughness, metal=0, texture=None, alpha=1, emission=0):
    srgb = [int(hexcolor[i:i+2],16)/255 for i in (0,2,4)]
    color = tuple(lin(x) for x in srgb)
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color,alpha)
    mat.use_nodes = True
    bs = mat.node_tree.nodes.get("Principled BSDF")
    for key,value in [("Base Color",(*color,alpha)),("Roughness",roughness),("Metallic",metal),("Alpha",alpha)]:
        bs.inputs[key].default_value=value
    if emission:
        bs.inputs["Emission Color"].default_value = (*color,1)
        bs.inputs["Emission Strength"].default_value = emission
    if texture:
        nr = np.random.default_rng({"paint":83,"iron":24,"rubber":37,"seat":50}[texture])
        size=512
        yy,xx=np.mgrid[0:size,0:size]
        noise=nr.normal(0,1,(size,size))
        variation = np.ones((size,size)) + noise*(.013 if texture=="paint" else .038)
        for freq,amp in [(2,.020),(5,.012),(12,.008)]:
            variation += amp*np.sin(xx*TAU/size*freq+.55*np.cos(yy*TAU/size*freq))*np.cos(yy*TAU/size*freq)
        image = np.stack([np.clip(c*variation,0,1) for c in srgb],-1)
        if texture in {"paint","iron"}:
            for _ in range(190 if texture=="iron" else 125):
                x,y=nr.integers(0,size,2); length=int(nr.integers(2,21)); angle=nr.uniform(0,TAU)
                t=np.arange(length)
                ix=(x+np.cos(angle)*t).astype(int)%size; iy=(y+np.sin(angle)*t).astype(int)%size
                scratch=np.array((.40,.38,.33)) if texture=="paint" else np.array((.48,.46,.42))
                image[iy,ix]=image[iy,ix]*.55+scratch*.45
        if texture=="paint":
            # Uneven road dust and intermittent flecks through the enamel, lighter on intact areas.
            relief=np.sin(xx*.021+1.2*np.sin(yy*.015))+.7*np.sin(yy*.034-.6*np.cos(xx*.017))
            dust=np.clip((relief-.38)*.095+nr.normal(0,.021,xx.shape),0,.20)
            image=image*(1-dust[...,None])+np.array([.58,.48,.34])*dust[...,None]
            through=(relief>.67)&(noise>2.57)
            image[through]=image[through]*.30+np.array([.31,.30,.25])*.70
        if texture=="seat":
            image*= (0.85+.15*((xx%4<2)^(yy%4<2)))[...,None]
        px=np.ones((size,size,4),np.float32)
        px[:,:,:3]=image
        im=bpy.data.images.new(name+" • wear",width=size,height=size,alpha=False)
        im.colorspace_settings.name='sRGB'
        im.pixels.foreach_set(px.ravel()); im.update(); im.pack()
        tex=mat.node_tree.nodes.new("ShaderNodeTexImage"); tex.image=im
        mat.node_tree.links.new(tex.outputs["Color"],bs.inputs["Base Color"])
    MATERIALS[name]=mat
    return name

paint=surface("Enamel | ochre","E9A321",.33,.30,"paint")
paint_l=surface("Enamel | edge highlight","F3B23C",.37,.24)
amber=surface("Enamel | recessed edge","996316",.48,.40)
iron=surface("Track steel | oxide and scoring","565048",.68,.63,"iron")
ironedge=surface("Scuffed steel facets","807E74",.38,.72)
dark=surface("Powder-coated graphite","252C30",.54,.52)
black=surface("Deep grille recess","11191C",.78,.13)
rub=surface("Vulcanised rubber","252727",.88,.07,"rubber")
silver=surface("Machined chrome","C4C8C6",.21,.94)
steel=surface("Galvanized fittings","899194",.32,.80)
white=surface("Warm enamel lettering","F6F4E4",.52,.15)
seat=surface("Charcoal woven seat","393D3B",.94,.02,"seat")
glass=surface("Cab glazing | cool laminated glass","99CAD0",.12,.16,None,.105)
light=surface("Headlight | frosted lens","F8F1C9",.25,.08,None,1,.45)
red=surface("Rear reflector","B42E28",.30,.32)
orange=surface("Amber beacon","F6941B",.28,.13,None,1,.15)
screen=surface("Cab LCD","4D7779",.32,.20,None,1,.12)
mud=surface("Packed earth on shoes","776451",.98,.04)

# Four authored patches share one packed PBR atlas. Mud uses fine structure from the
# same scanned soil as the yard; exposed steel has different metalness and directional scoring.
def build_wear_atlas():
    size=512
    rgen=np.random.default_rng(7024)
    v,u=np.mgrid[0:size,0:size].astype(np.float32)/(size-1)
    def noise(nx,ny):
        values=rgen.random((ny,nx),dtype=np.float32)
        px=u*nx;py=v*ny
        ix=px.astype(int);iy=py.astype(int);fx=px-ix;fy=py-iy
        fx=fx*fx*(3-2*fx);fy=fy*fy*(3-2*fy)
        lo=values[iy%ny,ix%nx]*(1-fx)+values[iy%ny,(ix+1)%nx]*fx
        hi=values[(iy+1)%ny,ix%nx]*(1-fx)+values[(iy+1)%ny,(ix+1)%nx]*fx
        return lo*(1-fy)+hi*fy
    def ramp(a,b,value):
        t=np.clip((value-a)/(b-a),0,1)
        return t*t*(3-2*t)
    ground=bpy.data.images.load(str(ROOT/"models"/"textures"/"brown_mud_dry_diff_1k.jpg"),check_existing=False)
    ground.scale(size,size)
    samples=np.empty(size*size*4,dtype=np.float32)
    ground.pixels.foreach_get(samples)
    field=samples.reshape(size,size,4)[:,:,:3].mean(axis=2)
    dark_value,light_value=np.percentile(field,(4,95))
    soil_detail=np.clip((field-dark_value)/max(.0001,light_value-dark_value),0,1)
    bpy.data.images.remove(ground)
    atlas=[np.ones((size*2,size*2,4),dtype=np.float32) for _ in range(3)]
    for tile in range(4):
        mottle=.40*noise(4,5)+.31*noise(11,13)+.20*noise(32,27)+.09*noise(95,78)
        speck=noise(130,128)
        hair=np.zeros_like(u)
        ridges=np.zeros_like(u)
        # Gouges are sparse strokes of finite length with adjacent polished shoulders.
        for _ in range(440 if tile in (0,3) else 210):
            x,y=rgen.integers(0,size,2)
            span=int(rgen.integers(6,111));t=np.arange(span)
            a=rgen.normal(math.pi/2 if tile==0 else .04, .14 if tile in (0,3) else .34)
            xp=(x+np.cos(a)*t+.0016*np.sin(a)*t*t*rgen.uniform(-1,1)).astype(int)%size
            yp=(y+np.sin(a)*t).astype(int)%size
            stroke=np.sin(np.pi*(t+1)/(span+1))**.30*rgen.uniform(.28,.90)
            np.maximum.at(hair,(yp,xp),stroke)
            np.maximum.at(ridges,((yp+int(abs(np.cos(a))>.6))%size,(xp+int(abs(np.sin(a))>.6))%size),stroke)
        if tile==0:  # rolled shell, full-width burnish through the center, damp corners
            seams=np.exp(-(np.minimum(u,1-u)/.13)**2)
            patina=.22+seams*.39+.15*np.exp(-((v-.9)/.13)**2)
            polish=.24+.53*(1-seams)*(.36+.64*noise(27,3))
        elif tile==1:  # cheek: mud gathers on the lower weld and the rounded heel
            seams=np.exp(-((v-.18-.14*(u-.46)**2)/.145)**2)
            patina=.17+.43*seams+.23*np.exp(-((u-.81)/.12)**2)
            polish=.17+.33*(1-seams)*noise(3,17)+.24*np.exp(-((u-.20)/.17)**2)
        elif tile==2:  # shoe pockets, grouser and roller steel
            patina=.38+.19*np.cos(v*math.pi*2)+.12*noise(7,3)
            polish=.18+.31*noise(13,4)
        else:  # cutting edges develop visibly bright, abraded noses
            patina=.09+.27*u+.10*noise(8,4)
            polish=.54+.35*(1-u)+.08*noise(3,22)
        soil=ramp(.61,.85,patina+.75*(mottle-.20)+.11*soil_detail)
        brush=(noise(156,5)-.5)*.095 if tile==0 else (noise(5,144)-.5)*.077
        shade=.58 + .34*polish + .22*(mottle-.5) + brush + (speck-.5)*.045
        shade+=.15*ridges-.17*hair
        steel_rgb=shade[...,None]*np.asarray((.64,.65,.635))
        damp=(.56+.33*soil_detail+.14*mottle)[...,None]*np.asarray((.48,.398,.303))
        color=np.clip(steel_rgb*(1-soil[...,None])+damp*soil[...,None],0,1)
        rough=np.clip((.67-.43*polish+.09*mottle+.08*hair)*(1-soil)+(.67+.16*soil_detail)*soil,.21,.93)
        metal=np.clip((.71+.21*polish)*(1-soil)**1.7+.013,0,.96)
        relief=.12*mottle+.035*speck-.085*hair+.065*ridges+soil*(.41+.24*soil_detail)
        dy,dx=np.gradient(relief)
        nz=np.ones_like(u);normal=np.stack((-2.1*dx,-2.1*dy,nz),axis=-1)
        normal/=np.linalg.norm(normal,axis=-1,keepdims=True)
        sy=(tile//2)*size;sx=(tile%2)*size
        rows=slice(sy,sy+size);cols=slice(sx,sx+size)
        atlas[0][rows,cols,:3]=color
        atlas[1][rows,cols,:3]=np.stack((np.ones_like(u),rough,metal),axis=-1)
        atlas[2][rows,cols,:3]=normal*.5+.5
    images=[]
    for label,pixels in zip(("contact wear color","contact wear roughness metalness","contact wear normals"),atlas):
        im=bpy.data.images.new("EX220 • "+label,width=size*2,height=size*2,alpha=False)
        im.colorspace_settings.name="sRGB" if not images else "Non-Color"
        im.pixels.foreach_set(pixels.ravel());im.update();im.pack()
        images.append(im)
    return images

wear_images=build_wear_atlas()
wear_names=[]
for name in ("Rolled bucket steel | scored bowl","Bucket cheeks | damp welded seam",
             "Crawler steel | embedded clay","Cutting edges | abraded alloy"):
    key=surface(name,"706D63",.5,.7)
    wear_names.append(key);mat=MATERIALS[key];nodes=mat.node_tree.nodes;links=mat.node_tree.links
    bs=nodes.get("Principled BSDF")
    maps=[]
    for image in wear_images:
        tex=nodes.new("ShaderNodeTexImage");tex.image=image;maps.append(tex)
    links.new(maps[0].outputs["Color"],bs.inputs["Base Color"])
    split=nodes.new("ShaderNodeSeparateColor");links.new(maps[1].outputs["Color"],split.inputs["Color"])
    links.new(split.outputs["Green"],bs.inputs["Roughness"]);links.new(split.outputs["Blue"],bs.inputs["Metallic"])
    normal=nodes.new("ShaderNodeNormalMap");normal.inputs["Strength"].default_value=.68
    links.new(maps[2].outputs["Color"],normal.inputs["Color"]);links.new(normal.outputs["Normal"],bs.inputs["Normal"])
bowl_steel,cheek_steel,crawler_steel,cutting_steel=wear_names

# Map the bowl along its formed profile, so the scoring follows the movement of soil.
bowl_path=[(.264,.055),(.418,-.064),(.533,-.255),(.54,-.433),(.451,-.617),(.277,-.771),
           (.045,-.843),(-.246,-.849),(-.584,-.781)]
bowl_lengths=[math.dist(a,b) for a,b in zip(bowl_path,bowl_path[1:])]
def bucket_uv(co):
    nearest=float("inf");distance=0.;s=0.
    for a,b,length in zip(bowl_path,bowl_path[1:],bowl_lengths):
        dx,dz=b[0]-a[0],b[1]-a[1]
        t=min(1.,max(0.,((co.x-a[0])*dx+(co.z-a[1])*dz)/(length*length)))
        error=(co.x-a[0]-t*dx)**2+(co.z-a[1]-t*dz)**2
        if error<nearest: nearest=error;distance=s+t*length
        s+=length
    return (co.y+.51)/1.02,distance/s

def empty(name, parent=None, pos=(0,0,0)):
    ob=bpy.data.objects.new(name,None); bpy.context.scene.collection.objects.link(ob)
    ob.empty_display_type="PLAIN_AXES"; ob.empty_display_size=.12
    ob.parent=parent; ob.location=pos
    return ob

def buf(ob):
    return GROUPS.setdefault(ob, [[],[],[],[]])

def mesh(ob, verts, faces, mat, smooth=False):
    vv,ff,mm,ss=buf(ob); start=len(vv)
    vv.extend(tuple(v) for v in verts)
    for f in faces:
        ff.append(tuple(start+i for i in f)); mm.append(mat); ss.append(smooth)

def rings(ob, paths, mat, caps=True, smooth=False):
    n=len(paths[0]); verts=[v for ring in paths for v in ring]; faces=[]
    if caps: faces.append(tuple(reversed(range(n))))
    for i in range(len(paths)-1):
        for j in range(n):
            nj=(j+1)%n; faces.append((i*n+j,i*n+nj,(i+1)*n+nj,(i+1)*n+j))
    if caps: faces.append(tuple(range((len(paths)-1)*n,len(paths)*n)))
    mesh(ob,verts,faces,mat,smooth)

def rotate_pts(pts, center, rot):
    if rot is None: return [tuple(Vector(v)+Vector(center)) for v in pts]
    if isinstance(rot,(float,int)): rot=Matrix.Rotation(rot,3,'Y')
    return [tuple(rot@Vector(v)+Vector(center)) for v in pts]

def box(ob,c,d,mat,r=.02,rot=None):
    hx,hy,hz=(s/2 for s in d); r=min(r,hx*.48,hy*.48,hz*.48)
    outline=lambda x,y,k:[(x-k,y),(-x+k,y),(-x,y-k),(-x,-y+k),(-x+k,-y),(x-k,-y),(x,-y+k),(x,y-k)]
    if r < .0002:
        contour=[(hx,hy),(-hx,hy),(-hx,-hy),(hx,-hy)]
        rings(ob,[rotate_pts([(x,y,z) for x,y in contour],c,rot) for z in (-hz,hz)],mat);return
    rr=r*.42
    layers=[(-hz,hx-rr,hy-rr,r*.65),(-hz+rr,hx,hy,r),(hz-rr,hx,hy,r),(hz,hx-rr,hy-rr,r*.65)]
    rings(ob,[rotate_pts([(x,y,z) for x,y in outline(a,b,k)],c,rot) for z,a,b,k in layers],mat)

def slab(ob,poly,lo,hi,mat,axis='y',bev=.014):
    cen=Vector((sum(p[0] for p in poly)/len(poly),sum(p[1] for p in poly)/len(poly)))
    def make(scale_at,level):
        pts=[]
        for x,z in poly:
            p=Vector((x,z)); v=(cen-p).normalized()*scale_at;p+=v
            pts.append((p.x,level,p.y) if axis=='y' else (p.x,p.y,level))
        return pts
    s=min(bev,(hi-lo)*.24)
    paths=[make(s,lo),make(0,lo+s),make(0,hi-s),make(s,hi)] if s>.0001 else [make(0,lo),make(0,hi)]
    rings(ob,paths,mat)

def rod(ob,a,b,r,mat,n=14,r2=None):
    p=Vector(a); q=Vector(b); direct=(q-p).normalized()
    aux=Vector((0,0,1)) if abs(direct.z)<.85 else Vector((0,1,0))
    side=direct.cross(aux).normalized(); side2=direct.cross(side).normalized()
    rv=[math.cos(i*TAU/n)*side+math.sin(i*TAU/n)*side2 for i in range(n)]
    rings(ob,[[p+r*v for v in rv],[q+(r if r2 is None else r2)*v for v in rv]],mat)

def pipe(ob,points,r, mat,n=9):
    pts=list(map(Vector,points)); paths=[]
    for i,p in enumerate(pts):
        tangent=(pts[min(i+1,len(pts)-1)]-pts[max(i-1,0)]).normalized()
        # project preceding direction to avoid twisted rings at bends.
        if i==0:
            base=Vector((0,1,0)) if abs(tangent.y)<.85 else Vector((0,0,1))
        else: base=u
        u=(base-tangent*base.dot(tangent)).normalized(); v=tangent.cross(u)
        paths.append([p+r*(math.cos(j*TAU/n)*u+math.sin(j*TAU/n)*v) for j in range(n)])
    rings(ob,paths,mat)

def bolt(ob,c,axis,r=.043,mat=steel):
    v=Vector(axis).normalized();p=Vector(c)
    rod(ob,p-v*(r*.25),p+v*(r*.25),r,mat,6)

def axley(ob,c,r,length,mat,n=20):
    x,y,z=c; rod(ob,(x,y-length/2,z),(x,y+length/2,z),r,mat,n)

# Through-bored eyes and replaceable bushes. The shaft has running clearance inside the bearing.
def bored_section(ob,poly,centre,lo,hi,bore,mat):
    cx,cz=centre
    angles=sorted(set([round(k*TAU/36,8) for k in range(36)]+[round(math.atan2(z-cz,x-cx)%TAU,8) for x,z in poly]))
    outer=[];inner=[]
    for a in angles:
        dx,dz=math.cos(a),math.sin(a)
        hits=[]
        for i,(x,z) in enumerate(poly):
            qx,qz=poly[(i+1)%len(poly)];sx,sz=qx-x,qz-z
            den=dx*sz-dz*sx
            if abs(den)<1e-9:continue
            t=((x-cx)*sz-(z-cz)*sx)/den
            u=((x-cx)*dz-(z-cz)*dx)/den
            if t>0 and -.000001<=u<=1.000001:hits.append(t)
        d=min(hits) if hits else bore*1.6
        outer.append((cx+dx*d,cz+dz*d));inner.append((cx+dx*bore,cz+dz*bore))
    circles=[[(x,y,z) for x,z in ring] for ring,y in ((outer,lo),(outer,hi),(inner,hi),(inner,lo))]
    n=len(angles);faces=[]
    for layer in range(4):
        for i in range(n):
            j=(i+1)%n;k=(layer+1)%4
            faces.append((layer*n+i,layer*n+j,k*n+j,k*n+i))
    mesh(ob,[v for ring in circles for v in ring],faces,mat)

def bush(ob,x,z,y,outer,inner,thick,mat):
    ring=[(x+outer*math.cos(a*TAU/36),z+outer*math.sin(a*TAU/36)) for a in range(36)]
    bored_section(ob,ring,(x,z),y-thick/2,y+thick/2,inner,mat)

def double_bore(ob,outline,a,b,lo,hi,hole,mat):
    dx,dz=b[0]-a[0],b[1]-a[1];mx,mz=(a[0]+b[0])/2,(a[1]+b[1])/2
    for c,sign in [(a,-1),(b,1)]:
        half=[]
        for i,v in enumerate(outline):
            w=outline[(i+1)%len(outline)]
            t=sign*((v[0]-mx)*dx+(v[1]-mz)*dz);u=sign*((w[0]-mx)*dx+(w[1]-mz)*dz)
            if t>=0:half.append(v)
            if (t>0 and u<0) or (t<0 and u>0):
                f=t/(t-u);half.append((v[0]+f*(w[0]-v[0]),v[1]+f*(w[1]-v[1])))
        bored_section(ob,half,c,lo,hi,hole,mat)

def framebar(ob,a,b,width,depth,mat):
    # rect-section bar in XZ plane, y is extrusion axis
    p=Vector(a);q=Vector(b); d=q-p
    box(ob,(p+q)*.5,(d.length,depth,width),mat,.012,-math.atan2(d.z,d.x))

def finish(ob):
    vv,ff,mm,ss=GROUPS[ob]; me=bpy.data.meshes.new(ob.name+" fabrication")
    me.from_pydata(vv,[],ff);me.update()
    names=list(dict.fromkeys(mm))
    for m in names: me.materials.append(MATERIALS[m])
    indexes={m:i for i,m in enumerate(names)}
    for poly,mat,sm in zip(me.polygons,mm,ss):
        poly.material_index=indexes[mat]; poly.use_smooth=sm
    bm=bmesh.new();bm.from_mesh(me);bmesh.ops.recalc_face_normals(bm,faces=bm.faces[:]);bm.to_mesh(me);bm.free();me.update()
    uv=me.uv_layers.new(name="Triplanar wear UV")
    # Only image-mapped material slots use the UV layer.
    textured={i for i,m in enumerate(names) if m in {paint,iron,rub,seat,*wear_names}}
    mapped={};bowl_coords={}
    for face in me.polygons:
        if face.material_index not in textured:continue
        no=face.normal; major=max(range(3),key=lambda a:abs(no[a]))
        axes=[(1,2),(0,2),(0,1)][major]
        for li in face.loop_indices:
            co=me.vertices[me.loops[li].vertex_index].co
            material=names[face.material_index]
            if material not in wear_names:
                uv.data[li].uv=(co[axes[0]]*.86,co[axes[1]]*.86)
                continue
            tile=wear_names.index(material)
            vertex=me.loops[li].vertex_index;cachekey=(tile,vertex,major)
            if cachekey not in mapped:
                if tile==0:
                    if vertex not in bowl_coords:bowl_coords[vertex]=bucket_uv(co)
                    u,v=bowl_coords[vertex]
                elif tile==1:
                    u,v=(co.x+.73)/1.41,(co.z+.95)/1.12
                elif tile==2:
                    u=(co.x+2.08)/4.16 if major!=0 else (co.z+.01)/1.05
                    v=(co.z+.015)/1.03 if major==1 else (abs(co.y)-.74)/.73
                else:
                    u=(co.x+.79)/1.42
                    v=(co.z+.92)/1.04 if major==1 else (co.y+.60)/1.2
                # Stay inside the patch margin across mip levels.
                mapped[cachekey]=((tile%2+.009+.982*min(1,max(0,u)))*.5,
                                  (tile//2+.009+.982*min(1,max(0,v)))*.5)
            uv.data[li].uv=mapped[cachekey]
    obj=bpy.data.objects.new(ob.name+" | fabrication",me); bpy.context.scene.collection.objects.link(obj); obj.parent=ob
    return obj

base=empty("Crawler")
swing=empty("Swing",base,(0,0,1.10))
boom=empty("Boom",swing,(.82,-.45,.72))
stick=empty("Stick",boom,(4.72,0,0))
bucket=empty("Bucket",stick,(2.62,0,0))
empty("BucketTip",bucket,(-.75,0,-.8))
empty("CabEye",swing,(-.43,.90,1.61));empty("CabLook",swing,(4.40,.62,.25))
# Tracked undercarriage, drive sprockets, bogie wheels and individual grouser shoes.
box(base,(0,0,.63),(3.50,1.75,.45),dark,.14)
rod(base,(0,0,.81),(0,0,1.15),.86,black,54)
rod(base,(0,0,.94),(0,0,1.055),.91,ironedge,54)
for i in range(40):
    a=TAU*i/40;bolt(base,(.85*math.cos(a),.85*math.sin(a),1.065),(0,0,1),.035)
for sign in (-1,1):
    center=sign*1.11
    outline=[(-1.96,.42),(-1.86,.17),(-1.56,.09),(1.55,.09),(1.84,.20),(1.98,.46),(1.90,.72),(1.60,.90),(-1.55,.91),(-1.85,.78)]
    slab(base,outline,center-.21,center+.21,crawler_steel,bev=.05)
    beam=[(-1.87,.40),(-1.65,.28),(1.67,.28),(1.88,.45),(1.64,.57),(-1.62,.57)]
    face_y=center+sign*.245
    slab(base,beam,min(face_y-sign*.07,face_y),max(face_y-sign*.07,face_y),crawler_steel,bev=.018)
    for k,(x,z,r) in enumerate([(-1.52,.49,.365),(1.52,.49,.365)]+[(u,.36,.235) for u in (-1.05,-.63,-.21,.21,.63,1.05)]+[(u,.82,.126) for u in (-.84,.77)]):
        ay=center+sign*.14;axley(base,(x,ay,z),r,.22,black,22)
        axley(base,(x,center+sign*.255,z),r*.83,.055,crawler_steel,22)
        axley(base,(x,center+sign*.29,z),r*.48,.066,dark,20)
        axley(base,(x,center+sign*.331,z),r*.25,.023,ironedge,14)
        for j in range(8 if k<2 else 5):
            a=TAU*j/(8 if k<2 else 5);bolt(base,(x+r*.60*math.cos(a),center+sign*.302,z+r*.60*math.sin(a)),(0,sign,0),.028 if k<2 else .02)
        if k==0:
            for j in range(15):
                a=TAU*j/15;box(base,(x+.355*math.cos(a),center,z+.355*math.sin(a)),(.11,.47,.11),iron,.018,-a)
    track_node=empty("TrackShoesL" if sign>0 else "TrackShoesR",base)
    L=1.52; R=.444; zc=.495; circ=4*L+TAU*R;count=54
    for j in range(count):
        t=circ*j/count
        if t<2*L: x=-L+t;z=zc-R;slope=0
        elif t<2*L+math.pi*R:
            a=(t-2*L)/R-math.pi/2;x=L+R*math.cos(a);z=zc+R*math.sin(a);slope=a+math.pi/2
        elif t<4*L+math.pi*R:
            x=L-(t-2*L-math.pi*R);z=zc+R;slope=math.pi
        else:
            a=(t-4*L-math.pi*R)/R+math.pi/2;x=-L+R*math.cos(a);z=zc+R*math.sin(a);slope=a+math.pi/2
        m=crawler_steel; rot=Matrix.Rotation(-slope,3,'Y')
        c=Vector((x,center,z));box(track_node,c,(circ/count*.98,.63,.083),m,.019,rot)
        for dx in (-.05,.045):
            cc=c+rot@Vector((dx,0,-.052));box(track_node,cc,(.034,.61,.043),ironedge if j%4==0 else crawler_steel,.009,rot)
        for sy in (-1,1):
            p=c+rot@Vector((-.015,.237*sy,-.049))
            bolt(track_node,p,rot@Vector((0,0,-1)),.019,ironedge)
# Slewing platform, engine house and cast counterweight with stepped bodywork.
deck=[(-2.02,-.90),(-1.70,-1.36),(1.22,-1.36),(1.63,-1.18),(1.64,.18),(1.49,1.38),(-1.52,1.38),(-2.07,1.09),(-2.24,.63),(-2.26,-.57)]
slab(swing,deck,-.03,.19,dark,"z",.05)
counter=[(-2.18,-.70),(-1.96,-1.10),(-1.64,-1.33),(-.84,-1.33),(-.66,-1.11),(-.66,1.17),(-1.33,1.34),(-1.86,1.18),(-2.17,.81),(-2.28,.41),(-2.28,-.41)]
slab(swing,counter,.13,.42,black,"z",.055)
slab(swing,counter,.38,1.24,paint,"z",.11)
cap=[(x*.985,y*.975) for x,y in counter]
slab(swing,cap,1.19,1.28,paint_l,"z",.035)
# Right-side engine and radiator enclosure: positive face visible from rear-quarter.
hood=[(-1.68,.40),(-1.65,1.26),(-1.41,1.55),(-.94,1.62),(.84,1.59),(1.39,1.34),(1.45,.42)]
slab(swing,hood,-1.31,-.11,paint,bev=.065)
box(swing,(-.28,-.79,1.575),(1.63,.88,.075),dark,.055)
for i in range(18):
    box(swing,(-.99+i*.082,-.80,1.625),(.039,.68,.037),black,.009)
for xmid in (-.94,-.05,.80):
    box(swing,(xmid,-1.319,.94),(.62,.044,.76),amber,.035)
    box(swing,(xmid,-1.348,.94),(.59,.028,.732),paint,.027)
    box(swing,(xmid+.194,-1.369,1.20),(.135,.026,.036),black,.008)
for i in range(12):
    x=-1.25+i*.058
    box(swing,(x,-1.373,.91),(.027,.017,.38),dark,.008)
for x in (-1.35,.41,.97):
    for z in (.55,1.27):bolt(swing,(x,-1.376,z),(0,-1,0),.025)
# Engine access panel on the left rear shoulder, graphic stripe, fine cooling slots.
sidegrille=[(-1.89,.72),(-1.73,.65),(-.79,.65),(-.77,1.13),(-1.68,1.16),(-1.88,1.05)]
slab(swing,sidegrille,1.242,1.292,dark,bev=.012)
for j in range(9):
    z=.728+j*.047;framebar(swing,(-1.74,1.307,z),(-.87,1.307,z),.018,.017,ironedge)
for z in (.54,.59):
    framebar(swing,(-1.66,1.335,z),(-.81,1.335,z),.018,.017,amber)
# Radiator rear louvers, work lamps, hazard patches, exhaust and air intake.
for sy in (-1,1):
    box(swing,(-2.197,sy*.65,.79),(.08,.22,.13),black,.025)
    box(swing,(-2.232,sy*.65,.79),(.045,.15,.060),red,.018)
for j in range(9):
    box(swing,(-2.281,0,.66+j*.046),(.021,.62,.018),dark,.004)
box(swing,(-1.17,-.68,1.58),(.44,.44,.13),black,.055)
rod(swing,(-1.17,-.68,1.61),(-1.17,-.68,1.94),.098,dark,18)
pipe(swing,[(-1.17,-.68,1.90),(-1.17,-.68,2.08),(-1.22,-.68,2.16),(-1.34,-.68,2.18)],.072,iron,14)
empty("ExhaustOutlet",swing,(-1.34,-.68,2.18))
rod(swing,(-.92,-.20,1.49),(-.92,-.20,1.92),.072,dark,14)
rod(swing,(-.92,-.20,1.85),(-.92,-.20,1.99),.17,black,18,.135)
# Access steps, anti-slip pads and handrails.
for j,(x,y,z,w) in enumerate([(.79,1.37,.02,.66),(.87,1.30,.22,.79),(1.41,.96,.28,.38)]):
    box(swing,(x,y,z),(w,.32,.10),dark,.021)
    for k in range(7):
        box(swing,(x-w*.39+k*w*.13,y,z+.059),(.030,.247,.023),ironedge,.005)
box(swing,(-.38,-1.36,.23),(2.9,.28,.12),dark,.035)
pipe(swing,[(.45,-1.43,.30),(.45,-1.43,.91),(.37,-1.43,1.01),(-1.12,-1.43,1.01),(-1.24,-1.40,.92),(-1.24,-1.40,.30)],.029,paint_l)
for x in (-.40,-.83):rod(swing,(x,-1.43,.26),(x,-1.43,1.01),.026,paint_l)
pipe(swing,[(-1.63,.87,1.24),(-1.63,.87,1.73),(-1.59,.87,1.81),(-1.00,.87,1.81),(-.92,.87,1.73),(-.92,.87,1.25)],.026,steel)
# Operator station: lower shell, curved front, tinted laminated panels, rounded structural pillars.
cab=[(-.83,.22),(1.39,.22),(1.49,.56),(1.48,.83),(1.21,1.93),(.99,2.045),(-.715,2.045),(-.84,1.88)]
# Hollow cab sill: two side walls with a forward kick panel around the footwell.
sill=[(-.83,.21),(1.42,.21),(1.49,.52),(1.43,.75),(-.83,.68)]
for lo,hi in ((.357,.414),(1.365,1.425)):
    slab(swing,sill,lo,hi,dark,bev=.018)
box(swing,(1.397,.89,.50),(.072,1.02,.43),dark,.021)
box(swing,(1.35,.89,.57),(.048,.70,.19),rub,.014)
for j in range(11):
    box(swing,(1.32,.65+j*.048,.57),(.018,.016,.137),black,.002)
box(swing,(.23,.892,.28),(2.14,1.10,.16),black,.040)
box(swing,(-.735,.892,1.04),(.14,1.09,1.44),dark,.055)
roof=[(-.83,1.925),(-.79,2.04),(-.70,2.105),(.96,2.105),(1.25,1.99),(1.28,1.915),(.98,1.96),(-.64,1.98)]
slab(swing,roof,.31,1.475,dark,bev=.039)
box(swing,(-.05,.903,2.088),(1.52,1.03,.072),paint,.061)
for s,y in [(-1,.377),(1,1.408)]:
    fore=(1.46,y,.66); aft=(1.17,y,1.94)
    framebar(swing,fore,aft,.071,.064,dark)
    framebar(swing,(-.73,y,.66),(-.73,y,1.96),.088,.070,dark)
    framebar(swing,(-.19,y,.67),(-.19,y,1.99),.049,.061,dark)
    framebar(swing,(-.73,y,.68),(1.45,y,.68),.062,.067,dark)
    rearwin=[(-.674,.73),(-.245,.73),(-.242,1.94),(-.677,1.94)]
    window=[(-.14,.741),(1.411,.741),(1.142,1.915),(.969,1.966),(-.14,1.962)]
    slab(swing,rearwin,y-.007,y+.007,glass,bev=0)
    slab(swing,window,y-.007,y+.007,glass,bev=0)
# Driver's side sliding sash and trim details in the front-left third-person view.
for z in (1.205,1.238):
    framebar(swing,(-.17,1.429,z),(1.27,1.429,z),.018,.022,dark)
framebar(swing,(.53,1.427,1.235),(.53,1.427,1.965),.026,.023,dark)
box(swing,(-.29,1.461,.893),(.18,.049,.055),black,.014)
for x in (-.52,.12,.84):
    box(swing,(x,1.44,.47),(.43,.026,.29),dark,.028)
for x in (-.56,.61):bolt(swing,(x,1.46,.47),(0,1,0),.026)
# Front glazing follows raked windscreen profile; thin edge plus black wiper.
def quad(ob,verts,mat):
    mesh(ob,verts,[(0,1,2,3)],mat)
quad(swing,[(1.443,.415,.71),(1.443,1.373,.71),(1.165,1.373,1.917),(1.165,.415,1.917)],glass)
pipe(swing,[(1.448,.39,.707),(1.450,1.384,.707)],.029,dark)
pipe(swing,[(1.171,.39,1.926),(1.171,1.385,1.926)],.033,dark)
pipe(swing,[(1.419,.58,.85),(1.359,.838,1.10),(1.349,1.019,1.17)],.010,black)
pipe(swing,[(1.336,.83,1.21),(1.380,1.24,1.03)],.016,black)
for y in (.475,1.32):
    box(swing,(1.162,y,2.02),(.128,.201,.12),dark,.029)
    box(swing,(1.228,y,2.02),(.018,.161,.077),light,.010)
    for k in range(4): box(swing,(1.243,y-.055+k*.036,2.02),(.008,.005,.060),white,.001)
# Mirror, convex rear-view mirror bracket and amber strobe on roof.
pipe(swing,[(.91,1.40,1.85),(.91,1.57,1.88),(.88,1.68,1.88),(.80,1.74,1.83)],.015,black)
box(swing,(.784,1.745,1.786),(.084,.20,.16),dark,.026)
box(swing,(.739,1.745,1.79),(.010,.161,.122),silver,.009)
rod(swing,(-.53,.52,2.095),(-.53,.52,2.147),.083,dark,18)
rod(swing,(-.53,.52,2.145),(-.53,.52,2.245),.064,orange,18,.054)
# Rubberised floor grooves, suspended seat, bolsters, armrests and steering pedals.
box(swing,(.27,.89,.38),(2.00,.96,.08),rub,.029)
for i in range(13):box(swing,(.35+i*.067,.886,.427),(.023,.78,.014),black,.004)
box(swing,(-.40,.897,.50),(.62,.56,.15),dark,.036)
for z in (.537,.578,.619,.66):box(swing,(-.4,.897,z),(.58,.53,.037),rub,.033)
box(swing,(-.32,.897,.73),(.73,.53,.146),seat,.080)
for sy in (-1,1):
    box(swing,(-.33,.897+sy*.256,.80),(.61,.084,.133),seat,.039)
box(swing,(-.635,.897,1.054),(.145,.54,.59),seat,.069,-.09)
for j in range(4):
    box(swing,(-.550,.897,.879+j*.096),(.032,.405,.076),seat,.026,-.09)
box(swing,(-.667,.897,1.416),(.166,.365,.173),seat,.056,-.09)
for side,y in [('L',1.19),('R',.56)]:
    box(swing,(-.03,y,.65),(.72,.18,.21),dark,.056)
    box(swing,(-.084,y,.80),(.44,.156,.09),rub,.038)
    box(swing,(.369,y,.635),(.30,.217,.15),dark,.034)
    joy=empty("Joystick"+side,swing,(.39,y,.68))
    for i in range(4):
        rod(joy,(0,0,i*.027),(0,0,i*.027+.032),.086-i*.009,rub,14,.068-i*.008)
    pipe(joy,[(0,0,.086),(-.010,0,.16),(-.043,0,.26)],.022,steel,12)
    handle=[(-.10,.175),(-.048,.172),(.016,.270),(.021,.345),(-.007,.373),(-.066,.36),(-.088,.306)]
    slab(joy,handle,-.037,.037,black,bev=.013)
    box(joy,(-.036,0,.36),(.043,.051,.016),orange if side=='R' else red,.006)
    for j in range(3):
        box(joy,(-.048,(-1 if side=='L' else 1)*.038,.225+j*.028),(.038,.004,.013),rub,.002)
# Independent left and right travel rockers. Each cast pedal rotates about a real transverse pin.
for side,y in (("L",1.025),("R",.751)):
    x,z=.797,.518
    box(swing,(x,y,.445),(.232,.218,.032),dark,.013)
    for sign in (-1,1):
        bracket=[(x-.103,.459),(x-.093,.477),(x-.038,.483),(x-.018,z+.014),
                 (x+.022,z+.015),(x+.050,.473),(x+.096,.466),(x+.096,.454)]
        slab(swing,bracket,y+sign*.106-.009,y+sign*.106+.009,ironedge,bev=.004)
        bolt(swing,(x-.085,y+sign*.087,.463),(0,0,1),.014,steel)
    axley(swing,(x,y,z),.020,.242,steel,18)
    pedal=empty("Pedal"+side,swing,(x,y,z))
    pedal.rotation_euler.y=-.14
    axley(pedal,(0,0,0),.032,.18,dark,18)
    sole=[(-.182,-.065),(-.157,-.090),(.124,-.096),(.191,-.076),(.202,-.047),
          (.202,.055),(.179,.081),(.116,.096),(-.157,.090),(-.182,.064)]
    slab(pedal,sole,-.003,.022,ironedge,axis="z",bev=.007)
    for lo,hi in ((-.170,-.021),(.016,.187)):
        pad=[(lo,-.066),(lo+.016,-.080),(hi-.018,-.080),(hi,-.061),
             (hi,.061),(hi-.018,.080),(lo+.016,.080),(lo,.066)]
        slab(pedal,pad,.022,.035,rub,axis="z",bev=.004)
        for k in range(4):
            cx=lo+.021+(hi-lo-.046)*k/3
            box(pedal,(cx,0,.038),(.008,.126,.008),ironedge,.002)
    for sy in (-1,1):
        bolt(pedal,(-.004,sy*.071,.029),(0,0,1),.009,steel)
    for px,direction in ((.153,1),(-.133,-1)):
        slab(pedal,[(px+.012*direction,0),(px-.009*direction,.017),(px-.009*direction,-.017)],
             .042,.044,paint_l,axis="z",bev=0)
# Cab instrument display angled towards the operator (readable from rear).
rod(swing,(.88,.475,.51),(.88,.475,.87),.029,black)
box(swing,(.857,.499,.948),(.077,.244,.243),dark,.025,-.12)
box(swing,(.814,.499,.957),(.013,.198,.173),screen,.007,-.12)
# Independent UV-mapped faces keep the cab instruments readable and the mirror reactive.
def cab_face(name,center,width,height,tilt,material):
    cx,cy,cz=center
    horizontal=Vector((0,-1,0))
    vertical=Vector((math.sin(tilt),0,math.cos(tilt)))
    uv=[(0,0),(1,0),(1,1),(0,1)]
    vertices=[tuple(Vector(center)+horizontal*((u-.5)*width)+vertical*((v-.5)*height)) for u,v in uv]
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(vertices,[],[(0,1,2,3)])
    mesh.materials.append(MATERIALS[material])
    layer=mesh.uv_layers.new(name="Display UV")
    for i,coord in enumerate(uv): layer.data[i].uv=coord
    face=bpy.data.objects.new(name,mesh)
    bpy.context.scene.collection.objects.link(face)
    face.parent=swing
    return face
display_mat=surface("Industrial LCD face","ECEFE6",.32,.03)
img=bpy.data.images.load(str(ROOT/"models"/"textures"/"cab-display.png"));img.pack()
nt=MATERIALS[display_mat].node_tree
tex=nt.nodes.new("ShaderNodeTexImage");tex.image=img
panel_bs=nt.nodes.get("Principled BSDF");panel_bs.inputs["Emission Strength"].default_value=.27
nt.links.new(tex.outputs["Color"],panel_bs.inputs["Base Color"]);nt.links.new(tex.outputs["Color"],panel_bs.inputs["Emission Color"])
cab_face("CabDisplay",(.803,.499,.957),.193,.165,-.12,display_mat)
cab_face("CabMirror",(.731,1.745,1.79),.155,.119,0,silver)
pipe(swing,[(1.22,1.51,.33),(1.20,1.51,.94),(1.16,1.51,1.07),(1.10,1.44,1.10)],.026,paint_l)
# Boom foot, bushed pins and linework. Pins pass through both lifting lugs.
for y in (-.77,-.13):
    lug=[(.41,.24),(.45,.51),(.66,.84),(.77,.905),(.90,.90),(1.04,.80),(1.22,.29),(1.16,.23)]
    slab(swing,lug,y-.063,y+.063,paint,bev=.023)
def joint(ob,x,z,w,r):
    axley(ob,(x,0,z),r,w,ironedge,24)
    for s in (-1,1):
        axley(ob,(x,s*(w/2+.010),z),r*.82,.028,dark,24)
        axley(ob,(x,s*(w/2+.034),z),r*.61,.030,steel,20)
        bolt(ob,(x,s*(w/2+.056),z),(0,s,0),r*.255,ironedge)
# Rises through a shallow swan-neck, then tapers to the stick pin.
boom_profile=[(-.20,-.09),(-.14,-.20),(.08,-.23),(.59,-.14),(1.66,.27),(2.12,.34),(2.59,.27),(3.62,-.035),(4.57,-.18),(4.74,-.16),(4.89,-.055),(4.91,.079),(4.83,.183),(4.58,.242),(3.77,.44),(2.69,.747),(2.27,.829),(1.90,.815),(1.58,.715),(.61,.349),(.05,.204),(-.14,.16)]
slab(boom,boom_profile,-.213,.213,paint,bev=.031)
for s in (-1,1):
    cheek=[(-.17,-.11),(-.03,-.184),(.18,-.160),(.86,.061),(1.13,.244),(.84,.238),(.04,.137),(-.11,.131)]
    slab(boom,cheek,min(s*.209,s*.244),max(s*.209,s*.244),paint_l,bev=.012)
    cheek2=[(4.17,-.079),(4.57,-.168),(4.74,-.136),(4.866,-.047),(4.87,.072),(4.81,.145),(4.62,.180),(4.26,.214)]
    slab(boom,cheek2,min(s*.207,s*.242),max(s*.207,s*.242),paint_l,bev=.012)
    # Small recessed weld bead runs along boom flanks.
    pipe(boom,[(.53,s*.207,-.12),(1.72,s*.207,.295),(2.15,s*.207,.36),(2.61,s*.207,.29),(3.75,s*.207,-.03),(4.42,s*.207,-.14)],.010,amber,6)
joint(boom,0,0,.70,.139)
joint(boom,4.72,0,.61,.145)
# Hard steel hydraulic tubes, clamped along dorsal surface, curling to flexible whips.
for i,y in enumerate((-.14,-.052,.045,.135)):
    outlet=(-.190,-.125,.125,.190)[i]
    points=[(.28,y,.35),(.58,y,.43),(1.61,y,.82),(1.95,y,.91),(2.27,y,.92),(2.68,y,.84),(3.76,y,.53),(3.87,(y+outlet)*.5,.505),(4.01,outlet,.485)]
    pipe(boom,points,.018 if i%2 else .022,steel if i in (1,2) else dark,9)
    pipe(boom,[(4.01,outlet,.485),(4.16,outlet,.485),(4.26,outlet,.55),(4.32,outlet,.63),(4.46,outlet,.65),(4.55,outlet,.52),(4.57,outlet,.36),(4.65,outlet,.285)],.024,rub,9)
for x,z in [(1.08,.65),(2.08,.92),(3.08,.737),(3.89,.509)]:
    box(boom,(x,0,z),(.068,.36,.045),dark,.008)
    for y in(-.165,.165):bolt(boom,(x,y,z+.026),(0,0,1),.018)
# Electrical loom and hose spirals at the foot.
for i in range(3):
    y=-.34-i*.073
    pipe(swing,[(.1,y,.53),(.43,y,.50),(.55,y,.63),(.56,y,.91),(.66,y,1.06),(.83,y,1.13),(.98,y,1.14)],.032,rub,10)
# Stick is a tapered welded box with dark grease and steel at its pin bosses.
stick_profile=[(-.47,-.075),(-.51,.21),(-.46,.44),(-.32,.50),(-.08,.32),(.33,.271),(1.47,.179),(2.36,.116),(2.67,.134),(2.76,.047),(2.756,-.094),(2.64,-.173),(2.45,-.146),(1.50,-.162),(.84,-.193),(.23,-.239),(-.06,-.198)]
def slice_profile(poly,cut,side):
    out=[]
    for i,a in enumerate(poly):
        b=poly[(i+1)%len(poly)]
        f=(a[0]-cut)*side;g=(b[0]-cut)*side
        if f>=0:out.append(a)
        if f*g<0:out.append((cut,a[1]+(b[1]-a[1])*f/(f-g)))
    return out
slab(stick,slice_profile(stick_profile,1.86,-1),-.162,.162,paint,bev=.015)
bored_section(stick,slice_profile(slice_profile(stick_profile,1.86,1),2.40,-1),(2.20,.075),-.162,.162,.052,paint)
bored_section(stick,slice_profile(stick_profile,2.40,1),(2.62,0),-.162,.162,.052,paint)
for s in (-1,1):
    sh=[(1.91,-.133),(2.47,-.154),(2.65,-.163),(2.73,-.064),(2.716,.066),(2.61,.11),(2.35,.091)]
    bored_section(stick,sh,(2.62,0),min(.157*s,.176*s),max(.157*s,.176*s),.052,paint_l)
    pipe(stick,[(.25,s*.17,-.18),(.91,s*.17,-.16),(1.54,s*.17,-.13),(2.31,s*.17,-.115)],.009,amber,6)
for y in (-.13,.13):
    pipe(stick,[(.11,y,.316),(.22,y,.343),(.49,y,.318),(1.73,y,.235),(2.10,y,.211)],.018,steel,9)
    pipe(stick,[(.10,y,.316),(-.03,y,.43),(-.115,y,.49),(-.20,y,.48),(-.29,y,.38)],.024,rub,8)
for x,z in [(.80,.30),(1.52,.255),(1.98,.216)]:
    box(stick,(x,0,z),(.048,.25,.038),dark,.01)
# A through-pin traverses the bored stick and bucket ears; the wider retainers are outboard.
axley(stick,(2.62,0,0),.050,.584,steel,36)
for sign in (-1,1):
    bush(stick,2.62,0,sign*.255,.112,.051,.022,ironedge)
    axley(stick,(2.62,sign*.284,0),.083,.026,dark,32)
    bolt(stick,(2.62,sign*.303,0),(0,sign,0),.046,steel)
# The stick ram bears on a raised boom saddle and an extended, bushed tail yoke.
for sign in (-1,1):
    y=sign*.160
    pedestal=[(1.23,.62),(1.25,.83),(1.39,1.24),(1.46,1.35),(1.56,1.375),
              (1.64,1.32),(1.67,1.23),(1.82,.78),(1.89,.715)]
    bored_section(boom,pedestal,(1.52,1.27),y-.028,y+.028,.065,paint)
    tail=[(-.963,.079),(-.993,.163),(-.957,.249),(-.862,.284),(-.63,.339),
          (-.36,.455),(-.18,.314),(-.15,.109),(-.44,.055),(-.819,.056)]
    bored_section(stick,tail,(-.887,.165),y-.026,y+.026,.065,paint_l)
axley(boom,(1.52,0,1.27),.063,.415,steel,32)
axley(stick,(-.887,0,.165),.063,.415,steel,32)
# Wide open digging bucket: curved rear wrapper, side cutters, mouth, replaceable teeth.
outside=[(.28,.087),(.451,-.047),(.564,-.242),(.576,-.440),(.489,-.642),(.301,-.799),(.054,-.878),(-.252,-.884),(-.594,-.818)]
inside=[(-.574,-.744),(-.242,-.812),(.033,-.808),(.255,-.738),(.421,-.600),(.499,-.423),(.493,-.269),(.394,-.099),(.235,.026)]
slab(bucket,outside+inside,-.505,.505,bowl_steel,bev=.009)
side=[(-.64,-.802),(-.54,-.672),(-.37,-.581),(-.17,-.37),(-.066,-.173),(.026,-.040),(.262,.06),(.452,-.075),(.55,-.252),(.56,-.449),(.468,-.647),(.293,-.805),(.053,-.87),(-.25,-.882)]
for s in (-1,1):
    slab(bucket,side,min(s*.50,s*.54),max(s*.50,s*.54),cheek_steel,bev=.009)
    lip=[(-.65,-.805),(-.592,-.682),(-.405,-.584),(-.251,-.416),(-.181,-.444),(-.344,-.632),(-.493,-.767)]
    slab(bucket,lip,min(s*.539,s*.565),max(s*.539,s*.565),cutting_steel,bev=.005)
    for x,z in [(-.41,-.647),(-.286,-.518)]:bolt(bucket,(x,s*.571,z),(0,s,0),.028,steel)
for y in (-.38,-.19,0,.19,.38):
    runner=[(.553,-.24),(.575,-.42),(.495,-.64),(.31,-.81),(.063,-.891),(-.29,-.895),(-.323,-.874),(.053,-.858),(.28,-.784),(.457,-.621),(.527,-.423),(.521,-.26)]
    slab(bucket,runner,y-.026,y+.026,cutting_steel,bev=.004)
    tooth=[(-.773,-.80),(-.75,-.835),(-.569,-.846),(-.486,-.815),(-.50,-.747),(-.577,-.744)]
    slab(bucket,tooth,y-.054,y+.054,cutting_steel,bev=.007)
    bolt(bucket,(-.548,y,-.751),(0,0,1),.022,steel)
cut=[(-.66,-.824),(-.56,-.846),(-.460,-.81),(-.49,-.745),(-.585,-.748)]
slab(bucket,cut,-.544,.544,cutting_steel,bev=.008)
# Drop the rolled upper lip below the approach envelope of the push links.
# The cutting edge, belly, payload floor and five teeth retain their profiles.
def ease(value):
    t=min(1.,max(0.,value))
    return t*t*(3-2*t)
bucket_verts=buf(bucket)[0]
for i,(x,y,z) in enumerate(bucket_verts):
    relief=.188*ease((x-.12)/.14)*ease((z+.45)/.42)
    bucket_verts[i]=(x,y,z-relief)
# Closed bucket four-bar. The paired rocker and push links sit outside the stick cheek plates.
rocker_span=.733
link_span=.757
rocker=empty("BucketRocker",stick,(2.20,0,.075))
pushlink=empty("BucketLink",rocker,(rocker_span,0,0))
pushlink["span"]=link_span
coupler_pin=empty("BucketCouplerPin",bucket,(.35,0,.054))
def link_plates(frame,span,lateral,radius,coat):
    outline=[(-radius*.8,-radius*.55),(0,-radius),(.12,-radius*.68),(span-.12,-radius*.61),
             (span,-radius),(span+radius*.82,-radius*.58),(span+radius*.95,0),(span+radius*.80,radius*.62),
             (span,radius),(.14,radius*.67),(0,radius),(-radius*.85,radius*.52)]
    for sign in (-1,1):
        y=sign*lateral
        double_bore(frame,outline,(0,0),(span,0),y-.027,y+.027,.060,coat)
        for x in (0,span):
            bush(frame,x,0,y,.0599,.051,.064,ironedge)
link_plates(rocker,rocker_span,.212,.081,paint_l)
link_plates(pushlink,link_span,.283,.071,ironedge)
axley(rocker,(0,0,0),.050,.525,steel,32)
axley(rocker,(rocker_span,0,0),.050,.650,steel,32)
for sign in (-1,1):
    y=sign*.148
    bored_section(stick,[(.005,.26),(-.019,.54),(.063,.617),(.148,.55),(.22,.27)],(.065,.53),y-.022,y+.022,.051,paint)
    bored_section(stick,[(2.055,-.055),(2.095,.085),(2.181,.154),(2.251,.140),(2.319,-.015),(2.325,-.125)],(2.20,.075),y-.026,y+.026,.051,paint)
    ear=[(-.072,-.088),(-.108,.034),(-.051,.132),(.089,.164),(.29,.147),(.375,.147),
         (.434,.089),(.442,-.047),(.469,-.224),(.347,-.242),(.17,-.087)]
    double_bore(bucket,ear,(0,0),(.35,.054),sign*.215-.026,sign*.215+.026,.051,dark)
axley(bucket,(.35,0,.054),.050,.657,steel,32)
axley(stick,(.065,0,.53),.050,.374,steel,32)
# Drive the native Blender model too. The bucket angle determines the physical four-bar assembly mode.
def prop_driver(fcurve,variables,expression):
    dr=fcurve.driver;dr.type='SCRIPTED'
    for name,obj,path in variables:
        v=dr.variables.new();v.name=name;v.type='SINGLE_PROP';v.targets[0].id=obj;v.targets[0].data_path=path
    dr.expression=expression
for key,expression in [('link_dx','.42+.35*cos(t)+.054*sin(t)'),('link_dz','-.075-.35*sin(t)+.054*cos(t)')]:
    bucket[key]=0.0
    prop_driver(bucket.driver_add('["'+key+'"]'),[('t',bucket,'rotation_euler[1]')],expression)
prop_driver(rocker.driver_add('rotation_euler',1),[('x',bucket,'["link_dx"]'),('z',bucket,'["link_dz"]')],
            '-atan2(z,x)-acos(max(-1,min(1,(x*x+z*z+.733**2-.757**2)/(1.466*sqrt(x*x+z*z)))))')
link_track=pushlink.constraints.new('DAMPED_TRACK')
link_track.target=coupler_pin;link_track.track_axis='TRACK_X'
limit=bucket.constraints.new('LIMIT_ROTATION')
limit.name="铲斗销轴机械限位";limit.owner_space='LOCAL'
limit.use_limit_y=True;limit.min_y=-rad(134);limit.max_y=rad(30);limit.use_transform_limit=True
bucket["min_angle_deg"]=-30;bucket["max_angle_deg"]=134

def gland_ring(ob,x0,x1,y,outer,bore,mat):
    n=36;verts=[]
    for x,r in ((x0,outer),(x1,outer),(x1,bore),(x0,bore)):
        verts.extend((x,y+r*math.cos(k*TAU/n),r*math.sin(k*TAU/n)) for k in range(n))
    faces=[]
    for a in range(4):
        for i in range(n):
            j=(i+1)%n;b=(a+1)%4
            faces.append((a*n+i,a*n+j,b*n+j,b*n+i))
    mesh(ob,verts,faces,mat)

# Struts originate at A (barrel) and B (piston head). Two lift rams straddle the boom.
def cylinder(prefix,a_pa,a_xyz,b_pa,b_xyz,length,offsets,r):
    a=empty(prefix+"HydA",a_pa,a_xyz); b=empty(prefix+"HydB",b_pa,b_xyz)
    barrel=empty(prefix+"Barrel",a_pa,a_xyz); piston=empty(prefix+"Rod",b_pa,b_xyz)
    shaft=empty(prefix+"Shaft",piston,(.07,0,0))
    shaft["gland"]=length+.055;shaft["overlap"]=.030;shaft["eye_offset"]=.07
    d=shaft.driver_add('scale',0).driver;d.type='SCRIPTED'
    v=d.variables.new();v.name="length";v.type='LOC_DIFF';v.targets[0].id=a;v.targets[1].id=b
    d.expression=f"max(.02,length-{length+.055+.07-.030:.6f})"
    for y in offsets:
        if prefix in ("Bucket","Stick"):bush(barrel,0,0,y,r,.051 if prefix=="Bucket" else .065,r*1.75,paint)
        else:
            axley(barrel,(0,y,0),r*.97,r*1.65,paint,18)
            axley(barrel,(0,y,0),r*.53,r*1.95,steel,16)
        rod(barrel,(.078 if prefix in ("Stick","Bucket") else .045,y,0),(.19,y,0),r*.70,paint,18,r)
        rod(barrel,(.18,y,0),(length,y,0),r,paint,20)
        gland_ring(barrel,length-.07,length+.036,y,r*1.09,r*.55+.0017,dark)
        gland_ring(barrel,length+.036,length+.055,y,r*.92,r*.55+.0014,steel)
        rod(shaft,(0,y,0),(1,y,0),r*.55,silver,20)
        rod(piston,(.075 if prefix in ("Stick","Bucket") else .008,y,0),(.13,y,0),r*.82,ironedge,18,r*.60)
        if prefix in ("Bucket","Stick"):bush(piston,0,0,y,r,.051 if prefix=="Bucket" else .065,r*1.75,paint)
        else:
            axley(piston,(0,y,0),r*.97,r*1.65,paint,18)
            axley(piston,(0,y,0),r*.49,r*1.89,steel,16)
        for x in (.24,length-.19):
            rod(barrel,(x,y,r*.81),(x,y,r*1.24),r*.27,steel,8)
        pipe(barrel,[(.22,y,r*1.22),(.28,y,r*1.35),(length-.23,y,r*1.35),(length-.18,y,r*1.18)],r*.102,dark,8)
    return a,b,barrel,piston
struts=[
    cylinder("BoomHyd"[:-3],swing,(1.39,-.45,.33),boom,(2.06,0,.41),1.21,[-.317,.317],.099),
    cylinder("Stick",boom,(1.52,0,1.27),stick,(-.887,0,.165),2.24,[0],.107),
    cylinder("Bucket",stick,(.065,0,.53),rocker,(rocker_span,0,0),1.405,[0],.080)
]
# Side markings as flattened, fully editable Blender font geometry. Both sides have true outward normals.
bold_path="/System/Library/Fonts/Supplemental/Arial Bold.ttf"
condensed_path="/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf"
font=bpy.data.fonts.load(bold_path) if Path(bold_path).exists() else None
condensed=bpy.data.fonts.load(condensed_path) if Path(condensed_path).exists() else font
def label(parent,text,pos,size,side,mat,face=None,filename="Livery"):
    curve=bpy.data.curves.new(filename,"FONT");curve.body=text;curve.align_x="CENTER";curve.align_y="CENTER"
    curve.size=size;curve.resolution_u=3;curve.space_character=1.06;curve.fill_mode="BOTH"
    if face: curve.font=face
    ob=bpy.data.objects.new(filename+" "+text,curve);bpy.context.scene.collection.objects.link(ob);ob.parent=parent;ob.location=pos
    u=Vector((-side,0,0));v=Vector((0,0,1));w=u.cross(v)
    ob.rotation_euler=Matrix((u,v,w)).transposed().to_euler();curve.materials.append(MATERIALS[mat])
    bpy.context.view_layer.objects.active=ob;ob.select_set(True)
    bpy.ops.object.convert(target='MESH');ob.select_set(False)
for s in (-1,1):
    label(boom,"TERRA",(2.24,s*.218,.554),.275,s,dark,font)
    for k in range(3):
        x=1.55-k*.096 if s==1 else 2.99+k*.096
        stripe=[(x,.422),(x+.046,.424),(x+.17,.672),(x+.122,.67)]
        slab(boom,stripe,min(s*.214,s*.220),max(s*.214,s*.220),dark,bev=0)
label(swing,"EX220",(-1.24,1.337,.464),.155,1,white,condensed)
label(swing,"EX220",(.82,-1.367,.947),.227,-1,dark,condensed)
label(swing,"TERRA",(-.26,-1.367,.969),.140,-1,dark,font)
# Warning decals with black slash on yellow, handhold markings and access door striping.
for x,y,z,s in [(1.01,1.454,.47,1),(.56,-1.372,.64,-1),(-.27,1.449,.48,1)]:
    box(swing,(x,y,z),(.114,.011,.064),white,.003)
    for j in range(2):
        box(swing,(x-.030+j*.044,y+s*.007,z+.003),(.017,.007,.048),orange,.002,-.46)
for s in (-1,1):
    label(stick,"220",(1.20,s*.166,.02),.105,s,dark,condensed)
for ob in list(GROUPS):finish(ob)
# All rigid transform origins stay unscaled, suitable for direct runtime joint articulation.
boom.rotation_euler.y=-rad(38);stick.rotation_euler.y=rad(108);bucket.rotation_euler.y=-rad(73)
bpy.context.view_layer.update()
for a,b,barrel,piston in struts:
    for origin,target,piece in [(a,b,barrel),(b,a,piston)]:
        to=piece.parent.matrix_world.inverted()@target.matrix_world.translation-piece.location
        # Local lift cylinders always run in the parent's sagittal plane (same Y).
        piece.rotation_euler.y=-math.atan2(to.z,to.x)
bpy.context.view_layer.update()
bpy.context.scene.unit_settings.system="METRIC"
bpy.context.scene.name="EX220 • articulated excavator"
# Render-independent stock materials suitable for editing or realtime export.
for obj in bpy.context.selected_objects:obj.select_set(False)
bpy.context.view_layer.objects.active=base
(ROOT/"dist"/"assets").mkdir(exist_ok=True,parents=True)
out=ROOT/"models"/"EX220.blend"
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out),compress=True)
bpy.ops.export_scene.gltf(filepath=str(ROOT/"dist"/"assets"/"machine.glb"),export_format="GLB",export_yup=True,export_animations=False,export_extras=True,export_image_format="AUTO")
print("EX220 completed", sum(len(x.data.polygons) for x in bpy.context.scene.objects if x.type=="MESH"), "faces")
