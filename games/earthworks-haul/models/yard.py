"""Build the construction yard in Blender. Run with Blender --background --python yard.py."""
import math
import random
import json
from collections import defaultdict
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "dist" / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = random.Random(9453)
TEXTURES=ROOT/"models"/"textures"/"yard"
colliders=[]

def obstacle(center,size,yaw=0):
    colliders.append({"center":list(center),"size":list(size),"yaw":yaw})

def photo(name):
    img=bpy.data.images.load(str(TEXTURES/name),check_existing=True)
    img.pack()
    return img


def linear(col):
    def f(v):
        v = int(v,16)/255
        return v/12.92 if v < .04045 else ((v+.055)/1.055)**2.4
    return [f(col[i:i+2]) for i in (0,2,4)]+[1]


def mat(name, col, roughness=.82, metal=0, image=None, bump=None, normal_strength=.68):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = linear(col)
    p.inputs["Metallic"].default_value = metal
    p.inputs["Roughness"].default_value = roughness
    m.diffuse_color = linear(col)
    if image:
        tex = m.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = image
        m.node_tree.links.new(tex.outputs["Color"],p.inputs["Base Color"])
    if bump:
        tex = m.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = bump
        bump.colorspace_settings.name = "Non-Color"
        normal = m.node_tree.nodes.new("ShaderNodeNormalMap")
        normal.inputs["Strength"].default_value = normal_strength
        m.node_tree.links.new(tex.outputs["Color"],normal.inputs["Color"])
        m.node_tree.links.new(normal.outputs["Normal"],p.inputs["Normal"])
    return m


# CC0 scan from Poly Haven, Brown Mud Dry, packed into both the blend and GLB.
ground_image=bpy.data.images.load(str(ROOT/"models"/"textures"/"brown_mud_dry_diff_1k.jpg"))
ground_normal=bpy.data.images.load(str(ROOT/"models"/"textures"/"brown_mud_dry_nor_gl_1k.jpg"))
ground_image.pack(); ground_normal.pack()
soil = mat("Graded earth · ochre", "99815f", .94, image=ground_image,bump=ground_normal)
earth = [mat("Spoil · "+str(i), color,.96) for i,color in enumerate(("9d8060","ac906b","997e5e","a98a66"))]
dirt_load=mat("Damp excavated clay","73563a",.98,image=photo("excavated_soil_wall_Diffuse.jpg"),bump=photo("excavated_soil_wall_nor_gl.jpg"),normal_strength=.55)
aggregate=mat("Stockpiled coarse aggregate","95836b",.96,image=photo("sandy_gravel_02_Diffuse.jpg"),bump=photo("sandy_gravel_02_nor_gl.jpg"),normal_strength=.86)
cladding=mat("Oxidised ribbed hoarding","89948d",.79,.29,photo("worn_corrugated_iron_Diffuse.jpg"),photo("worn_corrugated_iron_nor_gl.jpg"))
bark=mat("Willow bark","726852",.94,image=photo("tree_small_02_branch_diff.jpg"))
foliage=mat("Scanned leaf sprays","718456",.96,image=photo("leaf-sprays.png"))
foliage.use_backface_culling=False
fshader=foliage.node_tree.nodes.get("Principled BSDF")
fshader.inputs["Specular IOR Level"].default_value=.10
fsample=next(n for n in foliage.node_tree.nodes if n.type=="TEX_IMAGE")
cut=foliage.node_tree.nodes.new("ShaderNodeMath")
cut.operation="GREATER_THAN";cut.inputs[1].default_value=.32
foliage.node_tree.links.new(fsample.outputs["Alpha"],cut.inputs[0])
foliage.node_tree.links.new(cut.outputs[0],fshader.inputs["Alpha"])

concrete=mat("Formwork · cast concrete","a4a397",.94,image=photo("concrete_slab_wall_Diffuse.jpg"),bump=photo("concrete_slab_wall_nor_gl.jpg"),normal_strength=.65)
porous = mat("Concrete shade","888a80",.94)
metal = mat("Galvanised steel","9b9e98",.48,.53)
dark = mat("Gunmetal","505654",.70,.55)
rebar = mat("Weathered rebar","79594b",.82,.42)
crane = mat("Tower ochre enamel","d3a13e",.60,.35)
hoist = mat("Hoist housing","8d8777",.69,.34)
white = mat("Pale safety enamel","e5dcc4",.69,.14)
orange = mat("Vermilion polymer","e36535",.74)
rubber = mat("Rubber feet","47463c",.91)
teal = mat("Site cabin cladding","688582",.82,.21)
window = mat("Dark reflective glazing","40545c",.27,.52)
ply=mat("Weathered timber","887855",.90,image=photo("weathered_planks_Diffuse.jpg"))
mark = mat("Survey lime","d3c4a3",.94)

