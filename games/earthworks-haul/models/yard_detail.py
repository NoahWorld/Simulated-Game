"""Yard set dressing; executed in the Blender scene builder's shared geometry context."""
# Survey-instrument vegetation forms have individual branches and fine leaf sprays.
def spray(base, tip, width, roll):
    direction=(tip-base).normalized()
    orient=Vector((math.cos(roll),math.sin(roll),.32))
    right=direction.cross(orient).normalized()
    if right.length_squared<.1:
        right=Vector((1,0,0))
    right*=width*.5
    middle=base.lerp(tip,.52)
    bend=Vector((.025*width,-.02*width,.035*width))
    corners=(base-right*.16,base+right*.16,middle+right+bend,tip+right*.70,tip-right*.70,middle-right+bend)
    variant=rng.randrange(2)*.5
    uv=[(.35,0),(.65,0),(1,.53),(.88,1),(.12,1),(0,.53)]
    geom=groups[foliage]
    geom.face(corners)
    geom.uv[-6:]=[(variant+u*.5,v) for u,v in uv]

def planted_tree(x,y,h,spread):
    wo=Vector((x,y,ground_z(x,y)-.04))
    tilt=Vector((rng.uniform(-.04,.04)*h,rng.uniform(-.04,.04)*h,0))
    def center(t): return wo+Vector((0,0,h*t))+tilt*t+Vector((.075*h*math.sin(t*3),0,0))
    for i in range(6):
        q=i/6;s=(i+1)/6
        rod(center(q),center(s),(.021*(1-q)+.0017)*h,bark,(.021*(1-s)+.0017)*h,n=7,cap=i in (0,5))
    for i in range(9):
        phase=i*2.40+rng.uniform(-.36,.36)
        t=.24+.068*i
        branch=Vector((math.cos(phase),math.sin(phase),0))
        length=spread*(1-.48*i/9)*rng.uniform(.83,1.07)
        start=center(t)
        middle=start+branch*length*.46+Vector((0,0,h*.11))
        end=start+branch*length+Vector((0,0,h*rng.uniform(.14,.28)))
        rod(start,middle,h*.012*(1-t*.5),bark,h*.008,n=6,cap=False)
        rod(middle,end,h*.008,bark,h*.003,n=5,cap=False)
        for k in range(4):
            side=1 if k%2 else -1
            a=phase+side*rng.uniform(.37,1.12)
            tw=Vector((math.cos(a),math.sin(a),rng.uniform(.17,.47)))
            origin=middle.lerp(end,(k+.25)/4)
            out=origin+tw*length*rng.uniform(.30,.49)
            rod(origin,out,max(.010,h*.0037),bark,max(.005,h*.0014),n=5,cap=False)
            for m in range(7):
                v=a+rng.uniform(-1.38,1.38)
                pro=out.lerp(origin,rng.uniform(.0,.64))
                sz=h*rng.uniform(.091,.155)
                top=pro+Vector((math.cos(v)*.63,math.sin(v)*.63,rng.uniform(.45,.96)))*sz
                spray(pro,top,sz*rng.uniform(.86,1.28),v+rng.uniform(-1.35,1.35))
    for i in range(16):
        a=rng.random()*math.tau
        origin=center(.87+rng.random()*.10)
        sz=.13*h
        spray(origin,origin+Vector((math.cos(a)*.7,math.sin(a)*.7,.82))*sz,sz,a+.4)

# Small loose groups leave broad sightlines to the photographed urban district.
for x,y,h,spread in ((-35,-23,6.4,2.1),(-37,-19.5,5.4,1.8),(-33,-29,4.1,1.4),
                      (-11,-35.4,5.0,2.0),(-7.4,-35.5,3.5,1.4),(27,-31.5,6.5,2.3),
                      (30,-29,5.3,2.1),(32,-18,4.3,1.6),(34,18,6.0,2.2),
                      (23,31.8,5.1,1.7),(-21,33,5.4,1.9),(-34,18,6.5,2.0)):
    planted_tree(x,y,h,spread)

