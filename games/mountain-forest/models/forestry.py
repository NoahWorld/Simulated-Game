"""Editable forestry machines in metres. Design coordinates match the browser (+Y up, +Z forwards)."""
import math
import random
from pathlib import Path
from collections import defaultdict
import bpy
from mathutils import Vector, Matrix

ROOT = Path(__file__).resolve().parents[1]
TAU = math.tau
paint_h = '#d89b3c'
light_h = '#efb04f'
paint_f = '#44776a'
light_f = '#6b9783'
dark = '#29332f'
frame = '#37403c'
iron = '#525956'
silver = '#b9bdaf'
black = '#19201e'
rubber = '#333531'
lug = '#45433a'
cream = '#e5ddbb'
red = '#ad4636'
orange = '#e88433'
white = '#fff3d0'
rng = random.Random(8234)
parts = {}
materials = {}
linear = {}
conversion = Matrix(((1,0,0),(0,0,-1),(0,1,0)))

def col(code):
    if code not in linear:
        vals = [int(code[k:k+2],16)/255 for k in (1,3,5)]
        linear[code] = [s/12.92 if s<.04045 else ((s+.055)/1.055)**2.4 for s in vals]
    return linear[code]

def material(name, metallic, roughness, alpha=1):
    m=bpy.data.materials.new(name); m.use_nodes=True; m.use_backface_culling=False
    nt=m.node_tree; bs=nt.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value=(1,1,1,1)
    bs.inputs['Roughness'].default_value=roughness; bs.inputs['Metallic'].default_value=metallic
    bs.inputs['Alpha'].default_value=alpha
    if alpha<1:
        bs.inputs['Base Color'].default_value=(.29,.47,.44,1)
        m.surface_render_method='BLENDED'
    else:
        color=nt.nodes.new('ShaderNodeVertexColor');color.layer_name='Color'
        nt.links.new(color.outputs['Color'],bs.inputs['Base Color'])
    materials[name]=m

def node(name,parent=None,loc=(0,0,0)):
    ob=bpy.data.objects.new(name,None); bpy.context.scene.collection.objects.link(ob)
    ob.parent=parent;ob.location=conversion@Vector(loc)
    ob.empty_display_size=.14
    return ob

def geom(ob,verts,faces,color,mat='Finish',smooth=False):
    store=parts.setdefault(ob,{}).setdefault(mat, [[],[],[],[]]);vv,ff,cc,ss=store
    idx=len(vv);vv.extend([tuple(conversion@Vector(p)) for p in verts])
    ff.extend([tuple(idx+k for k in f) for f in faces]);ss.extend([smooth]*len(faces))
    c=col(color);factor=rng.uniform(.965,1.025)
    cc.extend([(*[min(1,x*factor) for x in c],1)]*len(verts))

def rings(ob,rs,color,mat='Finish',smooth=False,cap=True):
    n=len(rs[0]);faces=[tuple(reversed(range(n)))] if cap else []
    for j in range(len(rs)-1):
        for i in range(n):
            k=(i+1)%n; faces.append((j*n+i,j*n+k,(j+1)*n+k,(j+1)*n+i))
    if cap:faces.append(tuple(range((len(rs)-1)*n,len(rs)*n)))
    geom(ob,[v for r in rs for v in r],faces,color,mat,smooth)

def box(ob,p,d,color,mat='Finish',bev=.025):
    x,y,z=p;a,b,c=(q/2 for q in d);k=min(a*.32,b*.33,c*.32,bev)
    # Clockwise from above: positive normal in +Y.
    rs=[]
    for h,aa,cc in [(-b,a-k*.5,c-k*.5),(-b+k*.5,a,c),(b-k*.5,a,c),(b,a-k*.5,c-k*.5)]:
        e=min(k,aa*.45,cc*.45)
        rs.append([(x+u,y+h,z+v) for u,v in [(aa,cc-e),(aa,-cc+e),(aa-e,-cc),(-aa+e,-cc),(-aa,-cc+e),(-aa,cc-e),(-aa+e,cc),(aa-e,cc)]])
    rings(ob,rs,color,mat)

def rod(ob,p,q,r,color,mat='Steel',n=14,r2=None):
    p,q=Vector(p),Vector(q);d=(q-p).normalized()
    side=d.cross(Vector((1,0,0)) if abs(d.x)<.85 else Vector((0,1,0))).normalized()
    up=d.cross(side);v=[side*math.cos(t*TAU/n)+up*math.sin(t*TAU/n) for t in range(n)]
    rings(ob,[[p+r*s for s in v],[q+(r2 if r2 is not None else r)*s for s in v]],color,mat,True)

