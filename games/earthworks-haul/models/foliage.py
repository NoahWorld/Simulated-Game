"""Render original RGBA cutouts of two broadleaf trees for the perimeter planting."""
from pathlib import Path
import math
import random

import numpy as np
from PIL import Image, ImageDraw

SIZE = 512
MULT = 2
DEST = Path(__file__).resolve().parent / "textures"


def tree(filename, seed, wide):
    rng = random.Random(seed)
    leaves = []
    branches = []
    tau = 2 * math.pi
    angle0 = rng.random() * tau

    def stem(h):
        return np.array([.024*math.sin(h*5.2+.2)-.004+h*h*(.065 if wide else -.065),
                         h, .03*math.sin(h*4.5)])

    def limb(a, b, width, tip_width, bow=.03):
        direction = b-a
        normal = np.array([-direction[2], 0., direction[0]])
        normal /= max(.01, np.linalg.norm(normal))
        bend = normal * rng.uniform(-bow, bow) + np.array([0., -bow*.65, 0.])
        points = [a+(b-a)*s + bend*math.sin(s*math.pi) for s in (0.,.18,.39,.62,.82,1.)]
        for j in range(5):
            branches.append((points[j], points[j+1],
                             width+(tip_width-width)*j/5, width+(tip_width-width)*(j+1)/5))
        return points

    def cluster(center, radius):
        # Small sprays have separate masses, air between twigs and a light-facing outer edge.
        bias = rng.uniform(-.10,.11)
        sx, sy, sz = radius*rng.uniform(.82,1.24), radius*rng.uniform(.62,.95), radius*.78
        for _ in range(rng.randint(106,158)):
            theta = rng.uniform(0,tau)
            ny = rng.uniform(-1,1)
            horiz = math.sqrt(1-ny*ny)
            nx, nz = math.cos(theta)*horiz, math.sin(theta)*horiz
            length = rng.random()**.27
            loc = center + np.array([nx*sx, ny*sy, nz*sz])*length
            variation = .13*math.sin(loc[0]*19+loc[1]*8)+.05*math.sin(loc[2]*33-loc[1]*22)
            glow = np.clip(.40 + .29*(-nx*.56+ny*.78+nz*.31) + (loc[1]-.63)*.35 +
                           loc[2]*.36-loc[0]*.15 + bias + variation+rng.gauss(0,.085),0,1)
            if rng.random() < .17:
                glow = np.clip(glow + rng.uniform(.04,.18),0,1)
            dark, light = ((35,48,37),(152,153,83)) if wide else ((41,49,31),(156,157,91))
            color = tuple(round(a+(b-a)*glow) for a,b in zip(dark,light))
            leaves.append((loc, rng.uniform(.0029,.0069), rng.uniform(.0012,.0032),
                           rng.uniform(-1.35,1.15)+nx*.29, color))

    # A tapering stem and staggered boughs keep the interior open near ground level.
    for j in range(14):
        a,b = j/15, (j+1)/15
        branches.append((stem(a),stem(b), .019*(1-a)**1.54+.0007, .019*(1-b)**1.54+.0007))
    for j in range(22):
        h = .23 + .64*j/21 + rng.uniform(-.012,.012)
        angle = angle0 + j*2.399963 + rng.uniform(-.35,.35)
        direct = np.array([math.cos(angle),0.,math.sin(angle)])
        side = np.array([-direct[2],0.,direct[0]])
        target_h = h+.17+.105*(1-h)+rng.uniform(-.04,.016)
        envelope = math.sqrt(max(.035, 1-((target_h-.69)/.385)**2))
        reach = envelope*(.35 if wide else .295)*rng.uniform(.86,1.1)
        endpoint = stem(h)+direct*reach
        endpoint[1] = target_h
        endpoints = limb(stem(h),endpoint,.0115*(1.18-h),.0022,.038)
        for k in range(2,6):
            for sign in (-1,1):
                start = endpoints[k]
                advance = .055*(1-k/7)*rng.uniform(.58,1.2)
                split = side*sign*rng.uniform(.034,.086) + direct*advance
                twig = start+split
                twig[1] += rng.uniform(.02,.077)
                limb(start,twig,.0025,.0008,.009)
                for fork in (-1,1):
                    spray = twig + split*rng.uniform(.06,.28) + direct*fork*rng.uniform(.008,.041)
                    spray[1] += rng.uniform(.009,.043)
                    limb(twig,spray,.001,.00045,.003)
                    cluster(spray,rng.uniform(.028,.051)*(1.1 if wide else 1.0))
        cluster(endpoint+.025*direct, .037)

    # Dimensional bark ridges and individually painted leaf blades share a depth order.
    view = lambda p: (float(p[0]), float(p[1]+.045*p[2]))
    xy = [view(leaf[0]) for leaf in leaves]
    high = max(y for _,y in xy)+.008
    half = max(abs(x) for x,_ in xy)+.008
    width = SIZE*MULT
    scale = min(width*.954/high, width*.476/half)
    ground = width*.982
    def project(p):
        x,y = view(p)
        return np.array([width/2 + scale*x, ground-scale*y])

    paint = []
    for a,b,r0,r1 in branches:
        pa,pb = project(a),project(b)
        delta = pb-pa
        edge = np.array([-delta[1],delta[0]]) / max(.001,np.linalg.norm(delta))
        strength = rng.uniform(.80,1.07)
        def ridge(lo,hi,tint):
            corners = [pa+edge*(lo*r0*scale),pb+edge*(lo*r1*scale),
                       pb+edge*(hi*r1*scale),pa+edge*(hi*r0*scale)]
            return ([tuple(p) for p in corners], tuple(int(c*strength) for c in tint))
        paint.append(((a[2]+b[2])/2,[ridge(-1,1,(77,70,52)),ridge(-.82,-.30,(111,99,75)),
                                      ridge(.35,.51,(57,55,43))]))
    for p,a,b,orientation,col in leaves:
        cx,cy = project(p)
        dx,dy = math.cos(orientation)*a*scale, math.sin(orientation)*a*scale
        vx,vy = -math.sin(orientation)*b*scale, math.cos(orientation)*b*scale
        blade = [(cx-dx,cy-dy),(cx+vx-dx*.16,cy+vy-dy*.16),
                 (cx+dx,cy+dy),(cx-vx+dx*.19,cy-vy+dy*.19)]
        paint.append((p[2],[(blade,col)]))
    out = Image.new("RGBA",(width,width))
    draw = ImageDraw.Draw(out)
    for _, polygons in sorted(paint,key=lambda command:command[0]):
        for polygon, color in polygons:
            draw.polygon(polygon, fill=color+(255,))
    out.resize((SIZE,SIZE), Image.Resampling.LANCZOS).save(DEST/filename,optimize=True)


if __name__ == "__main__":
    DEST.mkdir(parents=True,exist_ok=True)
    tree("canopy-a.png",1792,True)
    tree("canopy-b.png",9137,False)
