"""East embankment haul road, screening plant and receiving yard. Blender metres."""
asphalt=mat("Rubberised conveyor belt","353a35",.93)
signal_yellow=mat("Faded traffic yellow","edd372",.72)
signal_blue=mat("Dispatch enamel blue","264357",.59,.18)
silo_paint=mat("Limewash · aggregate plant","b4b7a7",.84,.14)
oxide=mat("Crusher frame · iron oxide","854d3d",.78,.35)

# Correctly sized earthwork survey markers and off-road signage. The sign normal
# points towards its reader; local right and up determine the lettering orientation.
from mathutils import Matrix
def lettering(words,pos,yaw,height,material):
    side=Vector((math.cos(yaw),math.sin(yaw),0))
    up=Vector((0,0,1));front=side.cross(up)
    font=bpy.data.curves.new(words,'FONT');font.body=words;font.align_x='CENTER';font.align_y='CENTER'
    font.size=height;font.extrude=.002
    for path in ('/System/Library/Fonts/Supplemental/Arial Bold.ttf','/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'):
        if Path(path).is_file():
            font.font=bpy.data.fonts.load(path,check_existing=True)
            break
    ob=bpy.data.objects.new('Plant lettering · '+words,font);bpy.context.collection.objects.link(ob)
    ob.matrix_world=Matrix((side,up,front)).transposed().to_4x4();ob.location=pos
    font.materials.append(material)
    bpy.context.view_layer.update()
    evaluated=ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh=bpy.data.meshes.new_from_object(evaluated)
    label=bpy.data.objects.new('Sign · '+words,mesh);bpy.context.collection.objects.link(label)
    label.matrix_world=ob.matrix_world.copy()
    sign_font=font.font
    bpy.data.objects.remove(ob,do_unlink=True)
    bpy.data.curves.remove(font)
    if sign_font.filepath and sign_font.users==0:
        bpy.data.fonts.remove(sign_font)

def works_sign(x,y,yaw,title,subtitle):
    z=ground_z(x,y);co,si=math.cos(yaw),math.sin(yaw)
    def loc(u,v,h):return (x+co*u-si*v,y+si*u+co*v,z+h)
    for a in (-1.02,1.02):
        box(loc(a,0,.12),(.44,.42,.24),concrete,yaw)
        box(loc(a,.055,1.49),(.10,.10,2.96),metal,yaw)
    box(loc(0,0,2.03),(2.94,.10,1.53),silo_paint,yaw)
    box(loc(0,-.057,2.03),(2.86,.014,1.45),signal_blue,yaw)
    box(loc(0,-.068,1.74),(2.62,.012,.025),signal_yellow,yaw)
    lettering(title,loc(0,-.076,2.24),yaw,.43,white)
    lettering(subtitle,loc(0,-.076,1.51),yaw,.235,signal_yellow)
    obstacle(loc(0,0,1.35),(2.96,.2,2.7),yaw)

works_sign(-8.7,9.5,math.radians(45),'LOAD 01','EAST EARTHWORKS')
works_sign(28,12.4,math.radians(-82),'TIP BAY 02','HAUL EAST   >')
works_sign(78,-19.6,math.radians(-80),'15','SITE LIMIT  /  KM/H')
works_sign(110,18.8,math.radians(-73),'TIP BAY 02','RECEIVING PAD')

def stake(x,y,kind=0):
    z=ground_z(x,y);d=.83 if kind==0 else 1.38
    rod((x,y,z-.03),(x,y,z+d),.066 if kind==0 else .077,white,n=6)
    for h in ([.45,.58] if kind==0 else [.7,1.06]):
        rod((x,y,z+h),(x,y,z+h+.105),.071 if kind==0 else .082,orange,n=6)
    if kind:box((x,y,z+d),(.22,.19,.07),signal_yellow,.05)

for x in (23,36,49,62,75,88,101):
    roadway=float(np.interp(x,ROUTE_X,ROUTE_Y))
    for sign in (-1,1):stake(x,roadway+sign*7.2)
for x,y in ((107,7.7),(125.8,7.7),(107,-5.7),(125.8,-5.7)):stake(x,y,1)

# Precast headwalls and twin corrugated culverts at the stormwater crossing.
for sign in (-1,1):
    x=47.2;road_y=float(np.interp(x,ROUTE_X,ROUTE_Y));y=road_y+sign*8.9;z=ground_z(x,y)
    box((x,y,z+.39),(3.82,.38,.95),concrete,.05)
    for offset in (-.84,.84):
        start=(x+offset,y+sign*.12,z+.27);end=(x+offset,y+sign*.75,z+.24)
        tube(start,end,.40,.055,metal)
        for j in range(4):
            cy=y+sign*(.23+j*.13)
            tube((x+offset,cy,z+.25),(x+offset,cy+sign*.044,z+.25),.418,.048,metal)
        rod((x+offset,y+sign*.14,z+.27),(x+offset,y+sign*.152,z+.27),.317,asphalt,n=17)
    for off in (-1.66,1.66):
        box((x+off,y+sign*.64,z+.18),(.24,1.08,.54),concrete,sign*off*.13)
    obstacle((x,y,z+.35),(3.9,.55,.90),.05)