def hose(ob,pts,r,color=black,mat='Finish',n=7):
    for a,b in zip(pts,pts[1:]):rod(ob,a,b,r,color,mat,n)

def beam(ob,p,q,a,b,color,mat='Finish',taper=1):
    p,q=Vector(p),Vector(q);along=(q-p).normalized()
    side=along.cross(Vector((0,1,0)) if abs(along.y)<.78 else Vector((0,0,1))).normalized()
    up=along.cross(side);corners=[(-1,-1),(1,-1),(1,1),(-1,1)]
    rings(ob,[[pt+scale*(u*side*a*.5+v*up*b*.5) for u,v in corners] for pt,scale in [(p,1),(q,taper)]],color,mat)

def plate(ob,x,thick,profile,color,mat='Finish'):
    # Plate with custom silhouette in the Y/Z plane, front to rear in Z.
    rings(ob,[[(xx,y,z) for z,y in profile] for xx in (x-thick*.5,x+thick*.5)],color,mat)

def glasspane(ob,points):
    # Two-sided cabin glazing is kept separate from the opaque steel frame.
    geom(ob,points,[tuple(range(len(points)))],'#aacac0','Glazing')

def axle(ob,x,y,z,r,w,colr,mat='Steel',n=18):
    rod(ob,(x-w/2,y,z),(x+w/2,y,z),r,colr,mat,n)

def linebox(ob,pts,width,color):
    for a,b in zip(pts,pts[1:]):beam(ob,a,b,width,width,color)

def finish(ob):
    for kind,(v,f,c,smooth) in parts.get(ob,{}).items():
        geo=bpy.data.meshes.new(ob.name+' '+kind);geo.from_pydata(v,[],f);geo.update()
        import bmesh
        bm=bmesh.new();bm.from_mesh(geo);bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces));bm.to_mesh(geo);bm.free()
        geo.polygons.foreach_set('use_smooth',smooth)
        geo.materials.append(materials[kind])
        if kind!='Glazing':
            ca=geo.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
            ca.data.foreach_set('color',[component for vx in c for component in vx])
        mesh=bpy.data.objects.new(ob.name+'_'+kind,geo);bpy.context.scene.collection.objects.link(mesh);mesh.parent=ob

def graphic(ob,text,p,size,normal,color):
    font=bpy.data.curves.new('Marking','FONT');font.body=text;font.size=size;font.align_x='CENTER';font.align_y='CENTER';font.space_character=1.04;font.resolution_u=2
    if not (font.name in bpy.data.curves):return
    obj=bpy.data.objects.new('Mark '+text,font);bpy.context.scene.collection.objects.link(obj)
    n=Vector(normal).normalized();up=Vector((0,1,0));right=up.cross(n).normalized()
    obj.matrix_world=Matrix.Translation(conversion@Vector(p))@(conversion@Matrix((right,up,n)).transposed()).to_4x4()
    ev=obj.evaluated_get(bpy.context.evaluated_depsgraph_get());me=ev.to_mesh()
    verts=[tuple(conversion.transposed()@(obj.matrix_world@v.co)) for v in me.vertices]
    geom(ob,verts,[tuple(f.vertices) for f in me.polygons],color)
    ev.to_mesh_clear();bpy.data.objects.remove(obj,do_unlink=True);bpy.data.curves.remove(font)

