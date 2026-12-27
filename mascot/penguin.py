"""The postman at work. CLIP=post|nomail OUT=folder [SIZE=440 SPP=14 FRAMES=0,10] python penguin.py
A puppet: his body bends as one piece, his flippers are laid along curves, and crest, cap and bag hang on springs. Framed like the yeti (rig.py).
Poses are degrees about the axes of the room: head (nod, tilt, turn). Points here are Blender's: x = right on the screen, -y = towards the viewer."""
import os; os.environ['WHO']='none'
from cast import *
from scipy.interpolate import PchipInterpolator
FPS=24; A=lambda *v:np.array(v,float)
def R4(x=0,y=0,z=0): return np.array(rot(x,y,z))
def tr(v): m=np.eye(4); m[:3,3]=v; return m
def about(p,m): return tr(p)@m@tr(-np.asarray(p,float))
def go(M,P): return P@M[:3,:3].T+M[:3,3]
def ss(x,a,b): k=np.clip((x-a)/(b-a),0,1); return k*k*(3-2*k)
def track(*keys):
    """a curve through (frame, value) keys, flat at its extremes; a value may be a tuple"""
    c=PchipInterpolator([k[0] for k in keys],np.array([k[1] for k in keys],float)); return lambda t:c(min(max(t,keys[0][0]),keys[-1][0]))
class Spring:
    """a mass that hangs behind the point it belongs to"""
    def __init__(s,hz,damp,most): s.w,s.d,s.m,s.p=2*math.pi*hz,damp,most,None
    def __call__(s,goal,sub=10):
        if s.p is None: s.p,s.v,s.g=goal.copy(),goal*0,goal.copy()
        h=1/FPS/sub
        for i in range(sub): s.v+=(s.w**2*(s.g+(goal-s.g)*(i+1)/sub-s.p)-2*s.d*s.w*s.v)*h; s.p=s.p+s.v*h
        s.g=goal.copy(); o=s.p-goal; l=np.linalg.norm(o); return o*(s.m*math.tanh(l/s.m)/l) if l>1e-9 else o
# ------------------------------------------------------------------ flippers: a curve from the shoulder, and which way the flat side looks
WING={'R':([(-.34,-.02,.98),(-.56,-.10,1.03),(-.535,-.24,1.24),(-.335,-.33,1.415)],(.55,.75,-.25)),'L':([(.355,-.00,.97),(.500,-.06,.80),(.520,-.18,.62),(.430,-.335,.520)],(.90,.42,.0))}
def curve(pts,flat):
    """64 frames along a curve: place, direction, flat side, edge"""
    P=np.array(pts,float); c=np.r_[0,np.cumsum(np.linalg.norm(np.diff(P,axis=0),axis=1))]; s=CubicSpline(c/c[-1],P); u=np.linspace(0,1,64); X=s(u); T_=unit(s(u,1)); f=np.array(flat,float); f=np.tile(f,(64,1)) if f.ndim==1 else f; N_=unit(f-T_*(f*T_).sum(1,keepdims=True)); return X,T_,N_,np.cross(T_,N_)
def seg(s): return np.linalg.norm(np.diff(np.array(WING[s][0]),axis=0),axis=1)
def laid(s,dirs):
    """a flipper from the directions of its three parts"""
    p=[A(*WING[s][0][0])]; [p.append(p[-1]+unit(A(*d))*l) for d,l in zip(dirs,seg(s))]; return np.array(p)
def reach(s,to,bulge):
    """a flipper that ends at `to`, its bend pointing towards bulge"""
    a=A(*WING[s][0][0]); to=A(*to); L=seg(s).sum(); u=np.linspace(0,1,40)[:,None]; b=unit(A(*bulge)); f=lambda k:a+(to-a)*u+b*k*np.sin(math.pi*u); ln=lambda x:np.linalg.norm(np.diff(x,axis=0),axis=1).sum(); lo,hi=0.,1.
    for _ in range(24): m=(lo+hi)/2; lo,hi=(m,hi) if ln(f(m))<L else (lo,m)
    x=f(lo); c=np.r_[0,np.cumsum(np.linalg.norm(np.diff(x,axis=0),axis=1))]; k=np.r_[0,np.cumsum(seg(s))]/L*c[-1]; return np.stack([np.interp(k,c,x[:,j]) for j in range(3)],1)
