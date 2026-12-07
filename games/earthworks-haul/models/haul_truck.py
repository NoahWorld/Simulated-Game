"""Author the TERRA H26 tandem-axle tipper in metres. +X forward, +Y left, +Z up."""
import math
import json
import random
from pathlib import Path
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix

ROOT = Path(__file__).resolve().parents[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
TAU=math.tau
MATERIALS={}
GROUPS={}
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

teal=surface("H26 | deep mineral green enamel","24716B",.35,.38,"paint")
rib=surface("H26 | mine green satin","498780",.39,.37)
ivory=surface("H26 | chalk white roof and livery","E9E7D9",.36,.28)
bedpaint=surface("H26 | weathered stone body","AAA995",.66,.38,"paint")
bedlight=surface("H26 | folded sheetwork","C0BFA8",.51,.45)
liner=surface("H26 | worn steel body liner","746C5D",.62,.55,"iron")
iron=surface("H26 | oiled chassis","3B3D39",.63,.6,"iron")
rust=surface("H26 | iron oxide seams","7F6248",.76,.29)
steel=surface("H26 | weathered zinc","9C9D93",.37,.70)
silver=surface("H26 | polished piston","D2D5D2",.17,.91)
dark=surface("H26 | powder-coated graphite","343C3F",.48,.47)
black=surface("H26 | deep grille recess","172125",.69,.20)
rub=surface("H26 | molded tire sidewall","282C2D",.91,.04,"rubber")
tread=surface("H26 | dust on tread face","484743",.88,.04)
seat=surface("H26 | woven cab cloth","454C4B",.92,.06,"seat")
glass=surface("H26 | laminated windshield","A6CED2",.12,.12,None,.10)
orange=surface("H26 | orange reflective strip","EF782F",.35,.13,None,1,.07)
red=surface("H26 | brake reflector","A73529",.31,.21,None,1,.13)
lens=surface("H26 | headlight lens","F4EED3",.24,.09,None,1,.27)
screen=surface("H26 | instruments","82ACAD",.31,.11,None,1,.22)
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

def framebar(ob,a,b,width,depth,mat):
    # rect-section bar in XZ plane, y is extrusion axis
    p=Vector(a);q=Vector(b); d=q-p
    box(ob,(p+q)*.5,(d.length,depth,width),mat,.012,-math.atan2(d.z,d.x))

def label(parent,text,pos,size,side,mat,face=None,filename="Livery"):
    curve=bpy.data.curves.new(filename,"FONT");curve.body=text;curve.align_x="CENTER";curve.align_y="CENTER"
    curve.size=size;curve.resolution_u=3;curve.space_character=1.06;curve.fill_mode="BOTH"
    if face: curve.font=face
    ob=bpy.data.objects.new(filename+" "+text,curve);bpy.context.scene.collection.objects.link(ob);ob.parent=parent;ob.location=pos
    u=Vector((-side,0,0));v=Vector((0,0,1));w=u.cross(v)
    ob.rotation_euler=Matrix((u,v,w)).transposed().to_euler();curve.materials.append(MATERIALS[mat])
    bpy.context.view_layer.objects.active=ob;ob.select_set(True)
    bpy.ops.object.convert(target='MESH');ob.select_set(False)

def finish(ob):
    verts,faces,mats,smooth=GROUPS[ob]
    geo=bpy.data.meshes.new(ob.name+" assembly")
    geo.from_pydata(verts,[],faces);geo.update()
    slots=list(dict.fromkeys(mats))
    for name in slots: geo.materials.append(MATERIALS[name])
    ids={name:i for i,name in enumerate(slots)}
    for p,mt,s in zip(geo.polygons,mats,smooth): p.material_index=ids[mt];p.use_smooth=s
    bm=bmesh.new();bm.from_mesh(geo);bmesh.ops.recalc_face_normals(bm,faces=bm.faces[:]);bm.to_mesh(geo);bm.free();geo.update()
    uv=geo.uv_layers.new(name="Fabrication projection")
    mapped={ids[m] for m in [teal,bedpaint,liner,iron,rub,seat] if m in ids}
    for face in geo.polygons:
        if face.material_index not in mapped:continue
        major=max(range(3),key=lambda a:abs(face.normal[a]));u,v=[(1,2),(0,2),(0,1)][major]
        for li in face.loop_indices:
            co=geo.vertices[geo.loops[li].vertex_index].co;uv.data[li].uv=(co[u]*.81,co[v]*.81)
    obj=bpy.data.objects.new(ob.name+" fabrication",geo); bpy.context.scene.collection.objects.link(obj);obj.parent=ob
    return obj

def wheel_ring(ob,profile,mat,smooth=False):
    n=40
    verts=[(r*math.cos(i*TAU/n),y,r*math.sin(i*TAU/n)) for r,y in profile for i in range(n)]
    faces=[]
    for j in range(len(profile)):
        for i in range(n):
            a=j*n+i;b=j*n+(i+1)%n;c=((j+1)%len(profile))*n+(i+1)%n;d=((j+1)%len(profile))*n+i
            faces.append((a,b,c,d))
    mesh(ob,verts,faces,mat,smooth)

def arc_tread(ob,yc,halfwidth,direction):
    h=halfwidth;yy=lambda w:yc+h*w
    wheel_ring(ob,[(.28,yy(-.94)),(.345,yy(-1.05)),(.455,yy(-1.09)),(.521,yy(-.94)),(.538,yy(-.75)),(.542,yy(-.38)),(.542,yy(.45)),(.526,yy(.91)),(.461,yy(1.09)),(.347,yy(1.05)),(.285,yy(.91))],rub,True)
    for y in [yy(-1.07),yy(1.07)]:
        wheel_ring(ob,[(.386,y-.005),(.394,y-.006),(.397,y+.004),(.389,y+.006)],rub)
    for j in range(32):
        for lane in range(4):
            a=TAU*(j+(lane%2)*.35)/32
            y=yy((lane-1.5)*.44)
            width=h*.42; angle=direction*(.16 if lane<2 else -.16)
            points=[]
            for radius in (.533,.555):
                ring=[]
                for dx,dy in [(-.037,-width*.49),(.031,-width*.49),(.041,width*.38),(.032,width*.5),(-.037,width*.5),(-.041,-width*.34)]:
                    arc=a+(dx+dy*angle)/radius
                    ring.append((math.cos(arc)*radius,y+dy,math.sin(arc)*radius))
                points.append(ring)
            rings(ob,points,tread if (j+lane)%9==0 else rub)

def rim(ob,sign,y0,front):
    y=lambda distance: y0+sign*distance
    axley(ob,(0,y(.005),0),.296,.16,black,40)
    prof=[(.275,y(-.04)),(.300,y(.00)),(.323,y(.032)),(.322,y(.056)),(.302,y(.070)),(.283,y(.047)),(.258,y(.029)),(.24,y(.036)),(.219,y(.073)),(.178,y(.087)),(.16,y(.071)),(.158,y(.014))]
    wheel_ring(ob,prof,steel)
    for j in range(10):
        a=TAU*(j+.5)/10;u=.244*math.cos(a);v=.244*math.sin(a)
        axley(ob,(u,y(.045),v),.031,.008,black,10)
    axley(ob,(0,y(.076),0),.175,.04,steel,30)
    axley(ob,(0,y(.109),0),.112,.055,iron if not front else steel,24)
    axley(ob,(0,y(.149),0),.078,.032,steel,18)
    for j in range(10):
        a=TAU*j/10;u=.147*math.cos(a);v=.147*math.sin(a)
        bolt(ob,(u,y(.103),v),(0,sign,0),.021,iron);bolt(ob,(u,y(.114),v),(0,sign,0),.015,steel)
    rod(ob,(.233,y(.044),.105),(.229,y(.072),.125),.008,black,6)

root=empty("TruckRoot")
root["vehicle"]="TERRA H26";root["forwardAxis"]="+X";root["metersPerUnit"]=1.
bed=empty("BedPivot",root,(-3.48,0,1.52));tail=empty("TailgatePivot",bed,(-.04,0,1.16))
bed["innerBoundsGltf"]=[.03,.07,-1.07,4.81,1.17,1.07]
bed["maxAngleDeg"]=48.; tail["openingAxisGltf"]="-Z"
empty("CabEye",root,(2.38,.62,2.43));empty("CabLook",root,(7.0,.57,1.26));empty("ExhaustTip",root,(1.53,-.93,2.89))
cab=empty("HaulCab",root)
for axle,x in [('F',2.36),('M',-1.31),('R',-2.56)]:
    for s,side in [(1,'L'),(-1,'R')]:
        if axle=='F':
            steer=empty('SteerF'+side,root,(x,s*.97,.555));w=empty('WheelF'+side,steer)
            arc_tread(w,0,.165,s);rim(w,s,s*.145,True)
        else:
            w=empty('Wheel'+axle+side,root,(x,s*.97,.555))
            for yc in (s*.058,-s*.226):arc_tread(w,yc,.121,s)
            rim(w,s,s*.166,False)
        w["radius"]=.555

# Main ladder chassis: open sides, bolted crossmembers, tandem bogie and two driven axles.
for s in (-1,1):
    y=s*.49
    box(root,(-.04,y,.904),(7.12,.115,.254),iron,.021)
    for z in (.776,1.03):box(root,(-.04,y,z),(7.15,.20,.037),dark,.008)
    for x in (-3.0,-2.3,-1.82,-.89,-.45,.68,1.39,2.65,3.18):
        for z in (.86,.96):bolt(root,(x,y+s*.066,z),(0,s,0),.026,steel)
for x in (-3.23,-2.36,-1.42,-.30,.79,1.55,2.65,3.29):box(root,(x,0,.895),(.12,1.07,.157),dark,.014)
for x in (2.36,-1.31,-2.56):
    axley(root,(x,0,.558),.078,1.84,dark,18)
    axley(root,(x-.041,0,.55),.178,.33,iron,20)
    rod(root,(x-.211,0,.55),(x+.18,0,.55),.110,iron,16,.141)
    for sy in(-1,1):
        y=sy*.51
        for k in range(4):
            half=.522-.069*k
            pts=[(x-half,.68+.064),(x-.28*half,.651),(x+.28*half,.651),(x+half,.744)]
            for a,b in zip(pts,pts[1:]):
                framebar(root,(a[0],y,a[1]-k*.016),(b[0],y,b[1]-k*.016),.023,.122,iron)
        for off in(-.10,.10):
            pipe(root,[(x+off,y-.064,.58),(x+off,y-.064,.687),(x+off,y+.064,.687),(x+off,y+.064,.58)],.012,steel,7)
        rod(root,(x-.24,y,.65),(x-.44,y,.88),.040,dark,12)
        rod(root,(x-.41,y,.848),(x-.51,y,.969),.023,steel,12)
rod(root,(-2.42,0,.558),(-1.50,0,.558),.061,steel,14)
rod(root,(-1.15,0,.56),(1.75,0,.72),.079,iron,12)
axley(root,(1.94,0,.71),.21,.49,dark)
# Reservoir, battery locker and two air tanks.
box(root,(.31,.81,.819),(1.25,.45,.49),steel,.098)
for x in(-.13,.72):box(root,(x,.812,.819),(.057,.461,.505),dark,.071)
rod(root,(.59,.91,1.061),(.59,.91,1.097),.058,black,16)
box(root,(.22,-.82,.80),(.79,.43,.46),black,.025)
for x in(-.016,.445):box(root,(x,-1.039,.82),(.024,.019,.33),steel,.003)
for z in(.69,.889):
    rod(root,(-.60,-.76,z),(-.17,-.76,z),.102,iron,18)
    for x in(-.55,-.21):axley(root,(x,-.765,z),.026,.205,steel,8)
# Rear bogie mudguards, rubber flaps, rectangular side underride rails.
for s in(-1,1):
    y=s*.994
    cover=[(-3.28,.84),(-3.27,1.074),(-3.10,1.22),(-.85,1.22),(-.68,1.06),(-.67,.89),(-.72,.89),(-.74,1.038),(-.88,1.166),(-3.08,1.166),(-3.221,1.044),(-3.219,.84)]
    slab(root,cover,min(s*.747,s*1.222),max(s*.747,s*1.222),dark,bev=.009)
    for x in(-3.135,-2.97,-.94,-.795):
        box(root,(x,y,1.215),(.027,.413,.018),rub,.005)
    box(root,(-3.25,y,.573),(.048,.471,.589),rub,.018,-.025)
    for yy in[-.169,0,.169]:
        bolt(root,(-3.28,y+yy,.828),(-1,0,0),.019,steel)
    for z in(.53,.704):
        box(root,(.345,s*1.085,z),(1.72,.079,.068),steel,.012)
    for x in(-.39,1.08):
        box(root,(x,s*.94,.752),(.055,.275,.06),iron,.009)
        box(root,(x,s*1.062,.67),(.056,.048,.31),iron,.008)
box(root,(-3.60,0,.734),(.156,2.15,.165),dark,.028)
for s in(-1,1):
    box(root,(-3.67,s*.91,.86),(.113,.371,.161),black,.023)
    for off,mat in [(-.105,red),(.0,lens),(.11,orange)]:
        box(root,(-3.733,s*.91+off,.867),(.027,.087,.089),mat,.013)
    box(root,(-3.693,s*.71,.72),(.02,.43,.041),ivory,.003)
# Cab side pressings form wheel arches; the floor is hollow above the wheel housings.
cab_side=[(1.535,1.26),(1.56,2.69),(1.68,2.91),(1.90,3.008),(3.38,3.008),(3.55,2.89),(3.77,2.09),(3.78,1.54),(3.66,1.32),(3.24,1.24),(3.06,1.12),(2.96,.901),(2.868,1.042),(2.67,1.16),(2.38,1.224),(2.09,1.178),(1.88,1.035),(1.77,.901),(1.55,.902)]
door=[(1.771,1.272),(1.775,1.964),(3.605,1.964),(3.667,1.788),(3.641,1.392),(3.21,1.323),(2.992,1.203),(2.908,1.097),(2.66,1.225),(2.37,1.284),(2.062,1.229)]
sideglass=[(1.81,2.01),(1.82,2.773),(1.91,2.871),(3.345,2.871),(3.46,2.786),(3.659,2.038),(3.604,1.992)]
glassrim=[(1.763,1.964),(1.773,2.799),(1.880,2.923),(3.36,2.923),(3.50,2.816),(3.714,2.012),(3.648,1.95)]
for s in(-1,1):
    y=s*1.131
    # Window has actual open aperture instead of a solid side slab.
    lower=[(1.54,1.265),(1.55,2.026),(3.727,2.025),(3.77,1.94),(3.76,1.52),(3.66,1.318),(3.24,1.24),(3.06,1.12),(2.96,.901),(2.868,1.042),(2.67,1.16),(2.38,1.224),(2.09,1.178),(1.88,1.035),(1.77,.901),(1.55,.902)]
    slab(cab,lower,min(y-.037,y+.037),max(y-.037,y+.037),teal,bev=.026)
    slab(cab,door,min(s*1.164,s*1.180),max(s*1.164,s*1.180),rib,bev=.010)
    for i in range(len(glassrim)):
        a=glassrim[i];b=glassrim[(i+1)%len(glassrim)]
        framebar(cab,(a[0],y,a[1]),(b[0],y,b[1]),.08,.074,teal)
    slab(cab,sideglass,y-.005,y+.005,glass,bev=0)
    framebar(cab,(2.968,y,1.993),(2.986,y,2.871),.038,.061,dark)
    for a,b in zip(sideglass,sideglass[1:]+sideglass[:1]):
        framebar(cab,(a[0],y+s*.006,a[1]),(b[0],y+s*.006,b[1]),.021,.047,black)
    framebar(cab,(1.57,y,1.98),(1.595,y,2.75),.143,.105,teal)
    framebar(cab,(1.595,y,2.75),(1.754,y,2.957),.102,.125,teal)
    framebar(cab,(1.754,y,2.957),(3.41,y,2.958),.088,.115,teal)
    # Two-tone belt line and die-cut tapered works stripe.
    decal=[(1.66,1.792),(2.87,1.792),(3.59,1.893),(3.56,1.938),(2.92,1.905),(1.66,1.905)]
    slab(cab,decal,min(s*1.180,s*1.186),max(s*1.180,s*1.186),ivory,bev=0)
    decal2=[(1.67,1.750),(2.82,1.750),(3.41,1.819),(3.49,1.849),(2.86,1.791),(1.67,1.791)]
    slab(cab,decal2,min(s*1.181,s*1.188),max(s*1.181,s*1.188),orange,bev=0)
    box(cab,(1.932,s*1.205,1.697),(.181,.040,.05),black,.013)
    # Fender lips follow the tire envelope.
    pipe(cab,[(1.76,y+s*.044,.874),(1.836,y+s*.053,1.034),(2.021,y+s*.058,1.192),(2.209,y+s*.058,1.266),(2.40,y+s*.058,1.283),(2.64,y+s*.058,1.235),(2.84,y+s*.05,1.133),(2.99,y+s*.05,.993)],.045,dark,11)
    for x,z,w in [(3.178,.636,.593),(3.145,.833,.575),(3.131,1.022,.506)]:
        box(cab,(x,s*1.038,z),(w,.281,.073),dark,.019)
        for j in range(6):
            box(cab,(x-w*.38+j*w*.15,s*1.061,z+.038),(.023,.191,.013),steel,.003)
    pipe(cab,[(3.505,s*1.168,1.14),(3.52,s*1.198,1.17),(3.52,s*1.198,1.46),(3.5,s*1.16,1.50)],.015,steel,8)
    # Correctly separated mirror housing, mirrors and two tow-bar arms.
    for z in (2.16,2.65):
        pipe(cab,[(3.16,s*1.145,z),(3.20,s*1.29,z),(3.22,s*1.42,z-.04),(3.20,s*1.46,z-.066)],.019,black,9)
    box(cab,(3.186,s*1.455,2.41),(.129,.146,.37),dark,.043)
    box(cab,(3.119,s*1.455,2.412),(.012,.117,.309),silver,.011)
    box(cab,(3.198,s*1.455,2.143),(.122,.140,.127),dark,.027)
    box(cab,(3.132,s*1.455,2.145),(.010,.112,.090),silver,.009)
    box(cab,(3.443,s*1.197,1.516),(.115,.025,.052),orange,.012)
# Cab roof and rear face; small rear window affords rearward visibility when driving.
roof=[(1.52,-.97),(1.60,-1.119),(1.83,-1.188),(3.32,-1.176),(3.53,-1.081),(3.57,-.94),(3.57,.94),(3.53,1.081),(3.32,1.176),(1.83,1.188),(1.60,1.119),(1.52,.97)]
slab(cab,roof,2.931,3.066,ivory,"z",.052)
for y in(-.81,-.50,-.20,.20,.50,.81):
    box(cab,(2.39,y,3.062),(1.24,.037,.023),ivory,.01)
box(cab,(1.575,0,1.525),(.10,2.18,.84),teal,.037)
for sy in(-1,1):box(cab,(1.575,sy*.873,2.415),(.112,.47,.99),teal,.041)
box(cab,(1.575,0,2.819),(.115,1.48,.204),teal,.032)
box(cab,(1.574,0,2.316),(.014,1.343,.665),glass,.004)
# Front surround: stepped upper fascia, inset radiator grille, separated headlamp optics.
plan=[(3.225,-1.10),(3.46,-1.17),(3.678,-1.124),(3.797,-.97),(3.81,-.73),(3.81,.73),(3.797,.97),(3.678,1.124),(3.46,1.17),(3.225,1.10)]
slab(cab,plan,1.14,1.949,teal,"z",.047)
slab(cab,[(x+.018,y*1.015) for x,y in plan],.823,1.179,dark,"z",.047)
slab(cab,[(x+.018,y*1.018) for x,y in plan],.757,.832,steel,"z",.024)
box(cab,(3.817,0,1.511),(.061,1.47,.471),black,.041)
for j in range(6):
    z=1.316+j*.072
    box(cab,(3.850,0,z),(.050,1.34-.025*(j%3),.034),dark,.009)
    box(cab,(3.877,0,z+.014),(.008,1.315-.025*(j%3),.008),steel,.002)
box(cab,(3.839,0,1.885),(.050,1.39,.077),ivory,.014)
box(cab,(3.847,0,1.028),(.050,1.37,.166),black,.018)
for j in range(20):box(cab,(3.873,-.626+j*.066,1.026),(.020,.017,.132),dark,.003)
for s in(-1,1):
    y=s*.906
    box(cab,(3.731,y,1.405),(.165,.418,.334),dark,.046)
    box(cab,(3.822,y,1.417),(.035,.335,.204),steel,.027)
    for j in(-1,1):
        rod(cab,(3.83,y+j*.077,1.426),(3.856,y+j*.077,1.426),.065,lens,18)
    box(cab,(3.845,y,1.315),(.027,.290,.033),orange,.006)
    box(cab,(3.816,y,.966),(.047,.258,.089),black,.015)
    box(cab,(3.842,y,.966),(.016,.194,.043),lens,.008)
    pipe(cab,[(3.835,s*.577,.815),(3.881,s*.577,.773),(3.881,s*.676,.773),(3.835,s*.676,.815)],.016,iron,9)
# Wide raked windshield with left/right wipers.
quad=lambda ob,vs,mat: mesh(ob,vs,[(0,1,2,3)],mat)
quad(cab,[(3.713,-1.07,1.973),(3.713,1.07,1.973),(3.452,1.04,2.901),(3.452,-1.04,2.901)],glass)
for y in(-1.073,1.073):
    pipe(cab,[(3.731,y,1.96),(3.658,y,2.211),(3.45,y*.975,2.918)],.045,black,10)
for x,z in [(3.72,1.973),(3.451,2.903)]:
    pipe(cab,[(x,-1.08,z),(x+.014,-.79,z),(x+.014,.79,z),(x,1.08,z)],.032,black,10)
for y in (-.56,.52):
    pipe(cab,[(3.722,y-.23,1.988),(3.700,y+.03,2.085),(3.691,y+.17,2.126)],.014,black,8)
    pipe(cab,[(3.705,y-.097,2.08),(3.674,y+.404,2.169)],.016,black,8)
for y in(-.81,-.41,0,.41,.81):
    box(cab,(3.45,y,3.020),(.084,.088,.043),orange,.009)
# Chassis-mounted high exhaust, heat shield and louvered air cleaner behind cab.
rod(root,(1.53,-.93,1.12),(1.53,-.93,2.83),.066,iron,18)
for z in(1.57,1.98,2.39):rod(root,(1.53,-.93,z),(1.53,-.93,z+.19),.093,steel,18)
pipe(root,[(1.53,-.93,2.73),(1.53,-.93,2.843),(1.49,-.93,2.895)],.058,black,12)
# Cabin interior features a charcoal dash, analogue binnacle, steering wheel and two suspension seats.
box(cab,(2.50,0,1.326),(1.80,2.16,.12),black,.044)
for cy in(-.61,.61):
    box(cab,(2.43,cy,1.584),(.544,.55,.31),dark,.056)
    for z in (1.635,1.693,1.751):box(cab,(2.44,cy,z),(.54,.56,.044),rub,.02)
    box(cab,(2.48,cy,1.863),(.634,.577,.151),seat,.075)
    box(cab,(2.188,cy,2.147),(.159,.565,.522),seat,.078,-.081)
    box(cab,(2.169,cy,2.483),(.162,.39,.181),seat,.049,-.081)
    for z in (1.99,2.086,2.18,2.27):box(cab,(2.276,cy,z),(.032,.433,.051),seat,.018,-.081)
box(cab,(3.408,0,1.868),(.510,2.18,.213),dark,.068)
box(cab,(3.305,.62,1.995),(.258,.539,.220),black,.047)
for y,needle_angle in ((.526,125),(.713,57)):
    dial_z=2.015
    rod(cab,(3.174,y,dial_z),(3.158,y,dial_z),.084,steel,36)
    rod(cab,(3.158,y,dial_z),(3.150,y,dial_z),.075,black,36)
    for mark in range(17):
        angle=math.radians(-38+mark*16)
        dy,dz=math.cos(angle),math.sin(angle)
        inner=.053 if mark%2==0 else .061
        color=orange if mark>=14 else ivory
        rod(cab,(3.144,y+dy*inner,dial_z+dz*inner),(3.144,y+dy*.069,dial_z+dz*.069),.0029 if mark%2==0 else .0017,color,6)
    dy,dz=math.cos(math.radians(needle_angle)),math.sin(math.radians(needle_angle))
    rod(cab,(3.138,y-.012*dy,dial_z-.012*dz),(3.138,y+.055*dy,dial_z+.055*dz),.0046,orange,8,.0021)
    rod(cab,(3.142,y,dial_z),(3.132,y,dial_z),.0075,steel,12)
    box(cab,(3.142,y,dial_z-.031),(.004,.034,.009),screen,.002)
box(cab,(3.136,.133,1.894),(.037,.341,.156),black,.016)
box(cab,(3.114,.133,1.908),(.007,.279,.095),screen,.005)
for j in range(4):box(cab,(3.107,.104,1.882+.015*j),(.005,.105,.005),ivory,.001)
for y in(-.71,-.31,.95):
    for j in range(4):box(cab,(3.148,y,1.855+j*.018),(.034,.182,.008),black,.003)
# Steering-wheel ring tilted towards driver's chest.
p=Vector((2.975,.62,1.991));u=Vector((0,1,0));v=Vector((.64,0,.77));n=u.cross(v).normalized()
steer_wheel=empty("SteeringWheel",cab,p)
steer_wheel["gltfRotationAxis"]=[n.x,n.z,-n.y]
pts=[.202*(u*math.cos(i*TAU/40)+v*math.sin(i*TAU/40)) for i in range(41)]
pipe(steer_wheel,pts,.018,black,10)
for a in (.1,3.04,4.71):
    along=u*math.cos(a)+v*math.sin(a)
    pipe(steer_wheel,[(0,0,0),.073*along,.19*along],.019,dark,9)
rod(steer_wheel,-.025*n,.028*n,.059,black,14)
rod(cab,p+.030*n,p+.256*n,.031,iron,10)
for name,y,width in [("GasPedal",.49,.076),("BrakePedal",.698,.115)]:
    pedal=empty(name,cab,(3.253,y,1.518))
    pedal["gltfRotationAxis"]=[0,0,1]
    box(pedal,(-.072,0,-.007),(.155,width,.042),rub,.010,-.21)
    for j in range(4):
        box(pedal,(-.120+.032*j,0,.006+j*.006),(.010,width*.78,.013),steel,.003,-.21)
# Open welded dump body. Inside walls are separate liner skins; dimensions agree with capture bounds.
box(bed,(2.42,0,-.003),(4.92,2.302,.139),bedpaint,.022)
box(bed,(2.412,0,.06),(4.797,2.139,.021),liner,.008)
for y in(-.58,.58):box(bed,(2.34,y,-.178),(4.75,.185,.218),iron,.025)
for x in(.14,.72,1.52,2.30,3.09,3.89,4.56):
    box(bed,(x,0,-.097),(.103,2.18,.146),bedpaint,.012)
for s in(-1,1):
    y=s*1.131
    side=[(-.137,.004),(-.12,1.16),(.03,1.177),(4.83,1.177),(4.91,1.07),(4.90,.032),(4.77,-.065),(.028,-.065)]
    slab(bed,side,min(s*1.07,s*1.132),max(s*1.07,s*1.132),bedpaint,bev=.012)
    inner=[(.05,.074),(.046,1.121),(4.82,1.122),(4.82,.074)]
    slab(bed,inner,min(s*1.065,s*1.071),max(s*1.065,s*1.071),liner,bev=0)
    # Boxed upper rail and lower sill; strips of showing zinc on the struck corners.
    box(bed,(2.37,y,1.176),(5.086,.171,.092),bedlight,.028)
    box(bed,(2.37,y+s*.064,1.213),(5.014,.015,.015),steel,.004)
    box(bed,(2.37,y+s*.024,.034),(5.10,.132,.122),bedlight,.019)
    for i,x in enumerate([-.056,.683,1.511,2.339,3.167,3.995,4.835]):
        # Pressed hat-section reinforcing stanchion; light catches angled raised spine.
        paths=[]
        for z,width,depth in [(.08,.073,.056),(.203,.088,.069),(.988,.088,.081),(1.124,.092,.093)]:
            lean=.060*(z-.08) if i not in (0,6) else 0
            cx=x+lean
            paths.append([(cx-width,s*1.129,z),(cx+width,s*1.129,z),(cx+width*.50,s*(1.13+depth),z),(cx-width*.50,s*(1.13+depth),z)])
        rings(bed,paths,bedlight)
        for z in(.146,1.071):bolt(bed,(x+.06*(z-.08),s*1.218,z),(0,s,0),.021,steel)
    # Reflective bars interrupt the green company stripe on each side.
    for x in (.37,1.15,1.99,2.83,3.64,4.44):
        box(bed,(x,s*1.139,.255),(.53,.012,.059),orange,.005)
        box(bed,(x-.192,s*1.148,.258),(.111,.011,.055),ivory,.005)
    for x in (.69,2.36,4.04):
        pipe(bed,[(x-.08,s*1.181,-.04),(x-.07,s*1.201,-.125),(x+.066,s*1.201,-.125),(x+.078,s*1.18,-.04)],.013,iron,8)
    # Scuffed floor edge just above internal weld, a little uneven oxide along the lower sill.
    pipe(bed,[(.04,s*1.057,.079),(2.06,s*1.057,.081),(4.83,s*1.057,.08)],.014,rust,9)
# Tailgate pin at its top. All moving rearward elements are descendants of TailgatePivot.
box(tail,(.008,0,-.557),(.096,2.212,1.12),bedpaint,.026)
box(tail,(.060,0,-.553),(.012,2.12,1.036),liner,.012)
for z in(.004,-.545,-1.08):box(tail,(-.056,0,z),(.157,2.30,.116),bedlight,.017)
for y in(-.98,-.59,0,.59,.98):
    box(tail,(-.065,y,-.53),(.147,.107,1.02),bedlight,.017)
    for z in(-.177,-.916):bolt(tail,(-.147,y,z),(-1,0,0),.024,steel)
for sy in(-1,1):
    for j in range(4):
        box(tail,(-.142,sy*(.21+j*.105),-.545),(.014,.078,.075),orange if j%2==0 else ivory,.003)
    axley(tail,(0,sy*1.077,0),.071,.21,iron,20)
    axley(tail,(0,sy*1.175,0),.045,.080,steel,18)
    rod(tail,(-.036,sy*.866,-1.021),(-.136,sy*.866,-1.15),.035,iron,10)
# Front headboard high enough to shield the back of cab; cap roofs the fuel and air lines.
box(bed,(4.876,0,.68),(.124,2.279,1.484),bedpaint,.027)
box(bed,(4.809,0,.626),(.016,2.13,1.143),liner,.009)
for y in(-.96,-.48,0,.48,.96):box(bed,(4.971,y,.814),(.145,.092,1.51),bedlight,.015)
guard=[(4.80,1.15),(4.86,1.616),(4.954,1.675),(5.531,1.683),(5.561,1.620),(5.535,1.570),(5.046,1.558),(4.994,1.128)]
slab(bed,guard,-1.208,1.208,bedlight,bev=.032)
for y in(-1.141,1.141):
    poly=[(4.952,1.188),(4.957,1.583),(5.506,1.588),(5.52,1.538),(5.076,1.188)]
    slab(bed,poly,y-.022,y+.022,bedpaint,bev=.008)
# Retain visible hinge bosses, machine pins, grease nipples and keeper plates.
for s in(-1,1):
    y=s*.554
    axley(root,(-3.48,y,1.52),.112,.31,black,24)
    bracket=[(-3.6,1.01),(-3.66,1.44),(-3.59,1.59),(-3.47,1.66),(-3.35,1.60),(-3.29,1.48),(-3.23,1.03)]
    slab(root,bracket,y-.084,y+.084,iron,bev=.012)
    axley(bed,(0,y+s*.109,0),.106,.116,bedpaint,24)
    bolt(bed,(0,y+s*.181,0),(0,s,0),.045,steel)
a=empty("LiftA",root,(-3.02,0,1.02));b=empty("LiftB",bed,(2.28,0,-.03))
barrel=empty("LiftBarrel",root,a.location);stage=empty("LiftStage",barrel,(.66,0,0));piston=empty("LiftRod",bed,b.location)
for ob,diameter,end,material in [(barrel,.121,1.12,teal),(stage,.100,.84,steel),(piston,.071,1.10,silver)]:
    rod(ob,(.054,0,0),(end,0,0),diameter,material,24)
    rod(ob,(end-.089,0,0),(end+.003,0,0),diameter*1.06,iron if ob!=piston else silver,22)
for ob,r in [(barrel,.128),(piston,.089)]:
    axley(ob,(0,0,0),r,.245,iron,20);axley(ob,(0,0,0),r*.63,.306,steel,20)
rod(barrel,(.287,0,.105),(.287,0,.172),.036,steel,10)
pipe(barrel,[(.287,0,.17),(.29,-.091,.188),(.38,-.156,.137),(.76,-.156,.137)],.018,black,8)
# External number plates, operator decals and fleet nomenclature.
fontfile=Path("/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf")
font=bpy.data.fonts.load(str(fontfile)) if fontfile.exists() else None
for s in(-1,1):
    label(cab,"TERRA",(2.39,s*1.191,1.579),.199,s,ivory,font)
    label(cab,"H26  /  6x4",(2.39,s*1.191,1.423),.079,s,ivory,font)
    label(bed,"HT  06",(4.419,s*1.138,.792),.183,s,dark,font)
    label(bed,"26  TONNE",(4.417,s*1.138,.638),.066,s,dark,font)
# Attach optional machine-readable rig dimensions to the GLB root.
root["axlesX"]=[2.36,-1.31,-2.56];root["trackMeters"]=1.94;root["wheelRadius"]=.555
bpy.context.view_layer.update()
for parent,other,piece in [(a,b,barrel),(b,a,piston)]:
    d=piece.parent.matrix_world.inverted()@other.matrix_world.translation-piece.location
    piece.rotation_euler.y=-math.atan2(d.z,d.x)
# Glass is its own mesh so opaque frame and glazing can sort independently.
for ob in list(GROUPS):
    verts,faces,materials,sm=GROUPS[ob]
    if glass in materials and any(mat!=glass for mat in materials):
        ix=[i for i,m in enumerate(materials) if m==glass]
        child=empty(ob.name+" glass",ob)
        for i in ix:mesh(child,[verts[j] for j in faces[i]],[tuple(range(len(faces[i])))],glass)
        keep=[i for i,m in enumerate(materials) if m!=glass]
        GROUPS[ob]=[verts,[faces[i] for i in keep],[materials[i] for i in keep],[sm[i] for i in keep]]
for ob in GROUPS:finish(ob)
bpy.context.scene.name="H26 • 6×4 rear tipping truck"
bpy.context.scene.unit_settings.system="METRIC"
for ob in bpy.context.selected_objects:ob.select_set(False)
bpy.context.view_layer.objects.active=root
bpy.context.preferences.filepaths.save_version=0
(ROOT/"dist"/"assets").mkdir(exist_ok=True,parents=True)
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/"models"/"haul-truck.blend"),compress=True)
bpy.ops.export_scene.gltf(filepath=str(ROOT/"dist"/"assets"/"haul-truck.glb"),export_format="GLB",export_yup=True,export_animations=False,export_extras=True)
print("H26 exported",len(bpy.context.scene.objects),"objects")