def wheels(root,axles):
    src=None
    for i,z in enumerate(axles):
        axle(root,0,.785,z,.12,2.42,frame)
        axle(root,0,.785,z,.25,.56,iron)
        for side in (-1,1):
            w=node('Wheel_'+str(i)+('_L' if side<0 else '_R'),root,(side*1.107,.8,z))
            if src:
                for child in src.children:
                    clone=child.copy();clone.data=child.data;bpy.context.scene.collection.objects.link(clone);clone.parent=w
                continue
            # Closed revolved tyre carcass, two directional chevron tread rows.
            profile=[(-.328,.39),(-.343,.50),(-.328,.63),(-.285,.716),(-.18,.75),(.18,.75),(.285,.715),(.328,.63),(.342,.50),(.328,.39)]
            n=44
            def spin(prof,co,mat):
                rs=[[(x,math.cos(t*TAU/n)*r,math.sin(t*TAU/n)*r) for t in range(n)] for x,r in prof]
                rings(w,rs,co,mat,True,False)
            spin(profile,rubber,'Rubber')
            for j in range(25):
                for s in (-1,1):
                    # Thick herringbone lugs wrap around shoulders.
                    pha=TAU*(j+(s*.075))/25
                    poly=[(.014,-.045),(.095,-.052),(.294,.041),(.309,.106),(.244,.113),(.013,.018)]
                    rs=[]
                    for rad in (.727,.8):
                        ring=[]
                        for x,zd in poly:
                            theta=pha+zd/rad
                            r=rad-max(0,x-.18)*.26
                            ring.append((x*s,math.cos(theta)*r,math.sin(theta)*r))
                        rs.append(ring)
                    rings(w,rs,lug if j%7==1 else '#3f403b','Rubber')
            for s in (-1,1):
                spin([(s*.330,.422),(s*.344,.430),(s*.350,.423),(s*.347,.402)],'#52534a','Rubber')
                spin([(s*.29,.155),(s*.29,.35),(s*.32,.395),(s*.348,.405),(s*.358,.39),(s*.343,.357),(s*.298,.292),(s*.299,.177)],'#b79c66','Steel')
                axle(w,s*.29,0,0,.285,.034,frame,n=28);axle(w,s*.327,0,0,.166,.092,'#8d7954',n=24)
                axle(w,s*.373,0,0,.098,.043,iron,n=16)
                for k in range(8):
                    t=k*TAU/8
                    axle(w,s*.325,.235*math.cos(t),.235*math.sin(t),.025,.036,silver,n=6)
            finish(w);parts.pop(w);src=w