# Volunteers along old hoardings and soil banks. Two cut leaves form the blade fold.
grass_a=mat("Dry grass · tips","a49e73",.98)
grass_b=mat("Dry grass · blades","7c8056",.98)
grass_c=mat("New grass in gravel","73805b",.98)
for edge in range(112):
    if edge<62:
        x=rng.uniform(-31,32);y=rng.choice([-33.4,30.3])+rng.uniform(-.55,.55)
    elif edge<96:
        x=rng.choice([-35.3,31.35])+rng.uniform(-.55,.55);y=rng.uniform(-28,27)
    else:
        x,y=rng.choice([(-18.8,-20),(-14.5,-14.0),(18.5,-13.6),(15.5,-24.5)])
        x+=rng.uniform(-1.6,1.6);y+=rng.uniform(-1.3,1.3)
    h=rng.uniform(.16,.64)
    for j in range(rng.randint(9,23)):
        a=rng.uniform(0,math.tau)
        u=Vector((math.cos(a),math.sin(a),0));s=Vector((-u.y,u.x,0))*rng.uniform(.006,.025)
        p=Vector((x+rng.uniform(-.17,.17),y+rng.uniform(-.17,.17),ground_z(x,y)-.008))
        high=h*rng.uniform(.47,1.38)
        mid=p+u*high*.22+Vector((0,0,high*.64))
        tip=p+u*high*.55+Vector((0,0,high*rng.uniform(.74,1.05)))
        face(grass_b,(p-s,p+s,mid+s*.6,mid-s*.6))
        face(grass_a if j%3 else grass_c,(mid-s*.6,mid+s*.6,tip))

# Actual pour joints, form-tie pockets and folded wall caps break the slab planes.
for i in range(nx+1):
    for j in range(ny+1):
        x,y=framepos(i,j)
        for level in range(2 if j>=3 else 3):
            for h in (.68,1.86,2.73):
                p=level*3.32+h
                for ox in (-.13,.13):
                    rod((x+.255,y+ox,p),(x+.264,y+ox,p),.024,porous,n=7)
            # Horizontal form panel joint stops short at beveled corner.
            box((x+.261,y,level*3.32+1.63),(.009,.44,.012),porous)
# Stair flights create a real circulation core in two open bays.
for floor in range(2):
    for flight in range(2):
        direction=1 if flight==0 else -1
        y0=by-1.55 if direction==1 else by+.86
        x0=bx+1.1+flight*1.05
        z0=floor*3.32+flight*1.66
        for step in range(10):
            y=y0+direction*(step+.50)*.24
            z=z0+(step+1)*.166
            box((x0,y,z-.105),(.97,.257,.21),concrete)
        rod((x0-.49,y0,z0+.89),(x0-.49,y0+direction*2.42,z0+2.54),.035,metal,n=6)
        for r in (0,.82,1.66,2.37):
            h=z0+(r/.24)*.166
            rod((x0-.49,y0+direction*r,h),(x0-.49,y0+direction*r,h+.88),.030,metal,n=6)
    box((bx+1.62,by+1.18,floor*3.32+1.56),(2.04,.68,.20),concrete)
# Raking shores and collar screw-jacks under the recently poured deck.
for xx in (bx-1.2,bx+1.6,bx+4.3):
    for yy in (by+3.2,by+5.25,by+7.1):
        box((xx,yy,.052),(.4,.34,.08),ply)
        box((xx,yy,3.01),(.5,.22,.11),ply)
        rod((xx,yy,.07),(xx+.02,yy,1.8),.056,dark,n=7)
        rod((xx+.02,yy,1.77),(xx+.026,yy,2.96),.038,metal,n=7)
        rod((xx+.02,yy,1.63),(xx+.02,yy,1.80),.077,rebar,n=7)
# Steel-mesh bridge from upper modular office down to the foreman's entrance.
stx,sty=17.12,-16.79
for k in range(15):
    z=(k+1)*.178
    box((stx-k*.22,sty,z-.045),(.26,.98,.09),metal)
for ey in (-.49,.49):
    rod((stx+.1,sty+ey,.84),(stx-3.15,sty+ey,3.49),.038,metal,n=6)
    rod((stx+.1,sty+ey,.48),(stx-3.15,sty+ey,3.13),.027,metal,n=6)
    for k in (0,5,10,14):
        z=(k+1)*.178
        rod((stx-k*.22,sty+ey,z),(stx-k*.22,sty+ey,z+.85),.031,metal,n=6)
box((13.46,sty,2.60),(1.02,1.06,.15),metal)
for x,y,z in [(14,-19,0),(18.9,-19,0),(14,-19,2.67)]:
    # Wall-mounted heat pump with a recessed fan, external trunking and real bolt heads.
    c=(x-1.83,y-1.41,z+1.65)
    box(c,(.84,.37,.53),porous)
    rod((c[0]-.13,c[1]-.187,c[2]),(c[0]-.13,c[1]-.198,c[2]),.197,dark,n=15)
    for k in range(-3,4):
        box((c[0]-.13,c[1]-.204,c[2]+k*.041),(.27,.021,.011),metal)
    for dx in (-.31,.31):
        box((c[0]+dx,c[1]+.05,c[2]-.302),(.035,.35,.056),dark)
    rod((x+2.42,y+1.23,z+.11),(x+2.42,y+1.23,z+2.48),.038,metal,n=7)