# A vibrating screen and a belt conveyor rise onto the upper stockpile. Belt,
# idlers, catwalks and bracing use separate cross sections and proper supports.
px,py=49.5,18.1
foundation=ground_z(px,py)
box((px,py,foundation+.20),(8.3,5.5,.40),concrete)
obstacle((px,py,foundation+3),(8.2,5.6,6.5))
for dx in (-3.1,1.9):
    for dy in (-1.93,1.93):
        box((px+dx,py+dy,foundation+2.42),(.29,.32,4.50),oxide)
for dy in (-1.92,1.92):
    z=foundation
    rod((px-3.10,py+dy,z+.33),(px+1.9,py+dy,z+4.55),.09,oxide,n=5)
    rod((px+1.9,py+dy,z+.33),(px-3.10,py+dy,z+4.55),.09,oxide,n=5)
    box((px-.5,py+dy,z+4.33),(6.5,.22,.29),oxide)
# Steep-sided receiving hopper with an open mouth and rolled coping.
def hopper(x,y,z):
    lower=[(x+dx*1.1,y+dy*.72,z) for dx,dy in ((-1,-1),(1,-1),(1,1),(-1,1))]
    upper=[(x+dx*2.64,y+dy*1.71,z+1.76) for dx,dy in ((-1,-1),(1,-1),(1,1),(-1,1))]
    for i in range(4):
        j=(i+1)%4
        face(silo_paint,(lower[i],lower[j],upper[j],upper[i]));face(dark,(upper[i],upper[j],lower[j],lower[i]))
        rod(upper[i],upper[j],.096,silo_paint,n=6)
    box((x,y,z-.06),(2.23,1.45,.16),asphalt)
    for i in range(11):
        xx=x-2.38+i*.46
        rod((xx,y-1.58,z+1.74),(xx,y+1.58,z+1.74),.038,dark,n=5)
hopper(px-.28,py,foundation+4.17)
for side in (-1,1):
    box((px-.48,py+side*2.12,foundation+4.42),(6.65,.67,.13),metal)
    for xoff in (-3.73,-2.4,-1.0,.45,1.84,2.80):
        rod((px+xoff,py+side*2.45,foundation+4.46),(px+xoff,py+side*2.45,foundation+5.45),.035,crane,n=6)
    for lev in (4.91,5.44):
        rod((px-3.74,py+side*2.45,foundation+lev),(px+2.82,py+side*2.45,foundation+lev),.041,crane,n=6)
start=Vector((52.0,18.0,foundation+2.15));end=Vector((76.8,22.6,ground_z(76.8,22.6)+3.88))
along=(end-start).normalized();trans=Vector((-along.y,along.x,0)).normalized()
def beltpos(t,side=0,up=0):return start.lerp(end,t)+trans*side+Vector((0,0,up))
for i in range(11):
    a=i/11;b=(i+1)/11
    face(asphalt,(beltpos(a,-.47,.02),beltpos(b,-.47,.02),beltpos(b,.47,.02),beltpos(a,.47,.02)))
    for side in (-.67,.67):
        rod(beltpos(a,side,-.7),beltpos(b,side,-.7),.072,oxide,n=6)
        rod(beltpos(a,side,.17),beltpos(b,side,.17),.067,oxide,n=6)
        rod(beltpos(a,side,-.7),beltpos(b,side,.17),.053,oxide,n=5)
        rod(beltpos(a,side,.17),beltpos(b,side,-.7),.044,oxide,n=5)
    rod(beltpos(a,-.66,-.09),beltpos(a,.66,-.09),.103,dark,n=8)
for t in (.11,.38,.68,.96):
    for off in (-.75,.75):
        top=beltpos(t,off,-.68);foot=(top.x,top.y,ground_z(top.x,top.y))
        box((foot[0],foot[1],foot[2]+.12),(.86,.78,.24),concrete)
        rod(foot,top,.13,metal,n=5)
    center=beltpos(t,0);obstacle((center.x,center.y,(center.z+ground_z(center.x,center.y))*.5),(1.1,2.1,max(1,center.z-ground_z(center.x,center.y))),.18)
rod(beltpos(1,-.68,0),beltpos(1,.69,0),.34,dark,n=14)
box(beltpos(.975,1.01,.06),(.86,.67,.59),hoist,.18)
# A low utility silo with hopper cone, aeration line, ladder and guard ring.
sx0,sy0=47.0,23.9;sz=ground_z(sx0,sy0)
for a in range(4):
    t=a*math.pi/2+.785
    box((sx0+1.24*math.cos(t),sy0+1.24*math.sin(t),sz+1.62),(.21,.22,3.24),metal)