def chassis(ob,kind,paint,hi):
    f=kind=='forwarder'
    axles=(-3.58,-1.99,1.54,3.13) if f else (-2.89,-1.30,1.27,2.86)
    wheels(ob,axles)
    start,end=(-4.45,3.92) if f else (-3.73,3.71)
    for side in (-1,1):
        box(ob,(side*.55,.93,(start+end)*.5),(.20,.41,end-start),frame)
        for z in (axles[0]+.79,axles[2]+.79):
            plate(ob,side*.83,.19,[(z-1.03,.72),(z-.89,.97),(z-.41,1.10),(z+.44,1.10),(z+.93,.94),(z+1.02,.73),(z+.8,.65),(z,.83),(z-.82,.66)],'#4b5048')
            axle(ob,side*.91,.89,z,.19,.11,silver);axle(ob,side*.98,.89,z,.128,.05,iron)
    for z in (start+.36,-1.8,.2,1.5,end-.29):
        box(ob,(0,1.04,z),(1.42,.27,.22),dark)
    for z,sign in [(start,-1),(end,1)]:
        box(ob,(0,1.05,z),(2.18,.29,.32),dark)
        for x in (-.8,.8):
            box(ob,(x,1.10,z+sign*.164),(.29,.098,.024),white if sign==1 else red)
            rod(ob,(x-.18,.91,z),(x+.18,.91,z),.065,iron)
    # Articulation pin, connection cheeks and twin steering cylinders.
    rod(ob,(0,.74,.05),(0,1.3,.05),.23,iron)
    for x in (-.59,.59):
        rod(ob,(x,.99,-.65),(x*.7,.99,.05),.087,iron)
        rod(ob,(x*.7,.99,.05),(x,1,.40),.045,silver)
    if not f:
        # Broad, chamfered engine cowl with inset side grilles.
        profile=[(-3.56,1.21),(-3.54,1.72),(-3.24,2.02),(-2.37,2.17),(-.96,2.13),(-.65,1.89),(-.62,1.28)]
        plate(ob,0,1.94,profile,paint)
        box(ob,(0,1.46,-2.13),(2.70,.27,3.37),paint,bev=.11)
        for side in (-1,1):
            x=side*.977
            plate(ob,x,.024,[(-3.27,1.55),(-3.17,1.86),(-2.60,1.99),(-2.14,1.98),(-2.18,1.59)],dark)
            for k in range(12):
                z=-3.15+.074*k
                beam(ob,(x*1.025,1.60,z),(x*1.025,1.89,z+.07),.026,.030,iron)
            graphic(ob,'TAIGA',(side*.987,1.77,-1.53),.24,(side,0,0),cream)
            graphic(ob,'H 8   /   SERIES  07',(side*.989,1.58,-1.53),.071,(side,0,0),dark)
            for z in (-3.02,-1.46):
                box(ob,(side*1.258,1.625,z),(.08,.041,.31),cream)
        for k in range(9):box(ob,(-.29,2.145,-2.35+.105*k),(.55,.035,.043),dark)
        rod(ob,(.66,1.91,-1.67),(.66,2.72,-1.67),.096,dark)
        rod(ob,(.66,2.70,-1.67),(.66,2.80,-1.75),.073,iron)
    else:
        # Slim ladder frame and log bunks; open stakes allow the load to be seen in profile.
        for j,z in enumerate((-4.06,-2.27,-.60)):
            box(ob,(0,1.34,z),(2.36,.22,.20),paint)
            for side in (-1,1):
                pts=[(side*.87,1.46,z),(side*1.13,1.54,z),(side*1.22,2.89,z),(side*1.27,3.08,z+.035)]
                for a,b in zip(pts,pts[1:]):beam(ob,a,b,.13,.155,paint)
                beam(ob,(side*1.258,2.97,z+.016),(side*1.27,3.08,z+.035),.132,.158,cream)
        box(ob,(0,1.39,-2.29),(.57,.19,4.40),dark)
        z=-.28
        for x in [-.99,-.75,-.49,-.25,0,.25,.49,.75,.99]:
            beam(ob,(x,1.45,z),(x,2.95-.28*abs(x),z),.045,.048,iron)
        for y in [1.52,1.87,2.22,2.56]:
            beam(ob,(-1.03,y,z),(1.03,y,z),.052,.059,iron)
        hose(ob,[(-1.09,1.41,z),(-1.10,2.69,z),(-.85,2.92,z),(0,3.02,z),(.85,2.92,z),(1.1,2.69,z),(1.09,1.41,z)],.064,paint)
        box(ob,(0,1.46,3.19),(2.13,.40,1.22),paint,bev=.11)
        box(ob,(0,1.64,3.46),(1.72,.22,.64),hi,bev=.11)
        for k in range(12):
            box(ob,(-.72+k*.131,1.49,3.835),(.052,.22,.033),dark)
        for side in (-1,1):
            graphic(ob,'TAIGA',(side*1.074,1.47,3.22),.142,(side,0,0),cream)
            rod(ob,(side*.87,1.56,1.02),(side*.87,2.49,1.02),.073,dark)
    # Front bogie decks and traction treads.
    for side in (-1,1):
        box(ob,(side*1.06,1.44,2.06),(.64,.16,3.31),paint,bev=.06)
        for k in range(6):
            box(ob,(side*1.19,1.528,.71+k*.13),(.27,.018,.048),dark)
        for j in range(3):
            xx=side*(1.24+.06*j);yy=1.33-.23*j
            box(ob,(xx,yy,1.92),(.33,.062,.51),iron)
            for k in range(4):box(ob,(xx,yy+.035,1.73+.115*k),(.28,.013,.038),black)
        hose(ob,[(side*1.23,1.49,1.45),(side*1.27,2.11,1.53),(side*1.27,2.14,1.77)],.032,hi)