def blend(s,a,b,k):
    """between two poses of a flipper: its parts turn, they do not shrink"""
    (p,f),(q,g)=a,b; d=[unit(x)*(1-k)+unit(y)*k for x,y in zip(np.diff(p,axis=0),np.diff(q,axis=0))]; ln=np.linalg.norm(np.diff(p,axis=0),axis=1)*(1-k)+np.linalg.norm(np.diff(q,axis=0),axis=1)*k; o=[p[0]*(1-k)+q[0]*k]; [o.append(o[-1]+unit(x)*l) for x,l in zip(d,ln)]; return np.array(o),unit(np.array(f,float)*(1-k)+np.array(g,float)*k)
SAL=(np.array(WING['R'][0]),WING['R'][1]); BAGL=(np.array(WING['L'][0]),WING['L'][1])
HANG={'R':(laid('R',[(-.62,-.10,-.75),(-.22,-.12,-.95),(.10,-.12,-1)]),(-.95,.25,0)),'L':(laid('L',[(.62,-.10,-.75),(.22,-.12,-.95),(-.10,-.12,-1)]),(.95,.25,0))}
SWEPT={'R':(laid('R',[(-.85,.10,-.45),(-.72,.22,-.70),(-.55,.30,-.85)]),(.35,.90,0)),'L':(laid('L',[(.85,.10,-.45),(.72,.22,-.70),(.55,.30,-.85)]),(-.35,.90,0))}
SHRUG={'R':(laid('R',[(-.88,-.12,-.42),(-.90,-.35,.10),(-.72,-.42,.55)]),(.35,.30,.85)),'L':(laid('L',[(.88,-.12,-.42),(.90,-.35,.10),(.72,-.42,.55)]),(.35,-.30,-.85))}
# the flat side must not turn over on the way from one pose to the next
for s_ in'RL':
    f0=np.array(WING[s_][1],float)
    for D in(HANG,SWEPT,SHRUG): p,f=D[s_]; f=np.array(f,float); D[s_]=(p,tuple(f if f@f0>=0 else -f))
def through(s,*keys):
    """a flipper going from pose to pose: (frame, pose)"""
    def f(t):
        if t<=keys[0][0]: return keys[0][1]
        for (a,p),(b,q) in zip(keys,keys[1:]):
            if t<=b: return blend(s,p,q,float(ss(t,a,b)))
        return keys[-1][1]
    return f