rod((sx0,sy0,sz+1.28),(sx0,sy0,sz+3.22),.34,silo_paint,1.60,n=28)
rod((sx0,sy0,sz+3.22),(sx0,sy0,sz+8.88),1.60,silo_paint,n=28)
rod((sx0,sy0,sz+8.88),(sx0,sy0,sz+9.35),1.60,silo_paint,.30,n=28)
for h in (3.22,4.61,6.05,7.48,8.86):
    rod((sx0,sy0,sz+h),(sx0,sy0,sz+h+.046),1.622,metal,n=28)
for dx in (-.19,.19):
    rod((sx0+dx,sy0-1.66,sz+.28),(sx0+dx,sy0-1.66,sz+9.1),.037,metal,n=6)
for k in range(25):
    h=sz+.56+k*.34
    rod((sx0-.19,sy0-1.69,h),(sx0+.19,sy0-1.69,h),.022,metal,n=5)
obstacle((sx0,sy0,sz+4.65),(3.35,3.35,9.30))

# Cast thrust blocks line only the back wall of the receiving apron. Its mouth is
# open on the west, and the approach and forward turning space stay unobstructed.
for x,y,yaw in [(130.5,8.8,math.pi/2),(130.5,5.75,math.pi/2),(130.5,2.70,math.pi/2),(130.5,-.35,math.pi/2),
                (125.1,11.4,0),(122.0,11.4,0),(118.9,11.4,0)]:
    z=ground_z(x,y)
    box((x,y,z+.55),(3.01,.83,1.10),concrete,yaw)
    box((x,y,z+1.155),(2.95,.80,.11),porous,yaw)
    for dx in (-.95,.95):
        p=Vector((x+dx*math.cos(yaw),y+dx*math.sin(yaw),z+1.20))
        rod(p,p+Vector((0,0,.06)),.07,rebar,n=7)
    obstacle((x,y,z+.59),(3.01,.83,1.18),yaw)

# Light towers, gantry lamps and a fuel-free dispatch cabin for the far sector.
def lighting(x,y,h,yaw):
    z=ground_z(x,y);a=Vector((x,y,z+h));s=Vector((math.cos(yaw),math.sin(yaw),0));front=Vector((-s.y,s.x,0))
    box((x,y,z+.16),(.8,.8,.32),concrete)
    rod((x,y,z+.28),a,.105,metal,.075,n=10)
    rod(a-s*1.35,a+s*1.35,.068,metal,n=8)
    for j in (-1,0,1):
        p=a+s*j*.86+front*.12
        box(p,(.62,.47,.22),dark,yaw);box(p+Vector((0,0,-.115)),(.52,.38,.026),white,yaw)
    obstacle((x,y,z+h/2),(.32,.32,h))
for lm in ((22,-12,7.2,.2),(61,3.8,7.4,.37),(90,-20.7,6.8,-.24),(119,17.9,7.8,.14)):
    lighting(*lm)
hx,hy=98.3,16.75;hz=ground_z(hx,hy)
box((hx,hy,hz+.21),(7.65,3.5,.42),concrete)
box((hx,hy,hz+1.65),(7.27,3.05,2.58),cladding)
box((hx,hy,hz+3.01),(7.60,3.4,.17),teal)
for dx in (-2.50,-.81):
    box((hx+dx,hy-1.546,hz+1.84),(1.40,.09,1.08),white)
    box((hx+dx,hy-1.604,hz+1.86),(1.24,.032,.87),window)
    box((hx+dx,hy-1.635,hz+1.85),(.047,.033,.90),metal)
box((hx+1.94,hy-1.57,hz+1.48),(1.08,.11,2.08),teal)
for i in range(2):box((hx+1.95,hy-1.76-(1-i)*.31,hz+.10+i*.15),(1.48,.65,.2+i*.15),concrete)
obstacle((hx,hy,hz+1.5),(7.65,3.5,3.0))
for x,y in ((46,-29),(48,-30),(54,-27),(94,30),(96,30.7),(107,30.7),(127,-31),(135,-28),(137,26)):
    planted_tree(x,y,rng.uniform(3.2,6.3),rng.uniform(1.3,2.35))

# The original yard's east wall is open. Extend the actual perimeter around the
# transport tract using galvanized site mesh panels and upright reinforced posts.
def fence_run(ax,ay,bx,by):
    n=math.ceil(math.hypot(bx-ax,by-ay)/4.0);last=None
    for k in range(n+1):
        x=ax+(bx-ax)*k/n;y=ay+(by-ay)*k/n;z=ground_z(x,y)
        box((x,y,z+.98),(.15,.15,1.99),metal)
        if last:
            px,py,pz=last
            for hh in (.26,1.07,1.89):
                rod((px,py,pz+hh),(x,y,z+hh),.024,metal,n=5)
            for j in range(1,8):
                t=j/8;xx=px+(x-px)*t;yy=py+(y-py)*t;zz=pz+(z-pz)*t
                rod((xx,yy,zz+.27),(xx,yy,zz+1.86),.011,dark,n=4)
        last=(x,y,z)
fence_run(31.4,31,138,31);fence_run(31.4,-34,138,-34);fence_run(138,-34,138,31)