# Worn hoarding with separate concrete kickboards, tie brackets and galvanised fixings.
for side in (0,1,3):
    def fp(u,v,h): return ((u,31+v,h),(-u,-34-v,h),(32+v,-u,h),(-36-v,u,h))[side]
    for i in range(-7,8):
        if side==0 and -1<=i<=1: continue
        mid=i*4.2
        box(fp(mid,0,.12),(4.18,.26,.24) if side<2 else (.26,4.18,.24),concrete)
        for off in (-1.98,1.98):
            for z in (.39,1.91):
                rod(fp(mid+off,-.058,z),fp(mid+off,-.073,z),.027,metal,n=6)
# A gated service entrance includes mesh infill and braced frames.
for side in (-1,1):
    cx=side*3.02
    box((side*6.15,31,1.25),(.15,.15,2.50),metal)
    for z in (.22,2.14):
        rod((cx-2.97,31,z),(cx+2.97,31,z),.052,metal,n=7)
    rod((cx-2.97,31,.22),(cx+2.97,31,2.14),.038,dark,n=6)
    for k in range(20):
        x=cx-2.84+k*.294
        rod((x,31,.22),(x,31,2.11),.012,dark,n=5)
    for h in (.55,.96,1.38,1.78):
        rod((cx-2.97,31,h),(cx+2.97,31,h),.012,dark,n=5)

# Poured concrete Jersey barriers use a real tapered section and inset lifting holes.
def jersey(x,y,yaw):
    co,si=math.cos(yaw),math.sin(yaw)
    def w(a,b,z): return (x+co*a-si*b,y+si*a+co*b,z)
    profile=[(-.31,.01),(.31,.01),(.31,.12),(.265,.215),(.148,.51),(.108,.78),(-.108,.78),(-.148,.51),(-.265,.215),(-.31,.12)]
    a=[w(-1.23,v,z) for v,z in profile];b=[w(1.23,v,z) for v,z in profile]
    face(concrete,a[::-1]);face(concrete,b)
    for i in range(len(a)):
        j=(i+1)%len(a);face(concrete,(a[i],a[j],b[j],b[i]))
    for off in (-.71,.71):
        for sgn in (-1,1):
            rod(w(off,sgn*.11,.66),w(off,sgn*.132,.66),.034,dark,n=8)
    obstacle((x,y,.39),(2.5,.60,.78),yaw)
for a in [(3,-14,-.11),(5.8,-14.4,-.11),(-13.4,5.2,1.50),(-13.0,2.45,1.50),(19,14.7,.10)]:
    jersey(*a)

# Survey stakes, alignment marks, displacement pins, rusty rebar bundles.
for x,y,h in [(6.6,-7.1,.87),(9.8,-7.8,.72),(-6.6,-8.1,.68),(11.2,13.8,.81),(-6,11.7,.63),(-12,-2.4,.78)]:
    rod((x,y,.0),(x+.02,y,h*.80),.024,ply,n=5)
    rod((x+.02,y,h*.80),(x+.024,y,h),.026,orange,n=5)
    for a in (0,math.pi/2):
        box((x,y,.004),(.34,.022,.006),mark,a)
for cx,cy,ang in [(-5.4,-12.0,.14),(-13.2,-6.8,1.19)]:
    d=Vector((math.cos(ang),math.sin(ang),0))
    cross=Vector((-d.y,d.x,0))
    for i in range(28):
        k=i%8;j=i//8
        a=Vector((cx,cy,.14+.044*j))+cross*(k-3.5)*.048
        rod(a-d*rng.uniform(1.45,1.67),a+d*rng.uniform(1.44,1.61),.022,rebar,n=5)
    for i in (-.92,.92):
        t=Vector((cx,cy,.14))+d*i
        box(t,(.08,.45,.19),dark,ang)

# Clasts and collapsed banks at the stockpile toes are part of the editable grid.
# A volunteer alder at the drainage edge brings foliage closer to the side access road.
planted_tree(27.3,19.4,4.15,1.53)
planted_tree(28.8,20.1,2.45,.94)