class Geometry:
    def __init__(self):
        self.coords = []
        self.faces = []
        self.uv = []
    def face(self, points, scale=4.0):
        pts = [tuple(p) for p in points]
        index = len(self.coords)
        self.coords.extend(pts)
        self.faces.append(tuple(range(index,index+len(pts))))
        n = (Vector(pts[1])-Vector(pts[0])).cross(Vector(pts[2])-Vector(pts[0]))
        axis = max(range(3),key=lambda k:abs(n[k]))
        a,b = ((1,2),(0,2),(0,1))[axis]
        self.uv.extend([(p[a]/scale,p[b]/scale) for p in pts])


groups = defaultdict(Geometry)

def face(material, points):
    groups[material].face(points)

def box(c, dims, m, yaw=0):
    dx,dy,dz=[v*.5 for v in dims]
    co,si=math.cos(yaw),math.sin(yaw)
    def pos(a,b,d):
        return (c[0]+a*co-b*si,c[1]+a*si+b*co,c[2]+d)
    v=[pos(a,b,d) for d in (-dz,dz) for a,b in ((-dx,-dy),(dx,-dy),(dx,dy),(-dx,dy))]
    for ids in ((3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)):
        face(m,[v[i] for i in ids])


def rod(a,b,r1,m,r2=None,n=8,cap=True):
    p,q=Vector(a),Vector(b)
    d=(q-p).normalized()
    u=d.cross(Vector((0,0,1)) if abs(d.z)<.85 else Vector((0,1,0))).normalized()
    v=d.cross(u)
    r2=r1 if r2 is None else r2
    rings=[[center+(u*math.cos(t*2*math.pi/n)+v*math.sin(t*2*math.pi/n))*rad for t in range(n)] for center,rad in ((p,r1),(q,r2))]
    for t in range(n):
        k=(t+1)%n
        face(m,(rings[0][t],rings[0][k],rings[1][k],rings[1][t]))
    if cap:
        face(m,rings[0][::-1])
        face(m,rings[1])
    return rings


def tube(a,b,outer,wall,m):
    outside=rod(a,b,outer,m,n=18,cap=False)
    inside=rod(b,a,outer-wall,porous,n=18,cap=False)
    # Winding reverses when direction reverses; generate coaxial rings from original vertices.
    for ring,c in zip(outside,(Vector(a),Vector(b))):
        inner=[c+(p-c)*(1-wall/outer) for p in ring]
        for j in range(len(ring)):
            k=(j+1)%len(ring)
            face(m,(ring[j],ring[k],inner[k],inner[j]))


def ellipsoid(c, radii, m, n=11, tiers=5, irregular=.1, multi=()):
    rx,ry,rz=radii
    rings=[]
    phi=rng.random()
    for j in range(1,tiers):
        lat=math.pi*j/tiers
        ring=[]
        for i in range(n):
            ang=2*math.pi*i/n+phi
            k=rng.uniform(1-irregular,1+irregular)
            ring.append((c[0]+rx*math.sin(lat)*math.cos(ang)*k,c[1]+ry*math.sin(lat)*math.sin(ang)*k,c[2]+rz*math.cos(lat)*k))
        rings.append(ring)
    def tri(p):
        face(rng.choice(multi) if multi else m,p)
    for i in range(n):
        k=(i+1)%n
        tri(((c[0],c[1],c[2]+rz),rings[0][i],rings[0][k]))
        for j in range(len(rings)-1):
            t,q=rings[j],rings[j+1]
            tri((t[k],t[i],q[i]))
            tri((q[i],q[k],t[k]))
        tri(((c[0],c[1],c[2]-rz),rings[-1][k],rings[-1][i]))


def object_from(name, geom, material):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(geom.coords,[],geom.faces)
    mesh.materials.append(material)
    mesh.update()
    uv=mesh.uv_layers.new(name="Metric projection")
    uv.data.foreach_set("uv",np.asarray(geom.uv,dtype=np.float32).ravel())
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    return obj