def cab(root,f,paint,hi):
    cx,zc=(0,2.07) if f else (-.36,1.46)
    c=node('Cabin',root,(cx,0,zc))
    # Narrow pillars flare out from sill to roof for all-round visibility.
    box(c,(0,1.57,0),(1.54,.32,1.77),paint,bev=.10)
    box(c,(0,1.72,0),(1.48,.11,1.66),black)
    for side in (-1,1):
        for end in (-1,1):
            p=(side*.65,1.76,end*.66);q=(side*.795,3.42,end*.83)
            beam(c,p,q,.088,.091,dark)
        beam(c,(side*.68,1.94,-.68),(side*.68,1.94,.68),.085,.10,dark)
        # Door weatherseal and lock hardware.
        beam(c,(side*.74,2.05,-.16),(side*.79,3.40,-.17),.041,.044,dark)
        box(c,(side*.724,2.19,.11),(.047,.056,.249),iron)
        glasspane(c,[(side*.685,1.94,-.69),(side*.685,1.94,.69),(side*.79,3.38,.81),(side*.79,3.38,-.81)])
    for end in (-1,1):
        beam(c,(-.66,1.93,end*.69),(.66,1.93,end*.69),.07,.075,dark)
        glasspane(c,[(-.665,1.94,end*.696),(.665,1.94,end*.696),(.785,3.39,end*.82),(-.785,3.39,end*.82)])
    box(c,(0,3.475,0),(1.77,.166,1.89),dark,bev=.117)
    box(c,(0,3.56,-.025),(1.72,.069,1.83),hi,bev=.103)
    for z in (-.68,.64):box(c,(0,3.61,z),(1.53,.048,.052),iron)
    for x in (-.48,-.16,.16,.48):
        box(c,(x,3.48,.961),(.213,.110,.087),black)
        box(c,(x,3.48,1.009),(.166,.061,.017),white)
    for s in (-1,1):
        hose(c,[(s*.74,3.24,.55),(s*.97,3.24,.59),(s*1.00,3.09,.59)],.019,black)
        box(c,(s*1.00,3.035,.58),(.160,.224,.07),dark)
        box(c,(s*1.00,3.04,.542),(.132,.186,.013),'#899b98','Steel')
    rod(c,(.53,3.57,-.60),(.54,4.0,-.63),.011,black)
    rod(c,(-.63,3.565,-.52),(-.63,3.59,-.52),.084,dark)
    rod(c,(-.63,3.59,-.52),(-.63,3.72,-.52),.066,orange,'Finish',16,.057)
    # Seat cushion, neck support, damped seat pedestal and armrest-mounted control grips.
    box(c,(0,1.90,-.16),(.39,.25,.41),dark)
    box(c,(0,2.12,-.16),(.595,.18,.60),'#565b50',bev=.10)
    box(c,(0,2.40,-.43),(.555,.57,.14),'#49534a',bev=.09)
    box(c,(0,2.74,-.425),(.30,.17,.142),'#434a41',bev=.06)
    for s in (-1,1):
        box(c,(s*.40,2.07,-.13),(.115,.33,.22),dark)
        box(c,(s*.43,2.26,-.08),(.237,.133,.62),'#53584d',bev=.052)
        stick=node('Control_'+('L' if s<0 else 'R'),c,(s*.435,2.325,.164))
        rod(stick,(0,0,0),(0,.062,0),.079,black,'Rubber')
        rod(stick,(0,.063,0),(-s*.016,.20,.034),.028,iron)
        rod(stick,(-s*.016,.158,.030),(-s*.022,.289,.066),.047,dark,'Rubber',14,.055)
        box(stick,(-s*.022,.288,.071),(.093,.044,.079),black)
        box(stick,(-s*.025,.306,.064),(.039,.015,.032),orange)
        for k in range(3):box(c,(s*.44,2.34,-.22+.065*k),(.08,.015,.038),dark)
    for x in (-.16,.16):
        pedal=node('Pedal_'+('Reverse' if x<0 else 'Throttle'),c,(x,1.80,.38))
        box(pedal,(0,0,0),(.155,.052,.282),black)
        for k in range(5):box(pedal,(0,.030,-.108+k*.052),(.129,.011,.016),iron)
    brake=node('ParkBrake',c,(.51,2.32,-.23))
    rod(brake,(0,0,0),(0,.179,-.064),.019,iron)
    box(brake,(0,.195,-.061),(.129,.045,.066),orange)
    # Slim screen mounted clear of the work area, realistic inset bezel and status glyphs.
    hose(c,[(-.62,1.80,.53),(-.64,2.14,.52),(-.52,2.30,.55)],.033,iron)
    box(c,(-.46,2.32,.56),(.43,.295,.061),dark,bev=.028)
    box(c,(-.46,2.32,.523),(.373,.236,.009),'#263a34')
    for k in range(3):
        box(c,(-.49+.074*k,2.319+.015*k,.517),(.04,.07+.03*k,.005),'#8bafa0')
    box(c,(-.47,2.399,.516),(.31,.016,.005),'#b0b794')
    for k in range(4):box(c,(-.595+.086*k,2.226,.516),(.058,.014,.005),orange if k==0 else '#627a6b')
    # Off-centre parked windshield wiper still visible from the seat.
    hose(c,[(.58,1.98,.71),(.53,2.15,.725),(.45,2.34,.74)],.011,black)
    rod(c,(.35,2.19,.733),(.53,2.49,.759),.012,black,'Rubber',7)
    node('CabEye',root,(cx,2.94,zc-.05))