# ------------------------------------------------------------------ the puppet
NECK=A(.03,-.08,1.02); WAIST=A(0,0,.42); EYES=[A(.045-.126,-.357,1.253),A(.045+.126,-.357,1.253)]; CAPAT=A(.057,-.105,1.44); BAGAT=A(.355,-.405,.455); BAGM=np.array(Matrix.Translation(BAGAT)@rot(8,-10,30)); ANK={'R':A(-.185,-.13,.10),'L':A(.185,-.08,.10)}
class Penguin:
    def __init__(s):
        old=set(bpy.data.objects); penguin(); bpy.context.view_layer.update(); s.parts=[]
        for o in [o for o in bpy.data.objects if o not in old]:
            hair=o.type=='CURVES'; at=o.data.attributes['position'].data if hair else o.data.vertices; k='vector' if hair else 'co'; v=np.empty(len(at)*3,'f'); at.foreach_get(k,v); M=np.array(o.matrix_world); s.parts.append([o,go(M,v.reshape(-1,3).astype(float)),hair,o.name.split('.')[0].split('_')[0]])
        for o,*_ in s.parts: o.parent=None; o.matrix_world=Matrix.Identity(4)
        s.wing={}
        for w in'RL':
            X,T_,N_,E_=curve(*WING[w]); s.wing[w]={}
            for i,(o,P,h,n) in enumerate(s.parts):
                if n.startswith('w'+w): j=np.concatenate([((q[:,None]-X[None])**2).sum(-1).argmin(1) for q in np.array_split(P,len(P)//20000+1)]); d=P-X[j]; s.wing[w][i]=(j,np.stack([(d*T_[j]).sum(1),(d*N_[j]).sum(1),(d*E_[j]).sum(1)],1))
        body=next(P for o,P,h,n in s.parts if n=='body'); s.sample=body[::25]; s.toes={w:np.concatenate([P[::6] for o,P,h,n in s.parts if n in('foot','claw') and (P[:,0].mean()<0)==(w=='R')]) for w in'RL'}
        s.flake=flake(); s.spray=[ball('spray',(0,0,0),(r,)*3,mat('spray','#F4F8FF',rough=.8,sss=.2),seg=12) for r in np.random.default_rng(1).uniform(.012,.034,22)]; s.springs()
    def springs(s): s.cr=[Spring(4.2,.20,.16),Spring(3.8,.20,.16)]; s.cp=Spring(4.6,.26,.09); s.bg=Spring(2.7,.20,.22); s.lt=Spring(4.4,.18,.10); s.bl=Spring(3.4,.30,.07)
    def pose(s,p,write=True):
        q=p.get('squash',1.); w=1/math.sqrt(q); wide=np.diag([w,w,q,1.]); B0=wide; lie=p.get('lie',0.)
        cx=p.get('chest',(0,0,0)); C_=B0@about(WAIST,R4(*cx)); hx=p.get('head',(0,0,0)); H_=C_@about(NECK,R4(*hx)@np.diag([1/w**.6,1/w**.6,1/q**.6,1.]))
        def flesh(P): z=P[:,2]; h=ss(z,.94,1.20)[:,None]; c=ss(z,.12,.86)[:,None]*(1-h); return go(B0,P)*(1-h-c)+go(C_,P)*c+go(H_,P)*h
        F_={}
        for k in'RL': fx=p.get('foot'+k,(0,0,0,0)); F_[k]=tr((fx[0],fx[1],fx[2]))@about(ANK[k],R4(x=fx[3]))
        # the whole of him: turned about his middle, then put down on whatever is lowest
        W=R4(z=p.get('yaw',0))@R4(p.get('pitch',0),p.get('roll',0),0); low=min(go(W,flesh(s.sample))[:,2].min()+(.0 if lie>.5 else -.012),*[go(W@F_[k],s.toes[k])[:,2].min() for k in'RL']); c=W@A(0,0,.55*q,1); W=tr((p.get('x',0)-c[0]*lie,-c[1]*lie,-low+p.get('up',0)))@W
        Wi=np.linalg.inv(W[:3,:3]); hang=lambda sp,M,at:Wi@sp(go(W@M,at[None])[0])   # how far something lags, in his own space
        cr=[hang(s.cr[i],H_,EYES[i]+A((-1,1)[i]*.3,.1,.16)) for i in(0,1)]; cp=hang(s.cp,H_,CAPAT+A(0,0,.2)); bl=hang(s.bl,C_,A(0,-.3,.6)); lt=hang(s.lt,H_,A(.055,-.55,.90))
        bm=p.get('bag'); g=np.eye(4); round_=p.get('round',0.)   # the bag: at his hip, pushed round to his back, or in his flippers
        side=C_@R4(z=round_); free=0. if bm is None else bm[0]; bo=hang(s.bg,side,BAGAT-A(0,0,.15))*(1-free); top=BAGAT+A(-.02,.05,.12); sw=np.array(Vector((0,0,-1)).rotation_difference(Vector(A(0,0,-1)+bo*2.6)).to_matrix().to_4x4()); BM=side@about(top,sw)
        if free>0:
            _,at,tn=bm; a=Matrix(BM@BAGM); b=Matrix(C_)@Matrix.Translation(at)@rot(*tn); k=float(free); BM=np.array(Matrix.Translation(a.to_translation().lerp(b.to_translation(),k))@(a.to_quaternion().slerp(b.to_quaternion(),k)).to_matrix().to_4x4())@np.linalg.inv(BAGM)
        s.bagm=W@BM; lid=p.get('open',0.); hinge=BAGM@tr((0,.085,.125))@R4(x=-lid)@tr((0,-.085,-.125))@np.linalg.inv(BAGM); shift=go(BM,BAGAT[None])[0]-go(side,BAGAT[None])[0]
        if not write: return
        CP=H_@about(CAPAT,np.array(Vector((0,0,1)).rotation_difference(Vector(A(0,0,1)+cp*2.2)).to_matrix().to_4x4())@R4(*p.get('cap',(0,0,0))))@tr((0,0,p.get('capup',0.))); LT=H_@about(A(.055,-.555,1.10),np.array(Vector((0,0,-1)).rotation_difference(Vector(A(0,0,-1)+lt*3)).to_matrix().to_4x4()))
        wings={}
        for k in'RL': X,T_,N_,E_=curve(*p['wing'+k]); wings[k]=(X,T_,N_,E_)
        for i,(o,P,hair,n) in enumerate(s.parts):
            if n in('body','f1','f2','f3','f4'): V=flesh(P); b_=np.exp(-((P[:,2]-.55)/.33)**2)[:,None]*ss(-P[:,1],-.1,.3)[:,None]; V=V+bl*b_*.8
            elif n=='strap': k=ss(P[:,0],-.10,.33)[:,None]; V=flesh(go(R4(z=round_),P)); V=V+shift*k
            elif n in('crest','crest2'):
                m=P.reshape(-1,14,3); t=np.linspace(0,1,14)[None,:,None]**1.5; sd=(m[:,0,0]>.045)[:,None,None]; V=(go(H_,P).reshape(m.shape)+t*np.where(sd,cr[1],cr[0])).reshape(-1,3)
            elif n[:2] in('wR','wL'): X,T_,N_,E_=wings[n[1]]; j,d=s.wing[n[1]][i]; V=go(C_,X[j]+T_[j]*d[:,:1]+N_[j]*d[:,1:2]+E_[j]*d[:,2:])
            elif n.startswith(('cap','piping','visor','badge')): V=go(CP,P)
            elif n in('foot','claw'): V=go(F_['R' if P[:,0].mean()<0 else 'L'],P)
            elif n=='lids': e=EYES[int(P[:,0].mean()>.045)]; V=go(H_@about(e,R4(x=62*p.get('lid',0.))),P)
            elif n in('mail','fold','wax'): V=go(LT,P); o.hide_render=not p.get('mail',True)
            elif n in('flap','tab','buckle','st'): V=go(BM@hinge,P)
            elif n=='bag': V=go(BM,P)
            elif n=='env': V=go(BM,P); o.hide_render=not p.get('mail',True)
            else:
                V=go(H_,P)
                if n=='beak2': V=go(H_@about(A(.045,-.36,1.155),R4(x=p.get('beak',0))),P)
            V=go(W,V).astype('f'); 
            if hair: o.data.attributes['position'].data.foreach_set('vector',V.ravel()); o.data.update_tag()
            else: o.data.vertices.foreach_set('co',V.ravel()); o.data.update()
        fl=p.get('flake'); s.flake.hide_render=fl is None
        if fl is not None: s.flake.matrix_world=Matrix.Translation(fl[0])@rot(*fl[1])
        r=np.random.default_rng(4); t=p.get('t',0)
        for b in s.spray:
            t0,x,vx,vy,vz=r.uniform(8,18),r.uniform(-.1,.5),r.uniform(.2,1.5),r.uniform(-1.1,.6),r.uniform(1.,2.3); u=(t-t0)/FPS; z=.03+vz*u-4.9*u*u; b.hide_render=not(p.get('spray') and u>0 and z>0)
            if not b.hide_render: X0=float(p['spray'](t0)); b.location=(X0+x+vx*u,-.25+vy*u,z)
def flake():
    """one snowflake: all the post there is"""
    m=mat('flake','#FFFFFF',rough=.35,sss=.2,coat=.3); e=m.node_tree.nodes['Principled BSDF']; e.inputs['Emission Color'].default_value=(.75,.90,1,1); e.inputs['Emission Strength'].default_value=.55; o=[]
    for a in range(6):
        c,d=math.cos(a*math.pi/3),math.sin(a*math.pi/3); at=lambda r,w:(c*r-d*w,0,d*r+c*w); o.append(tube('arm',[(0,0,0),at(.045,0),at(.090,0)],[.0095,.0085,.0060],m,res=4))
        for r_ in(.042,.066): o+=[tube('arm',[at(r_,0),at(r_+.022,q*.022)],[.0070,.0050],m,res=4) for q in(-1,1)]
    allo=[x for q in o for x in [q]+list(q.children)]; bpy.ops.object.select_all(action='DESELECT'); bpy.context.view_layer.update()
    for q in allo: w=q.matrix_world.copy(); q.parent=None; q.matrix_world=w; q.select_set(True)
    bpy.context.view_layer.objects.active=allo[0]; bpy.ops.object.join(); return bpy.context.object
# ------------------------------------------------------------------ the clips
def blink(*fs): return lambda t:max(0,*[1-abs(t-f)/2.4 for f in fs])
def post():
    """in on his belly, up with a hop, cap straight, at your service"""
    n=66; x=track((0,-2.95),(3,-2.05),(8,-.86),(13,-.20),(18,.02),(22,.03),(31,.0),(66,0)); lie=track((0,1),(21,1),(30,0),(66,0)); pitch=track((0,83),(11,84),(16,77),(21,86),(24,66),(30,-7),(34,5),(39,-1.5),(44,0),(66,0)); yaw=track((0,66),(18,62),(22,58),(31,-5),(36,1),(40,0),(66,0))
    up=lambda t:max(0,2.35*(t-22.5)/FPS-4.9*((t-22.5)/FPS)**2)*(t>22.5); q=track((0,1),(12,1.02),(17,.97),(21.5,.88),(24.5,1.10),(30,1.05),(33.5,.84),(38,1.05),(42,.985),(46,1),(51,.985),(54,1.012),(58,1),(66,1))
    hd=track((0,(-52,0,-8)),(14,(-50,4,-10)),(20,(-40,0,-6)),(25,(-22,0,0)),(31,(-6,0,0)),(34,(13,0,0)),(39,(-4,0,0)),(43,(3,5,4)),(48,(4,7,5)),(52,(6,1,0)),(55,(-5,-1,0)),(59,(0,0,0)),(66,(0,0,0))); ch=track((0,(-15,0,0)),(18,(-15,0,0)),(25,(-6,0,0)),(31,(-3,0,0)),(34,(8,0,0)),(39,(-3,0,0)),(44,(1,0,0)),(50,(3,0,0)),(54,(-3,0,0)),(59,(0,0,0)),(66,(0,0,0)))
    FIX=(reach('R',(-.20,-.40,1.44),(-.9,-.3,.2)),SAL[1]); WIND=(laid('R',[(-.95,-.20,.10),(-.60,-.60,.55),(.25,-.55,.80)]),SAL[1]); OUT={k:blend(k,SWEPT[k],SHRUG[k],.62) for k in'RL'}
    wr=through('R',(0,SWEPT['R']),(16,SWEPT['R']),(21,HANG['R']),(27,OUT['R']),(34,HANG['R']),(42,FIX),(47,FIX),(50.5,WIND),(54,SAL)); wl=through('L',(0,SWEPT['L']),(16,SWEPT['L']),(21,HANG['L']),(27,OUT['L']),(35,HANG['L']),(43,BAGL)); ft=track((0,84),(20,84),(27,18),(31,0),(66,0)); capx=track((0,(-5,0,0)),(30,(-5,0,0)),(34,(7,7,0)),(41,(6,8,0)),(44,(-7,-5,3)),(47,(2,1,-2)),(50,(0,0,0)),(66,(0,0,0))); rd=track((0,118),(20,118),(33,-14),(39,6),(44,0),(66,0)); bk=blink(34,57)
    return n,lambda t:dict(t=t,x=float(x(t)),lie=float(lie(t)),pitch=float(pitch(t)),yaw=float(yaw(t)),up=up(t) if t<34 else 0,squash=float(q(t)),head=hd(t),chest=ch(t),wingR=wr(t),wingL=wl(t),footR=(0,0,0,float(ft(t))),footL=(0,0,0,float(ft(t))),cap=capx(t),round=float(rd(t)),lid=bk(t),spray=x)
def nomail():
    """nothing in the bag, and he did look"""
    n=76; HOLD=A(.045,-.575,.60); bag=track((0,0),(5,0),(13,1),(56,1),(63,0),(76,0)); tn=track((0,(0,0,0)),(13,(6,0,0)),(20,(8,0,0)),(23,(-6,0,0)),(30,(186,0,0)),(33,(180,0,0)),(46,(180,0,0)),(56,(6,0,0)),(76,(0,0,0))); op=track((0,0),(14,0),(20,118),(52,118),(57,0),(76,0)); shake=lambda t:math.sin((t-32)*2*math.pi/5.)*float(ss(t,31,33)*(1-ss(t,43,46)))
    at=track((0,tuple(HOLD)),(20,tuple(HOLD)),(26,tuple(HOLD+A(0,-.06,.13))),(31,tuple(HOLD+A(0,-.05,.13))),(46,tuple(HOLD+A(0,-.05,.13))),(53,tuple(HOLD)),(76,tuple(HOLD)))
    hd=track((0,(0,0,0)),(6,(16,3,8)),(14,(21,0,0)),(21,(23,0,0)),(26,(8,0,0)),(33,(12,0,0)),(43,(14,0,0)),(47,(20,-13,-4)),(52,(26,-6,-6)),(56,(24,0,-8)),(60,(16,0,-4)),(65,(-2,11,0)),(69,(0,14,2)),(76,(0,13,2))); ch=track((0,(0,0,0)),(6,(3,0,0)),(13,(5,0,0)),(22,(4,0,0)),(27,(-5,0,0)),(33,(1,0,0)),(46,(3,-3,0)),(53,(7,0,0)),(60,(3,0,0)),(65,(-3,0,0)),(76,(-1,0,0)))
    q=track((0,1),(6,.985),(12,1.01),(22,.98),(27,1.03),(32,1),(46,1),(57,.99),(61,.955),(66,1.035),(70,1),(76,1)); bk=blink(8,49,58.5)
    def grab(s,t): x=1 if s=='L' else -1; p=np.array(at(t))+A(x*.205,.0,-.01+.09*shake(t)); return reach(s,p,(x*.9,-.1,-.35)),(x*.95,.25,0)
    fl=lambda t:None if t<40 else (lambda u:(A(.06+.10*math.sin(u*4.2)*min(1,u*1.6)+.10*u,-.66,max(.045,.46-.62*u)),(66*float(ss(u,.55,.70)),20*math.sin(u*4)*(u<.68),50*min(u,.7))))((t-40)/FPS)
    def f(t):
        b=float(bag(t)); sh=shake(t); w={}
        for s in'RL':
            g=grab(s,t); base=HANG['R'] if s=='R' else BAGL; g=(g[0],tuple(np.array(g[1])*(1 if np.array(g[1])@np.array(base[1])>=0 else -1)))
            if t<38: w[s]=blend(s,base,g,float(ss(t,3,12)))
            else: a=blend(s,g,HANG[s],float(ss(t,54,61))); w[s]=blend(s,a,SHRUG[s],float(ss(t,59.5,66)))
        return dict(t=t,mail=False,squash=float(q(t))+.022*sh,head=np.array(hd(t))+A(4*sh,0,0),chest=np.array(ch(t))+A(-2.2*sh,0,0),bag=(b,np.array(at(t))+A(0,0,.095*sh),tuple(np.array(tn(t))+A(7*sh,0,0))),open=float(op(t))+9*sh,wingR=w['R'],wingL=w['L'],lid=bk(t),flake=fl(t),beak=0)
    return n,f
CLIPS={'post':post,'nomail':nomail}
if __name__=='__main__':
    cam.data.lens=97; T0=Vector((.02,0,1.47)); cam.rotation_euler=(T0-cam.location).to_track_quat('-Z','Y').to_euler()
    name=env('CLIP','post'); n,fn=CLIPS[name](); y=Penguin(); out=env('OUT','out/'+name); os.makedirs(out,exist_ok=True); fr=[int(x) for x in os.environ['FRAMES'].split(',')] if 'FRAMES' in os.environ else range(n)
    for i in range(12): y.pose(fn(0),write=False)
    for f in range(n):
        want=f in fr and not os.path.exists(f'{out}/{f:03d}.png'); y.pose(fn(f),write=want)
        if want: render(f'{out}/{f:03d}.png',bg='#9AD4FF')