def isolate(name, fn, material):
    prev=groups[material]
    groups[material]=Geometry()
    fn()
    obj=object_from(name,groups[material],material)
    groups[material]=prev
    return obj

# Nine adjoining editable regular grids hold the graded pad and all stockpiles.
# Mesh vertex coordinates are already in scene metres, and object transforms stay identity.
exec(compile((ROOT/"models"/"yard_grading.py").read_text(),str(ROOT/"models"/"yard_grading.py"),"exec"))

# The loading pad uses 12.5 cm terrain. Driving and tipping use 25 cm, with
# 50 cm perimeter cells beyond the roadway. Every exposed height is the actual mesh.
COLS,ROWS=7,3
def intervals(ix,iy):
    if (ix,iy)==(1,1):return 208
    return 104 if ix<3 or iy==1 else 52

def graded_field(ix,iy,xx,yy):
    fields=grade(xx,yy)
    seg=intervals(ix,iy)
    for jx,jy,line in ((ix-1,iy,(slice(None),0)),(ix+1,iy,(slice(None),-1)),(ix,iy-1,(0,slice(None))),(ix,iy+1,(-1,slice(None)))):
        if jx<0 or jy<0 or jx>=COLS or jy>=ROWS:continue
        adjacent=intervals(jx,jy)
        if adjacent>=seg:continue
        indices=np.arange(seg+1);aligned=indices%(seg//adjacent)==0
        for field in fields:
            values=field[line]
            values[:]=np.interp(indices,indices[aligned],values[aligned])
    return fields

def terrain_tile(ix,iy):
    middle=(ix,iy)==(1,1)
    n=intervals(ix,iy)+1
    local=np.linspace(-13,13,n,dtype=np.float64)
    x,y=np.meshgrid((ix-1)*26+local,(iy-1)*26+local)
    h,wet,rock=graded_field(ix,iy,x,y)
    coords=np.column_stack((x.ravel(),y.ravel(),h.ravel()))
    ii=np.arange((n-1)*(n-1),dtype=np.int32).reshape((n-1,n-1))
    start=ii+np.arange(n-1,dtype=np.int32)[:,None]
    quads=np.stack((start,start+1,start+n+1,start+n),axis=-1).reshape(-1,4)
    name="WorkSoil" if middle else "WorkSoilTile_%d_%d"%(ix,iy)
    mesh=bpy.data.meshes.new(name+" · graded surface")
    mesh.from_pydata(coords.tolist(),[],quads.tolist())
    mesh.materials.append(soil)
    mesh.update()
    mesh.polygons.foreach_set("use_smooth",np.ones(len(mesh.polygons),dtype=bool))
    uv=mesh.uv_layers.new(name="Metric projection")
    uv.data.foreach_set("uv",(coords[quads.ravel(),:2]/4).astype(np.float32).ravel())
    # Stockpiles retain dry aggregate / newly exposed soil differences in the source model.
    road,tyre,across=road_fabric(x,y)
    road,tyre=road.ravel(),tyre.ravel()
    shoulder=(np.sin(x*.23+y*.51)*np.sin(y*.39-x*.83)).ravel()
    native_road=road*(.9+.10*shoulder)
    col=np.column_stack((1-.060*rock.ravel()-.17*wet.ravel()-.055*native_road-.17*tyre,
                         1-.072*rock.ravel()-.22*wet.ravel()-.011*native_road-.14*tyre,
                         1-.090*rock.ravel()-.255*wet.ravel()-.025*native_road-.13*tyre,
                         1.0-road)).astype(np.float32)
    colors=mesh.color_attributes.new(name="Earth tones",type='BYTE_COLOR',domain='POINT')
    colors.data.foreach_set("color",col.ravel())
    # Equal analytic normals on either side of a tile boundary avoid lighting seams.
    dhx=(grade(x+.08,y)[0]-grade(x-.08,y)[0])/.16
    dhy=(grade(x,y+.08)[0]-grade(x,y-.08)[0])/.16
    norm=np.column_stack((-dhx.ravel(),-dhy.ravel(),np.ones(n*n)))
    norm/=np.linalg.norm(norm,axis=1)[:,None]
    if hasattr(mesh,"normals_split_custom_set_from_vertices"):
        mesh.normals_split_custom_set_from_vertices(norm.tolist())
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    obj["tile_index"]=[ix,iy]
    obj["haul_surface"]=True
    obj["grid_spacing_m"]=26/(n-1)

for ix in range(COLS):
    for iy in range(ROWS):
        terrain_tile(ix,iy)

# Shared sample cache locates drains, traffic signs, post foundations and plant pads.
sample_x=np.arange(-50.,156.01,.25);sample_y=np.arange(-52.,50.01,.25)
ground_cache=grade(*np.meshgrid(sample_x,sample_y))[0].astype(np.float32)
def ground_z(x,y):
    a=np.clip((x-sample_x[0])*4,0,len(sample_x)-1.0001);b=np.clip((y-sample_y[0])*4,0,len(sample_y)-1.0001)
    i,j=int(a),int(b);u,v=a-i,b-j
    return float((1-v)*((1-u)*ground_cache[j,i]+u*ground_cache[j,i+1])+v*((1-u)*ground_cache[j+1,i]+u*ground_cache[j+1,i+1]))

# A downturned outer skirt and a narrow apron meet the photographed horizon outside the fence.
for a,b,c,d in [((-39,-39),(143,-39),(143,-52),(-39,-52)),((143,39),(-39,39),(-39,49),(143,49)),
                 ((-39,39),(-39,-39),(-49,-39),(-49,39)),((143,-39),(143,39),(155,39),(155,-39))]:
    n=round(math.dist(a,b))
    for j in range(n):
        corners=[]
        for p,q,f,outer in [(a,b,j/n,False),(a,b,(j+1)/n,False),(d,c,(j+1)/n,True),(d,c,j/n,True)]:
            gx=p[0]+(q[0]-p[0])*f;gy=p[1]+(q[1]-p[1])*f
            corners.append((gx,gy,-.14 if outer else ground_z(gx,gy)))
        groups[aggregate].face(corners[::-1])
# An unfinished reinforced concrete frame. Open bays break up its silhouette.
bx,by=-23.0,-10.5
nx,ny=3,4
bayx,bayy=4.3,4.1
def framepos(i,j): return (bx+(i-nx/2)*bayx, by+(j-ny/2)*bayy)
for i in range(nx+1):
    for j in range(ny+1):
        x,y=framepos(i,j)
        floors=3 if j<3 else 2
        height=floors*3.32
        box((x,y,height/2),(.52,.52,height),concrete)
        if j<3:
            for a,b in ((-.16,-.16),(-.16,.16),(.16,-.16),(.16,.16)):
                rod((x+a,y+b,height),(x+a,y+b,height+rng.uniform(.55,1.13)),.018,rebar,n=5)
for f in range(1,4):
    h=f*3.32
    length=(ny if f<3 else 2)*bayy
    cy=(by-ny*bayy/2)+length/2
    box((bx,cy,h-.13),(nx*bayx+.87,length+.87,.26),concrete)
    for i in range(nx+1):
        x,_=framepos(i,0)
        box((x,cy,h-.34),(.37,length+.47,.37),porous)
    for j in range((ny if f<3 else 2)+1):
        _,y=framepos(0,j)
        box((bx,y,h-.34),(nx*bayx+.48,.36,.36),porous)
    for edge in [-1,1]:
        x=bx+edge*(nx*bayx/2+.25)
        start=cy-length/2
        for j in range(int(length/1.9)+1):
            y=start+min(length,j*1.9)
            rod((x,y,h),(x,y,h+1.03),.035,orange,n=6)
        for d in (.52,.98):
            rod((x,start,h+d),(x,start+length,h+d),.028,orange,n=6)
    # pale formwork floor and a pair of shear walls in separate bays
    if f < 3:
        box((bx-2.8,by-3.8,h-1.9),(4.0,.35,3.05),concrete)
        box((bx-4.65,by-2.65,h-1.9),(.34,2.3,3.05),concrete)
obstacle((bx,by,3.5),(nx*bayx+.9,ny*bayy+.9,7.0))
# Galvanized scaffold on the camera-facing long side.
scx=bx+nx*bayx/2+.8
sy=by-ny*bayy/2
for j in range(9):
    y=sy+j*1.98
    for dx in (0,.7):
        rod((scx+dx,y,0),(scx+dx,y,7.5),.032,metal,n=6)
    for h in (.25,1.95,3.95,5.95,7.15):
        rod((scx,y,h),(scx+.7,y,h),.031,metal,n=6)
    if j<8:
        for h in (1.95,3.95,5.95):
            box((scx+.36,y+.99,h),(.71,1.96,.07),ply)
            rod((scx+.7,y,h),(scx+.7,y+1.98,h+1.7),.025,metal,n=6)
            rod((scx+.7,y,h+.93),(scx+.7,y+1.98,h+.93),.021,metal,n=6)

# Tower crane, ladder, machinery platform, A-frame pendant ropes, carriage and hook block.
def tower_crane(x,y,z,yaw):
    def wp(p):
        a,b,d=p
        return (x+a*math.cos(yaw)-b*math.sin(yaw),y+a*math.sin(yaw)+b*math.cos(yaw),d)
    def rb(a,b,r,m,n=7): rod(wp(a),wp(b),r,m,n=n)
    def cb(c,d,m): box(wp(c),d,m,yaw)
    near=.66
    cb((0,0,.30),(3.4,3.4,.6),concrete)
    for i in (-near,near):
        for j in (-near,near):
            rb((i,j,.57),(i,j,z),.092,crane)
    for k in range(int(z/1.65)):
        h=.65+k*1.65
        if h+1.65>z+.3: break
        cs=[(-near,-near),(near,-near),(near,near),(-near,near)]
        for i in range(4):
            a,b=cs[i],cs[(i+1)%4]
            rb((*a,h),(*b,h),.056,crane)
            rb((*a,h),(*b,h+1.65),.048,crane)
    for a in (-.2,.2):
        rb((a,near+.1,.6),(a,near+.1,z),.027,metal)
    for i in range(54):
        h=.7+i*.34
        if h>z:break
        rb((-.2,near+.1,h),(.2,near+.1,h),.022,metal)
    cb((0,0,z+.12),(2.8,2.5,.25),crane)
    cb((.98,1.18,z+.83),(1.22,1.06,1.35),white)
    cb((1.1,1.72,z+.94),(.82,.024,.75),window)
    cb((1.60,1.18,z+.94),(.024,.76,.75),window)
    cb((-3.3,0,z+.31),(6.7,1.75,.35),crane)
    cb((-4.2,0,z+.77),(1.5,1.3,.54),hoist)
    for i in range(3):
        cb((-5.2-i*.43,0,z+.75),(.39,1.8,1.4),concrete)
    for j in (-.76,.76):
        for i in range(7):
            rb((-i,j,z+.40),(-i,j,z+1.15),.026,metal)
        rb((-6,j,z+1.14),(0,j,z+1.14),.034,metal)
    for side in (-.54,.54):
        rb((-.95,side,z+.32),(-.5,0,z+4.0),.12,crane)
        rb((.8,side,z+.32),(-.5,0,z+4),.12,crane)
    for side in (-.58,.58):
        rb((-.5,0,z+4),(-5.9,side,z+.49),.048,dark)
        rb((-.5,0,z+4),(10.0,side,z+.62),.038,dark)
        rb((-.5,0,z+4),(19.4,side*.7,z+.65),.035,dark)
    count=16
    def ld(i):
        t=i/count
        return (i*1.55,.68*(1-.55*t),z+.60,1.52-.80*t)
    for i in range(count):
        a,w,b,h=ld(i)
        e,v,d,g=ld(i+1)
        for side in (-1,1):
            rb((a,side*w,b),(e,side*v,d),.074,crane)
            rb((a,side*w,b),(e,0,d+g),.045,crane)
            rb((a,0,b+h),(e,side*v,d),.045,crane)
        rb((a,0,b+h),(e,0,d+g),.068,crane)
        rb((a,-w,b),(a,w,b),.047,crane)
    trolley=14.5
    cb((trolley,0,z+.53),(1.05,1.2,.25),dark)
    drop=6.0
    for a in (-.13,.13):
        rb((trolley+a,0,z+.44),(trolley+a,0,z-drop),.024,dark)
    cb((trolley,0,z-drop),(.55,.28,.55),crane)
    for side in (-1,1):
        rb((trolley,0,z-drop-.15),(trolley,.09*side,z-drop-.54),.06,dark)
    rb((trolley,0,z-drop-.52),(trolley+.18,0,z-drop-.64),.047,dark)
    rb((trolley+.18,0,z-drop-.64),(trolley+.33,0,z-drop-.50),.047,dark)

tower_crane(4.5,-42,11.0,math.radians(154))

# The photographed landscape shows through gaps in the site hoarding.
# Natural near-field vegetation is built as volumetric branching meshes below.
# Solid access hoarding with corrugations, posts and coping, visible between materials.
for side in (0,1,3):
    def fp(u,v,h):
        return ((u,31+v,h),(-u,-34-v,h),(32+v,-u,h),(-36-v,u,h))[side]
    for i in range(-7,8):
        mid=i*4.2
        if side==0 and -1<=i<=1: continue
        p=fp(mid,0,1.10); d=(4.16,.1,2.2) if side<2 else (.1,4.16,2.2)
        box(p,d,cladding)
        for off in [-2.02,-.6,.64,2.04]:
            a=fp(mid+off,0,.09);b=fp(mid+off,0,2.32)
            rod(a,b,.036,metal,n=5)
        rod(fp(mid-2.1,0,2.24),fp(mid+2.1,0,2.24),.037,metal,n=6)
# Open concrete pipes stacked on timber chocks.
for xx,yy,angle in [(12,-8,.25),(-4,-13,.02),(-12,9,1.75)]:
    obstacle((xx,yy,.78),(2.56,2.32,1.56),angle)
    for j,k in [(-1,0),(0,0),(1,0),(-.5,1),(.5,1)]:
        ox,oy=-math.sin(angle)*j*.72,math.cos(angle)*j*.72
        x0,y0=xx+ox,yy+oy; z=.42+k*.67
        d=(1.23*math.cos(angle),1.23*math.sin(angle))
        tube((x0-d[0],y0-d[1],z),(x0+d[0],y0+d[1],z),.405,.068,concrete)
        for side in (-1,1):
            at=Vector((x0+side*d[0],y0+side*d[1],z))
            axis=Vector((math.cos(angle),math.sin(angle),0))*side
            tube(at-axis*.06,at+axis*.06,.421,.086,concrete)
    for h in [-.6,.6]:
        box((xx+h*math.cos(angle),yy+h*math.sin(angle),.06),(.18,2.7,.12),ply,angle)
# Temporary traffic management. Glossy orange cones with reflective collars.
def cone(x,y,t=1):
    box((x,y,.035*t),(.37*t,.37*t,.07*t),rubber,.12)
    for z1,z2,r1,r2,m in [(.07,.23,.145,.105,orange),(.23,.34,.105,.079,white),(.34,.46,.079,.055,orange),(.46,.52,.055,.042,white),(.52,.58,.042,.029,orange)]:
        rod((x,y,z1*t),(x,y,z2*t),r1*t,m,r2*t,n=15)
for x,y in [(8,-5),(9.6,-5.3),(11.1,-6.0),(-7.8,-6),(-9,-6.3),(-9.8,-6.7),(-6,10.1),(-2,10.7),(2.2,11.4),(9,12.8)]:
    cone(x,y,1.23)
def striped_barricade(x,y,angle):
    obstacle((x,y,.52),(2.43,.48,1.04),angle)
    def p(a,b,z):return(x+a*math.cos(angle)-b*math.sin(angle),y+a*math.sin(angle)+b*math.cos(angle),z)
    for u in (-.86,.86):
        box(p(u,0,.09),(.25,.68,.18),rubber,angle)
        rod(p(u,0,.14),p(u,0,1.03),.055,dark,n=7)
    box(p(0,0,.77),(2.4,.16,.36),white,angle)
    for sign in (-1,1):
        for i in range(5):
            u=-1.02+i*.45
            simple=[p(u,.084*sign,.60),p(u+.19,.084*sign,.60),p(u+.41,.084*sign,.94),p(u+.22,.084*sign,.94)]
            face(orange,simple if sign<0 else simple[::-1])
    for u in (-.87,.87): rod(p(u,0,.99),p(u,0,1.13),.065,orange,n=9)
for x,y,t in [(5,-9,-.15),(8.2,-9.3,-.12),(-5,-9.4,.15),(-9,4,.98),(13,13.5,.11)]:
    striped_barricade(x,y,t)
# Steel-framed site office with a door, glazing, corrugations and roof flashing.
for x,y,z in [(14,-19,0),(18.9,-19,0),(14,-19,2.67)]:
    obstacle((x,y,1.25+z),(4.75,2.53,2.5))
    box((x,y,1.25+z),(4.75,2.53,2.5),white)
    for xx in (-2.33,2.33):
        for yy in (-1.25,1.25):box((x+xx,y+yy,1.28+z),(.13,.12,2.57),teal)
    for zz in (.09,2.48):box((x,y,zz+z),(4.84,2.63,.13),teal)
    for xx in (-1.22,.05):
        box((x+xx,y+1.283,1.46+z),(1.08,.065,.83),metal)
        box((x+xx,y+1.328,1.46+z),(.93,.035,.69),window)
        box((x+xx,y+1.35,1.46+z),(.045,.026,.68),metal)
    box((x+1.55,y+1.30,1.04+z),(.79,.08,1.95),teal)
    box((x+1.8,y+1.355,1.02+z),(.11,.04,.038),dark)
# Pallet stacks of formwork boards to the side of the operating area.
for x,y,h in [(-13,-6,6),(-14,-3,4),(11,16,5)]:
    obstacle((x,y,.1+h*.052),(2.84,1.18,.16+h*.105),.025)
    for k in range(h):
        for j in range(6):
            box((x,y+(j-2.5)*.19,.16+k*.105),(2.8,.178,.085),ply,.025)
    for dx in (-.86,.86):
        box((x+dx,y,.15+h*.105),(.052,1.15,.013),dark,.025)
exec(compile((ROOT/"models"/"yard_detail.py").read_text(),str(ROOT/"models"/"yard_detail.py"),"exec"))
exec(compile((ROOT/"models"/"haul_yard_detail.py").read_text(),str(ROOT/"models"/"haul_yard_detail.py"),"exec"))
bpy.data.objects["WorkSoil"]["haul_bounds"]=[-39,143,-39,39]
bpy.data.objects["WorkSoil"]["tipping_area"]=[108,125,-7,5]
bpy.data.objects["WorkSoil"]["colliders_json"]=json.dumps(colliders,separators=(",",":"))
for material,geom in list(groups.items()):
    if geom.coords:object_from(material.name,geom,material)
clod=isolate("SoilClod",lambda:ellipsoid((0,0,0),(.095,.074,.068),dirt_load,12,7,.26),dirt_load)
# Planar discontinuities and a broad sheared face give the clump a fractured silhouette.
for vert in clod.data.vertices:
    x,y,z=vert.co
    notch=.023*math.exp(-((x+.016)/.021)**2-((y-.018)/.027)**2)
    vert.co=(x+.12*z,y+.13*x,min(z-notch,.045+.26*x-.19*y))
for loop in clod.data.uv_layers.active.data: loop.uv*=7.0
isolate("BucketFill",lambda:ellipsoid((0,0,0),(.44,.43,.23),dirt_load,16,6,.13),dirt_load)
bpy.context.scene.name="东堤料场 · 土方转运"
bpy.context.preferences.filepaths.save_version=0
bpy.ops.file.pack_all()
bpy.ops.export_scene.gltf(filepath=str(ASSETS/"yard.glb"),export_format="GLB",export_yup=True,export_animations=False,export_extras=True,export_vertex_color="NAME",export_vertex_color_name="Earth tones",export_all_vertex_colors=False)
# The native project blends the same two CC0 scans along the surveyed road mask.
# WebGL consumes the mask from COLOR_0, preserving mobile-compatible glTF materials.
nt=soil.node_tree;shader=nt.nodes.get("Principled BSDF")
base_node=next(n for n in nt.nodes if n.type=="TEX_IMAGE" and n.image==ground_image)
road_node=nt.nodes.new("ShaderNodeTexImage");road_node.image=photo("sandy_gravel_02_Diffuse.jpg")
tones=nt.nodes.new("ShaderNodeVertexColor");tones.layer_name="Earth tones"
rockmix=nt.nodes.new("ShaderNodeMixRGB")
nt.links.new(tones.outputs["Alpha"],rockmix.inputs[0]);nt.links.new(road_node.outputs["Color"],rockmix.inputs[1]);nt.links.new(base_node.outputs["Color"],rockmix.inputs[2])
shade=nt.nodes.new("ShaderNodeMixRGB");shade.blend_type="MULTIPLY";shade.inputs[0].default_value=1
nt.links.new(rockmix.outputs[0],shade.inputs[1]);nt.links.new(tones.outputs["Color"],shade.inputs[2]);nt.links.new(shade.outputs[0],shader.inputs["Base Color"])
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/"models"/"yard.blend"),compress=True)
