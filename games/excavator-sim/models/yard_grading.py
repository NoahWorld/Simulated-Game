"""Continuous surveyed pad, tipped stockpiles, slumped banks and rolled aggregate.

Coordinates are in metres in Blender XY. The same field is sampled on all nine
tiles, including edge vertices, so driving, excavation and display share one skin.
"""
import math
import random
import numpy as np


# (centre x/y, length/width radii, height, long-axis heading, aggregate content)
STOCKPILES = (
    (12,-16,5.4,3.3,2.7,-.19,.78), (16,-13,4.0,2.7,1.95,.32,.46),
    (-12,-14,3.8,2.4,1.50,.37,.20), (18,7,3.3,1.8,1.10,-.23,.32),
    (-17,6,2.3,2.0,.90,.44,.85), (27,-25,9,4.1,3.4,.11,.72),
    (-6,28,7,4,2.1,-.14,.25),
)

def ramp(a,b,t):
    u=np.clip((t-a)/(b-a),0,1)
    return u*u*(3-2*u)


def stones(seed,gravel):
    rr=random.Random(5813+seed)
    pebbles=[]
    for j in range(74 if gravel>.5 else 44):
        angle=rr.uniform(-math.pi,math.pi)
        radius=rr.uniform(.74,1.41)
        ux,uy=radius*math.cos(angle),radius*math.sin(angle)
        span=rr.uniform(.16,.36)*(1.5 if j%9==0 else 1.0)
        pebbles.append((ux,uy,span,span*rr.uniform(.61,.95),rr.uniform(.037,.12)*(1.45 if j%9==0 else 1)))
    return pebbles


BANK_STONES=tuple(stones(i,p[-1]) for i,p in enumerate(STOCKPILES))


def grade(x,y):
    x,y=np.broadcast_arrays(np.asarray(x,dtype=np.float64),np.asarray(y,dtype=np.float64))
    grading=(.014*np.sin(x*.61+y*.17)*np.cos(y*.47-.19*x)
             +.008*np.cos(.74*y-.45*x)+.005*np.sin(1.82*x+1.26*y))
    edge=1-ramp(35.5,39,np.maximum(np.abs(x),np.abs(y)))
    z=grading*edge
    wet=np.zeros_like(z)
    aggregate=np.zeros_like(z)
    for i,(cx,cy,l,w,h,yaw,gravel) in enumerate(STOCKPILES):
        # Work on local subsets, so the fine 0.125 m central grid stays inexpensive.
        within=(np.abs(x-cx)<1.48*(l+w*.47)) & (np.abs(y-cy)<1.52*(w+l*.50))
        if not within.any():continue
        lx=x[within]-cx;ly=y[within]-cy
        co,si=math.cos(yaw),math.sin(yaw)
        u=(lx*co+ly*si)/l; v=(-lx*si+ly*co)/w
        ph=i*1.641+.4
        # Windrows consist of adjoining tip loads with a sinuous, non-pointed crest.
        axis=.066*np.sin(u*4.3+ph)+.042*np.sin(u*8.3-.7*ph)
        across=v-axis
        end=np.maximum(np.abs(u+.035*np.sin(2.4*v+ph))-.28,0)/.78
        radi=np.sqrt(end*end+across*across+.006)
        az=np.arctan2(across,u)
        outline=1+.075*np.sin(3*az+ph)+.040*np.sin(5*az-ph)+.029*np.sin(8*az+.7*ph)
        depth=np.clip(1-radi/outline,0,1)
        # Smooth toe and a broken, rounded shoulder. Small streaks follow fall lines.
        flank=h*(depth**1.18)*(.88+.145*np.cos(3.5*u-ph)+.065*np.sin(7.3*u+ph))
        channel=(.040*np.sin(9.2*u+2.0*across+ph)+.026*np.sin(16*u-2.3*across))*h
        flank+=channel*ramp(.02,.21,depth)*(1-ramp(.68,.98,depth))
        # A shallow spoon-shaped slump scar and its compressed apron below.
        flank-=h*.13*np.exp(-((u-.11)/.35)**2-((across+.44)/.26)**2)*ramp(.01,.2,depth)
        apron=h*.18*np.exp(-((u+.04)/.39)**2-((across+.81)/.38)**2)
        apron+=h*.10*np.exp(-((u-.55)/.32)**2-((across+.57)/.38)**2)
        apron*=1-ramp(1.03,1.39,np.sqrt((u*.92)**2+((across+.04)*.86)**2))
        flank=np.maximum(0,flank+apron)
        # Loose fragments use facets in the same editable height field, even at
        # pile feet. No separate stones are suspended when a bucket passes below.
        clasts=np.zeros_like(flank)
        for qx,qy,ax,ay,sz in BANK_STONES[i]:
            dx=np.abs((u-qx)*l/ax);dy=np.abs((v-qy)*w/ay)
            angular=np.maximum(dx+.31*dy,.35*dx+dy)
            clasts=np.maximum(clasts,sz*np.clip(1.32-1.35*angular,0,1))
        flank+=clasts
        # The overlapping loads merge without a circular intersection ridge.
        z[within]+=flank
        mask=np.clip(flank/(.14+h*.24),0,1)
        wet[within]=np.maximum(wet[within],mask*(1-gravel))
        aggregate[within]=np.maximum(aggregate[within],mask*gravel)
    return z,wet,aggregate