def pins(group,z,y,r=.13,width=.49):
    axle(group,0,y,z,r,width,iron)
    for s in (-1,1):
        axle(group,s*(width*.50+.014),y,z,r*.68,.034,silver)
        axle(group,s*(width*.50+.035),y,z,r*.26,.016,dark,n=8)

def crane(root,f,paint,hi):
    L,K=4.22,3.98
    base=node('CraneYaw',root,(.68 if f else .72,2.02,.22 if f else 1.20))
    rod(root,(base.location.x,1.39,.22 if f else 1.20),(base.location.x,1.85,.22 if f else 1.20),.256,dark)
    rod(base,(0,-.22,0),(0,-.13,0),.325,frame)
    rod(base,(0,-.13,0),(0,-.075,0),.312,silver)
    for s in (-1,1):
        plate(base,s*.185,.125,[(-.25,-.10),(.32,-.11),(.26,.23),(.13,.32),(-.04,.22)],paint)
    boom=node('MainBoom',base); dip=node('OuterBoom',boom,(0,0,L)); wrist=node('Wrist',dip,(0,0,K))
    spine='#38443e' if f else '#414c49'
    plate(boom,0,.330,[(-.16,-.14),(.38,-.16),(1.02,-.10),(3.39,-.09),(4.30,-.095),(4.42,.015),(4.32,.149),(3.52,.197),(.65,.38),(.05,.30),(-.18,.14)],spine)
    plate(dip,0,.268,[(-.17,-.13),(.27,-.135),(1.07,-.095),(2.62,-.093),(2.71,-.066),(2.72,.134),(.88,.248),(.17,.229),(-.16,.13)],spine)
    box(dip,(0,.02,3.25),(.182,.158,1.50),'#65706a')
    box(dip,(0,.026,3.79),(.154,.127,.60),iron)
    box(dip,(0,.02,2.68),(.288,.232,.165),dark)
    pins(boom,0,0,.155,.55);pins(dip,0,0,.139,.41);pins(wrist,0,0,.081,.245)
    for s in (-1,1):
        for obj,length,width in [(boom,3.72,.183),(dip,2.50,.151)]:
            x=s*width
            hose(obj,[(x,.18,.14),(x+.022*s,.24,.43),(x+.019*s,.18,.90),(x+.019*s,.104,length-.37),(x,.085,length)],.022,black)
            for off in (.043,.085):
                hose(obj,[(x,.17+off,.21),(x,.205+off,.49),(x,.18+off,.86),(x,.115+off,length-.51),(x,.085+off,length-.13)],.014,'#242c28')
            for z in (1.14,1.83):
                box(obj,(x,.18,z),(.073,.177,.046),iron)
        # Tapered livery, visible in both external and driver's view.
        for j in range(3):
            plate(boom,s*.170,.008,[(1.1+.15*j,.016),(1.16+.15*j,.016),(1.26+.15*j,.185),(1.20+.15*j,.185)],hi)
        graphic(boom,'T A I G A',(s*.172,.097,2.30),.145,(s,0,0),cream)
    # Barrel and rod geometry aligned along +Z, runtime sets parent and lengths to the two true pin centers.
    for idx in (1,2):
        for suffix,length,r,color in [('Barrel',1,.096,paint),('Ram',1,.046,silver)]:
            arm=node('Cylinder'+str(idx)+suffix,root)
            rod(arm,(0,0,.02),(0,0,1),r,color,'Steel' if suffix=='Ram' else 'Finish',16)
            if suffix=='Barrel':
                rod(arm,(0,0,.91),(0,0,1.002),r*1.105,iron,'Steel',16)
                rod(arm,(0,0,.14),(0,0,.24),r*1.04,dark,'Steel',16)
    lift=.62 if f else .72
    # From wrist to jaws, the grapple follows gravity independent of the elbows.
    rotator=node('ToolMount',wrist)
    rod(rotator,(0,0,0),(0,-.13,0),.081,silver,'Steel',16)
    rod(rotator,(0,-.12,0),(0,-.222,0),.131,dark,'Steel',16)
    for x in (-.071,.071):
        hose(rotator,[(x,0,.041),(x*2,-.081,.143),(x*1.8,-.19,.101),(x,-.241,.03)],.017,black)
    head=node('ToolHead',rotator,(0,-.22,0))
    tip=node('WorkPoint',head,(0,-lift+.22,0))
    if f:
        box(head,(0,-.05,0),(.58,.168,.34),paint)
        for s in (-1,1):
            jaw=node('Jaw_'+('L' if s<0 else 'R'),head,(s*.177,-.103,0))
            for z in (-.116,.116):
                pts=[(0,0,z),(s*.18,-.06,z),(s*.32,-.23,z),(s*.34,-.36,z),(s*.22,-.46,z),(s*.026,-.48,z)]
                for i,(a,b) in enumerate(zip(pts,pts[1:])):beam(jaw,a,b,.098,.101 if i<3 else .073,paint if i<3 else iron,taper=.56 if i==4 else .94)
            rod(jaw,(s*.31,-.26,-.153),(s*.31,-.26,.153),.051,iron,'Steel')
            rod(head,(s*.188,-.109,-.19),(s*.188,-.109,.19),.068,silver,'Steel')
    else:
        # Open throat faces front; twin feed drums, two delimbing arms and low bar saw housing.
        box(head,(0,-.42,-.18),(.445,.75,.24),paint,bev=.083)
        box(head,(0,-.76,-.104),(.52,.177,.52),paint,bev=.058)
        box(head,(0,-.79,.134),(.42,.066,.33),iron,bev=.03)
        box(head,(0,-.21,-.171),(.49,.16,.301),dark)
        for side in (-1,1):
            x=side*.235
            rod(head,(x,-.214,-.145),(x,-.525,-.145),.067,iron)
            rod(head,(x,-.47,-.149),(x,-.655,-.149),.039,silver)
            jaw=node('Jaw_'+('L' if side<0 else 'R'),head,(side*.216,-.16,-.072))
            pts=[(0,0,0),(side*.151,-.016,.08),(side*.178,-.036,.251),(side*.072,-.043,.352),(-side*.059,-.045,.325)]
            for i,(a,b) in enumerate(zip(pts,pts[1:])):beam(jaw,a,b,.076,.106,paint if i<2 else iron,taper=.49 if i==3 else .91)
            roller=node('Feed_'+('L' if side<0 else 'R'),jaw,(side*.045,-.30,.108))
            rod(roller,(0,0,-.128),(0,0,.129),.138,dark,'Rubber',16)
            for j in range(12):
                t=j*TAU/12
                rod(roller,(.138*math.cos(t),.138*math.sin(t),-.112),(.138*math.cos(t+.10),.138*math.sin(t+.10),.113),.017,iron,'Steel',5)
            for z in (-.136,.138):rod(roller,(0,0,z),(0,0,z+.014),.084,paint,'Finish',12)
        for s in (-1,1):
            hose(head,[(s*.097,-.02,-.12),(s*.159,-.20,-.33),(s*.139,-.55,-.31),(s*.174,-.684,-.16)],.024,black)
    return base,boom,dip

def make(kind):
    global parts,materials
    bpy.ops.wm.read_factory_settings(use_empty=True)
    parts={};materials={}
    for name,metal,rough,alpha in [('Finish',.22,.56,1),('Rubber',.025,.95,1),('Steel',.59,.38,1),('Glazing',.08,.18,.085)]:
        material(name,metal,rough,alpha)
    f=kind=='forwarder';paint,hi=(paint_f,light_f) if f else (paint_h,light_h)
    root=node('Machine');root['vehicle']=kind
    chassis(root,kind,paint,hi);cab(root,f,paint,hi)
    base,boom,dip=crane(root,f,paint,hi)
    for part in list(parts):finish(part)
    # An articulated rest pose is retained in the editable scene and overwritten by runtime IK.
    boom.rotation_euler.x=math.radians(-46);dip.rotation_euler.x=math.radians(96)
    bpy.context.scene.unit_settings.system='METRIC'
    bpy.context.scene.name='TAIGA '+('F8 forwarder' if f else 'H8 harvester')
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'models'/(kind+'.blend')),compress=True)
    bpy.ops.export_scene.gltf(filepath=str(ROOT/'dist'/'assets'/(kind+'.glb')),export_format='GLB',export_yup=True,export_animations=False,export_extras=True,export_vertex_color='MATERIAL')
    print('Fabricated',kind,len(bpy.context.scene.objects),'objects')

if __name__=='__main__':
    make('harvester')
    make('forwarder')
