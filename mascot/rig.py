"""Rig, animation and baking for the yeti.

    CLIP=celebrate OUT=out/celebrate .venv/bin/python rig.py      bake one clip to PNG frames
    CLIP=celebrate SAVE=yeti_celebrate.blend .venv/bin/python rig.py   save the rigged, animated scene

Body: a skeleton posed by eased keyframe tracks (anticipation, squash and stretch, overlap, arcs).
Fur, scarf end and cheeks of motion: spring physics driven by that skeleton, so they drag, overshoot and settle.
Jumps follow real ballistics: airtime and height always agree with gravity."""
import os; os.environ.setdefault('SNOW','0')
from yeti import *
from lib import GROOMS
import props, treasure, clothes, life
CLIP=os.environ.get('CLIP','idle'); BABY=CLIP.startswith('baby'); WEAR='night' if CLIP=='night' else CLIP.split('_')[1] if '_' in CLIP else None
if WEAR: clothes.dress(WEAR)
if BABY:
    os.environ['WHO']='baby'; import cast
    for o in [o for o in bpy.data.objects if o.type in('LIGHT','CAMERA') or o.name.startswith('Plane')]: bpy.data.objects.remove(o)
    bpy.context.view_layer.update()
    for g in GROOMS: d=g['obj'].data; v=np.empty(len(d.points)*3,'f'); d.attributes['position'].data.foreach_get('vector',v); M=np.array(g['obj'].matrix_world); g['X']=(v.reshape(-1,3).astype(float)@M[:3,:3].T+M[:3,3]).reshape(g['X'].shape); g['obj'].parent=None; g['obj'].matrix_world=Matrix.Identity(4)
def small(P):
    """the grown-up's body to the baby's, as in cast.py"""
    if not BABY: return P
    z=P[...,2]; k=np.clip((z-1.18)/.34,0,1); k=k*k*(3-2*k); q=P.copy(); q[...,0]*=.70+.28*k; q[...,1]*=.70+.28*k; q[...,2]=np.where(z<1.30,z*.52,.676+(z-1.30)*.98); return q
def grown(P): return (P-[0,0,-.598])/.98 if BABY else P
def little(P): return P*.98+[0,0,-.598] if BABY else P   # the same, for his face
FPS=24; G9=9.8
# ------------------------------------------------------------------ skeleton (rest pose, world space)
S={'hips':((0,0,.62),(0,0,.86),None),'spine':((0,0,.86),(0,0,1.12),'hips'),'chest':((0,0,1.12),(0,0,1.42),'spine'),'head':((-.02,0,1.44),(-.07,-.05,2.15),'chest'),
   'legR':((-.33,0,.62),(-.44,-.01,.12),'hips'),'legL':((.33,0,.62),(.44,-.01,.12),'hips'),'footR':((-.44,-.01,.1),(-.44,-.36,.06),None),'footL':((.44,-.01,.1),(.44,-.36,.06),None),
   'uarmR':((-.42,0,1.27),(-.8,-.03,.95),'chest'),'farmR':((-.8,-.03,.95),(-.9,-.14,.56),'uarmR'),'handR':((-.9,-.14,.54),(-.9,-.22,.28),'farmR'),
   'uarmL':((.42,0,1.27),(.94,-.12,.95),'chest'),'farmL':((.94,-.12,.95),(.9,-.36,1.08),'uarmL'),'handL':((.9,-.38,1.08),(.88,-.45,1.5),'farmL')}
B=list(S); H={b:small(np.array(S[b][0],float)) for b in B}; T={b:small(np.array(S[b][1],float)) for b in B}
def tr(v): m=np.eye(4); m[:3,3]=v; return m
def rot(x=0,y=0,z=0):
    x,y,z=np.radians([x,y,z]); cx,sx,cy,sy,cz,sz=np.cos(x),np.sin(x),np.cos(y),np.sin(y),np.cos(z),np.sin(z); m=np.eye(4)
    m[:3,:3]=np.array([[cz,-sz,0],[sz,cz,0],[0,0,1]])@np.array([[cy,0,sy],[0,1,0],[-sy,0,cy]])@np.array([[1,0,0],[0,cx,-sx],[0,sx,cx]]); return m
def about(p,m): return tr(p)@m@tr(-np.asarray(p))
def scl(x,y,z): return np.diag([x,y,z,1.])
def stretch(a0,b0,a1,b1):
    """maps segment a0-b0 onto a1-b1, keeping volume"""
    u=b0-a0; v=b1-a1; l0,l1=np.linalg.norm(u),np.linalg.norm(v); q=Vector(u).rotation_difference(Vector(v)); R=np.eye(4); R[:3,:3]=np.array(q.to_matrix()); k=l1/l0; d=(u/l0)[:,None]; A=np.eye(4); s=1/math.sqrt(k); A[:3,:3]=np.eye(3)*s+(k-s)*(d@d.T); return tr(a1)@R@A@tr(-a0)
# ------------------------------------------------------------------ tracks
def track(keys):
    """Smooth curve through (frame,value) keys: flat at extremes, never overshooting unless a key asks for it."""
    x=np.array([k[0] for k in keys],float); y=np.array([k[1] for k in keys],float)
    if len(x)==1: return lambda t:float(y[0])
    h=np.diff(x); d=np.diff(y)/h; m=np.zeros(len(x))
    for i in range(1,len(x)-1):
        if d[i-1]*d[i]>0: w1,w2=2*h[i]+h[i-1],h[i]+2*h[i-1]; m[i]=(w1+w2)/(w1/d[i-1]+w2/d[i])
    def f(t):
        if t<=x[0]: return float(y[0])
        if t>=x[-1]: return float(y[-1])
        i=int(np.searchsorted(x,t,'right')-1); s=(t-x[i])/h[i]
        return float((1+2*s)*(1-s)**2*y[i]+s*(1-s)**2*h[i]*m[i]+s*s*(3-2*s)*y[i+1]+s*s*(s-1)*h[i]*m[i+1])
    return f
def hop(t0,height):
    """ballistic arc: returns (function of frame, airtime in frames)"""
    air=2*math.sqrt(2*height/G9)*FPS
    def f(t): s=(t-t0)/FPS; return max(0.,math.sqrt(2*G9*height)*s-.5*G9*s*s) if 0<=t-t0<=air else 0.
    return f,air
# Arm poses: where the upper arm (u) and forearm (f) point, and how the hand (h) is turned, relative to the chest.
def arm(uL,fL,hL,uR,fR,hR): return dict(L=(uL,fL,hL),R=(uR,fR,hR))
_d=lambda b:tuple((T[b]-H[b])/np.linalg.norm(T[b]-H[b]))
UPL=(_d('uarmL'),_d('farmL'),(0,0,0)); DNR=(_d('uarmR'),_d('farmR'),(0,0,0))
REST=arm((.60,-.06,-.80),(.10,-.36,-.93),(88,0,-6),*DNR)
UP=arm(*UPL,*DNR)
CHEER=arm((.62,-.12,.74),(.10,-.10,1),(-6,0,0),(-.62,-.12,.74),(-.10,-.10,1),(0,172,0))
JOLT=arm((.93,-.2,.05),(.30,-.36,.88),(0,0,14),(-.93,-.2,.05),(-.30,-.36,.88),(0,158,-14))
SHRUG=arm((.66,-.10,-.62),(.80,-.50,.22),(48,0,-52),(-.66,-.10,-.62),(-.80,-.50,.22),(-20,104,0))
DOZE=arm((.54,-.08,-.84),(-.04,-.40,-.92),(92,0,-4),(-.56,-.08,-.82),(.04,-.34,-.94),(0,0,0))
def mix(a,b,k):
    o={}
    for s in 'LR':
        u=[unit(np.array(a[s][i],float)*(1-k)+np.array(b[s][i],float)*k) for i in(0,1)]; o[s]=(u[0],u[1],np.array(a[s][2],float)*(1-k)+np.array(b[s][2],float)*k)
    return o
def sinp(t,n,amp=1,ph=0): return amp*math.sin(2*math.pi*(t/n+ph))
def blinkat(*fs): return lambda t:max([0]+[max(0,1-abs(t-f)/2.2) for f in fs])
def clips():
    C={}
    # breathing with weight drifting from foot to foot; loops exactly
    n=72
    def idle(t): b=sinp(t,n/2); return dict(squash=1+.012*b,dx=sinp(t,n,.022),lean=sinp(t,n,1.1,-.05),head=(1.2*sinp(t,n/2,1,-.12),sinp(t,n,2.2,-.12),sinp(t,n,2.5,-.2)),arms=mix(REST,UP,.018*b),lid=blinkat(20,24.5,58)(t),look=.35*track([(0,0),(28,0),(33,1),(48,1),(53,0),(72,0)])(t))
    C['idle']=(n,True,idle)
    # thumbs up: dip, swing up in an arc, overshoot, settle, hold with a proud nod
    n=54; a=track([(0,0),(5,-.12),(13,1.13),(17,.95),(21,1.02),(26,1),(42,1),(52,0),(54,0)]); q=track([(0,1),(5,.93),(12,1.05),(16,.985),(20,1.005),(24,1),(54,1)]); hd=track([(0,0),(5,5),(12,-7),(18,2),(26,0),(30,5),(34,-1),(54,0)])
    C['thumbsup']=(n,False,lambda t:dict(squash=q(t),lean=-3.2*a(t-1),dx=.02*a(t),head=(hd(t-1.5),-5*a(t-2),0),arms=mix(REST,UP,a(t)),lid=max(blinkat(6,47)(t),.55*track([(24,0),(29,1),(38,1),(43,0)])(t)),mouth='smile'))
    # celebrate: crouch, launch, float, land heavy, rebound, settle
    t0=11; f,air=hop(t0,.42); L=t0+air; n=int(L+27)
    q2=track([(0,1),(4,1.02),(t0-2.2,.80),(t0+1,1.13),(t0+air*.5,1.0),(L-1,1.07),(L+2.2,.80),(L+7,1.06),(L+11,.975),(L+16,1.008),(L+21,1),(n,1)])
    ar=track([(0,0),(t0-2,-.45),(t0+4,1.15),(L-1,1.0),(L+3,.35),(L+8,.75),(L+13,.0),(n,0)]); hx=track([(0,0),(t0-2,12),(t0+3,-12),(L,-4),(L+3,14),(L+8,-5),(L+14,1),(n,0)])
    f2,air2=hop(L+5,.05)
    CH=CHEER
    C['celebrate']=(n,False,lambda t:dict(z=f(t),squash=q2(t),head=(hx(t-1.2),0,0),arms=mix(REST,CH,ar(t)),feet=track([(t0,0),(t0+air*.45,1),(L-1,.15),(L,0)])(t),lid=.9*track([(t0+1,0),(t0+4,1),(L-2,1),(L+4,1),(L+9,0)])(t),mouth='open' if t0-1<t<L+12 else 'smile',puff=.25*track([(t0,0),(L-2,1),(L+6,0)])(t)))
    # startled: a small involuntary hop, fur stands up, slow relief
    f3,air3=hop(3,.13); L3=3+air3; n=44; q3=track([(0,1),(2,.94),(5,1.12),(L3,1.04),(L3+3,.9),(L3+7,1.03),(L3+12,1),(28,1),(34,1.03),(41,.985),(44,1)]); sp=track([(0,0),(3,.2),(6,1),(24,.85),(36,0),(44,0)])
    ST=JOLT
    C['startled']=(n,False,lambda t:dict(z=f3(t),squash=q3(t),head=(-9*sp(t-1),0,0),bend=-4*sp(t),arms=mix(REST,ST,sp(t)),wide=sp(t),puff=sp(t),lid=blinkat(29,33)(t),mouth='o' if sp(t)>.4 else 'smile'))
    # sleep: slow breath, head sinks and catches itself slightly; loops
    n=96
    C['sleep']=(n,True,lambda t:dict(squash=.965+.02*sinp(t,n/2),bend=5+.8*sinp(t,n/2),head=(19+2.2*sinp(t,n/2,1,-.12)+3*track([(0,0),(60,0),(76,1),(82,-.4),(88,.1),(96,0)])(t),4+sinp(t,n,1.5),0),arms=mix(DOZE,REST,.05*sinp(t,n/2)),lid=1,mouth='flat'))
    # puzzled: for empty screens. Tilts, looks around, shrugs
    n=72; tl=track([(0,0),(4,-.2),(12,1.1),(16,1),(34,1),(42,-1.1),(46,-1),(60,-1),(70,0),(72,0)]); sh=track([(0,0),(46,0),(49,-.15),(54,1.1),(57,.95),(62,1),(70,0),(72,0)])
    SH=SHRUG
    C['puzzled']=(n,False,lambda t:dict(squash=1+.03*sh(t)-.012*abs(tl(t)),lean=1.6*tl(t-2),head=(3,13*tl(t),-12*tl(t-1)),look=.9*tl(t+2),arms=mix(REST,SH,sh(t)),lid=blinkat(9,38,66)(t),mouth='flat' if 6<t<66 else 'smile'))
    # pull to refresh: book, read, found, toss
    props.story(C,track,mix,REST,SHRUG,rot,tr,blinkat,hop,sinp)
    # the backup of an account: chest, bury, quiz, right, wrong, dig, treasure
    treasure.story(C,track,mix,REST,SHRUG,UP,CHEER,rot,tr,blinkat,hop,sinp)
    life.story(C,track,mix,REST,SHRUG,UP,CHEER,JOLT,blinkat,hop,sinp,arm)
    for w in clothes.WORN: C.update({f'{c}_{w}':C[c] for c in('idle','thumbsup','book','read','found','toss')})
    return C
# ------------------------------------------------------------------ pose to bone matrices
def reach(s,at,to):
    """directions of upper arm and forearm that bring the wrist from the shoulder `at` to `to`, elbow out and down"""
    a,b=np.linalg.norm(H['farm'+s]-H['uarm'+s]),np.linalg.norm(H['hand'+s]-H['farm'+s]); d=to-at; l=np.linalg.norm(d); d=d/l; l=float(np.clip(l,abs(a-b)+.02,a+b-.004)); x=(a*a-b*b+l*l)/(2*l); h=math.sqrt(max(0,a*a-x*x))
    q=np.array([(-1 if s=='R' else 1)*.8,.1,-.7]); q=unit(q-d*(q@d)); e=d*x+q*h; return e/a,(d*l-e)/b
def solve(p):
    D={}; z=p.get('z',0.); q=p.get('squash',1.); w=1/math.sqrt(q); foot=p.get('feet',0.)
    st=p.get('step',{})
    for s,x in(('R',-1),('L',1)): f_=st.get(s,{}); D['foot'+s]=tr((0,f_.get('fw',0),z+f_.get('up',0)))@about(H['foot'+s],rot(x=38*foot+140*f_.get('up',0)))
    drop=(q-1)*.62*(.52 if BABY else 1)
    base=tr((p.get('dx',0.),0,z+drop))
    D['hips']=base@about(H['hips'],rot(y=p.get('lean',0)*.4,x=p.get('bend',0)*.3)@scl(w,w,q))
    D['spine']=D['hips']@about(H['spine'],rot(y=p.get('lean',0)*.4,x=p.get('bend',0)*.5))
    D['chest']=D['spine']@about(H['chest'],rot(y=p.get('lean',0)*.5,x=p.get('bend',0)*.6))
    hx,hy,hz=p.get('head',(0,0,0)); un=scl(1/w**.7,1/w**.7,1/q**.7)   # the head keeps most of its shape
    D['head']=D['chest']@about(H['head'],rot(hx,hy,hz)@un)
    A=p['arms']; C=D['chest'][:3,:3]; C=C@np.diag(1/np.linalg.norm(C,axis=0))   # chest turn without its squash
    def turn(b,to): m=np.eye(4); m[:3,:3]=C@np.array(Vector(T[b]-H[b]).rotation_difference(Vector(to)).to_matrix()); return m
    for s in 'RL':
        u,f,h=A[s]; at=(D['chest']@np.r_[H['uarm'+s],1])[:3]
        if s in p.get('grab',{}):
            to,k,hh=p['grab'][s]; a,b=reach(s,at,np.asarray(to)); u=unit(np.array(u)*(1-k)+C.T@a*k); f=unit(np.array(f)*(1-k)+C.T@b*k); h=np.array(h)*(1-k)+np.array(hh)*k
        a=D['uarm'+s]=tr(at)@turn('uarm'+s,u)@tr(-H['uarm'+s]); at=(a@np.r_[H['farm'+s],1])[:3]
        a=D['farm'+s]=tr(at)@turn('farm'+s,f)@tr(-H['farm'+s]); at=(a@np.r_[H['hand'+s],1])[:3]
        m=np.eye(4); m[:3,:3]=C@rot(*h)[:3,:3]; D['hand'+s]=tr(at)@m@tr(-H['hand'+s])
        hip=(D['hips']@np.r_[H['leg'+s],1])[:3]; ank=(D['foot'+s]@np.r_[T['leg'+s],1])[:3]; D['leg'+s]=stretch(H['leg'+s],T['leg'+s],hip,ank)
    return D
# ------------------------------------------------------------------ skinning
def segd(P,b): a,u=H[b],T[b]-H[b]; h=np.clip(((P-a)@u)/(u@u),0,1); return np.linalg.norm(P-a-h[:,None]*u,axis=1)
def weights(P,bones,pw=5): d=np.stack([segd(P,b) for b in bones],1); w=1/(d+.03)**pw; w/=w.sum(1,keepdims=True); W=np.zeros((len(P),len(B))); W[:,[B.index(b) for b in bones]]=w; return W
BODY=['hips','spine','chest','legR','legL']; SRC={'body':BODY,'armR':['chest','uarmR','farmR'],'armL':['chest','uarmL','farmL'],'head':['head'],'bob':['head'],'gbody':BODY,'gslR':['chest','uarmR','farmR'],'gslL':['chest','uarmL','farmL']}
def bone_for(name):
    n=name.split('.')[0]
    if n in SRC: return SRC[n]
    if n.startswith('foot'): return None
    if n.startswith(('sc','fr')): return ['chest']
    if n=='handR': return ['handR']
    if n=='handL': return ['handL']
    return ['head']
def skin(P,W,M): return np.einsum('nb,bij,nj->ni',W,M[:,:3,:3],P)+W@M[:,:3,3]
class Yeti:
    def __init__(s):
        s.parts=[]; s.face=[]; s.book=s.specs=s.things=None
        for o in [o for o in bpy.data.objects if o.type=='MESH' and not o.name.startswith(('snow','Plane'))]:
            n=len(o.data.vertices); v=np.empty(n*3,'f'); o.data.vertices.foreach_get('co',v); v=v.reshape(-1,3).astype(float); M=np.array(o.matrix_world); v=v@M[:3,:3].T+M[:3,3]
            o.parent=None; o.matrix_world=Matrix.Identity(4); o.data.vertices.foreach_set('co',v.astype('f').ravel()); k=o.name.split('.')[0]
            if k in('eye','gl'): s.face.append((o,grown(v),k)); continue
            if k.startswith('smile'): s.smile=getattr(s,'smile',[])+[(o,grown(v))]; continue
            b=bone_for(o.name) or ['footR' if v[:,0].mean()<0 else 'footL']
            s.parts.append([o,v,weights(v,b),k in('sc3','fr') or k.startswith('fr_')])
        s.mouths()
        s.hair=[dict(g,W=weights(g['X'][:,0],SRC[g['src'].split('.')[0]]),src=g['src'].split('.')[0]) for g in GROOMS]
        # one spring per lock of fur
        for g in s.hair:
            c=g['clump']; k=c.max()+1; cnt=np.maximum(np.bincount(c,minlength=k),1); av=lambda a:np.stack([np.bincount(c,a[:,j],k) for j in range(a.shape[1])],1)/cnt[:,None]
            g['k']=k; g['tip']=av(g['X'][:,-1]); g['Wt']=av(g['W']); g['len']=np.maximum(np.linalg.norm(av(g['X'][:,-1]-g['X'][:,0]),axis=1),.03); g['w0']=2*math.pi*np.random.default_rng(3).uniform(3.1,4.4,k)*(1.25 if g['src']=='head' else 1)*np.sqrt(.2/g['len'])
        s.book=props.Book(); s.specs=props.Specs(); s.things=treasure.Treasure(); s.life=life.Life()
        s.reset()
    def mouths(s):
        def m(name,pts,r): 
            o=tube(name,[on(*p) for p in pts],r,DK); out=[]
            for q in [o]+list(o.children): n=len(q.data.vertices); v=np.empty(n*3,'f'); q.data.vertices.foreach_get('co',v); M=np.array(q.matrix_world); v=v.reshape(-1,3)@M[:3,:3].T+M[:3,3]; q.parent=None; q.matrix_world=Matrix.Identity(4); q.data.vertices.foreach_set('co',v.astype('f').ravel()); out.append((q,v.astype(float)))
            return out
        s.m={'smile':s.smile,'flat':m('flat',[(x,-.078,.004) for x in np.linspace(-.06,.06,5)],[.008]*5)}
        bpy.context.view_layer.update()
        def oval(name,x,z,sx,sz):
            o=feature(name,x,z,sx,sz); bpy.context.view_layer.update(); n=len(o.data.vertices); v=np.empty(n*3,'f'); o.data.vertices.foreach_get('co',v); M=np.array(o.matrix_world); v=v.reshape(-1,3)@M[:3,:3].T+M[:3,3]; o.matrix_world=Matrix.Identity(4); o.rotation_euler=(0,0,0); o.location=(0,0,0); return [(o,v.astype(float))]
        s.m['o']=oval('mo',0,-.085,.024,.03); 
        def moon(l,zc,k):   # flatten the top half: a laughing D shape
            for o,v in l: q=(v-np.array(HC))@HRn; q[:,2]=np.where(q[:,2]>zc,zc+(q[:,2]-zc)*k,q[:,2]); v[:]=q@HRn.T+np.array(HC)
            return l
        s.m['open']=moon(oval('mop',0,-.036,.098,.098),-.036,.12); tg=oval('tongue',0,-.098,.055,.032); tm=mat('tongue','#E58A8F',rough=.4,sss=.1)
        for o,v in tg: o.data.materials.clear(); o.data.materials.append(tm); v+=HRn@np.array([0,-.008,0])
        s.m['open']+=tg
    def reset(s):
        for g in s.hair: g['p']=None
        s.scarf=None
    def pose(s,p,dt=1/FPS,sub=6,write=True):
        D=solve(p); M=np.stack([D[b] for b in B]); s.M=M; hd=D['head']
        # fur springs
        puff=p.get('puff',0.)
        for g in s.hair:
            goal=skin(g['tip'],g['Wt'],M)
            if g['p'] is None: g['p']=goal.copy(); g['v']=np.zeros_like(goal); g['old']=goal.copy()
            h=dt/sub
            for i in range(sub):
                tgt=g['old']+(goal-g['old'])*((i+1)/sub); a=g['w0'][:,None]**2*(tgt-g['p'])-2*.32*g['w0'][:,None]*g['v']; g['v']+=a*h; g['p']+=g['v']*h
            g['old']=goal; off=g['p']-goal; l=np.linalg.norm(off,axis=1,keepdims=True); mx=(.12 if g['obj'].name.startswith(('f_ank','f_wri')) else .22 if g['src']=='head' else .6)*g['len'][:,None]; g['off']=off*np.where(l>mx,mx/np.maximum(l,1e-9),1)
        # scarf end: a hanging chain pushed out by the belly
        c=D['chest']; rest=np.array([[.2,-.56,1.34],[.23,-.62,1.14],[.25,-.62,.95],[.265,-.6,.76],[.27,-.59,.56]]); rest=small(rest); goal=rest@c[:3,:3].T+c[:3,3]
        if s.scarf is None: s.scarf=goal.copy(); s.sv=np.zeros_like(goal); s.sold=goal[0].copy()
        L=np.linalg.norm(np.diff(rest,axis=0),axis=1); h=dt/sub
        for i in range(sub):
            top=s.sold+(goal[0]-s.sold)*((i+1)/sub); prev=s.scarf.copy(); lag=np.array([0,1.6,1.1,.8,.6])[:,None]
            s.sv+=h*(np.array([0,0,-G9])*.55+(goal-s.scarf)*26*lag); s.sv*=.93; s.scarf=s.scarf+s.sv*h
            for _ in range(8):
                s.scarf[0]=top
                for j in range(4):
                    d=s.scarf[j+1]-s.scarf[j]; l=np.linalg.norm(d); e=(l-L[j])/l*d
                    if j: s.scarf[j]+=e*.5; s.scarf[j+1]-=e*.5
                    else: s.scarf[j+1]-=e
                q=s.scarf[1:]; bc=(D['spine']@np.r_[small(np.array([0,0,.9])),1])[:3]; r=np.array([.72,.61,.62])*(np.array([.70,.70,.52]) if BABY else 1); u=(q-bc)/r; n=np.linalg.norm(u,axis=1); 
                ins=n<1; q[ins]=bc+u[ins]/n[ins,None]*r; s.scarf[1:]=q
            s.sv=(s.scarf-prev)/h; s.sv=np.clip(s.sv,-9,9)
        s.sold=goal[0]
        if not write: return
        zs=rest[:,2]; dsc=s.scarf-goal
        for o,v,W,sc in s.parts:
            x=skin(v,W,M)
            if sc: x=x+np.stack([np.interp(-v[:,2],-zs,dsc[:,j]) for j in range(3)],1)
            o.data.vertices.foreach_set('co',x.astype('f').ravel()); o.data.update()
        for g in s.hair:
            X=g['X']; k=X.shape[1]; t=np.linspace(0,1,k); x=np.stack([skin(X[:,j],g['W'],M) for j in range(k)],1)
            if puff: # fur stands up: strands swing towards the skin normal, approximated by the direction from the bone axis
                r=x[:,0]; n=unit(r-skin(np.stack([H[b] for b in B])[g['W'].argmax(1)]*0+s.axis(X[:,0],g['W']),g['W'],M)); ln=np.linalg.norm(x[:,-1]-r,axis=1)[:,None,None]; k_=np.where((X[:,0,0]>-.12)&(X[:,0,0]<.62)&(X[:,0,1]<-.1)&(X[:,0,2]>.45)&(X[:,0,2]<1.5),.06,1.)*(.38 if g['src']=='head' else 1); x=x+puff*.55*k_[:,None,None]*(ln*t[None,:,None]*n[:,None]-(x-r[:,None])*.75)
            x=x+g['off'][g['clump']][:,None]*(t**1.6)[None,:,None]
            g['obj'].data.attributes['position'].data.foreach_set('vector',x.astype('f').ravel()); g['obj'].data.update_tag()
        lid=float(np.clip(p.get('lid',0),0,1)); wide=p.get('wide',0.); look=p.get('look',0.)*.045
        for o,v,k in s.face:
            q=(v-np.array(HC))@HRn; sx=1 if v[:,0].mean()>HC[0]+.0 else -1; cx=q[:,0].mean() if k=='eye' else sx*.15; q[:,0]-=sx*.15; 
            if k=='eye': q[:,2]=ez-.012*lid+(q[:,2]-ez)*(1-.88*lid)*(1+.28*wide); q[:,0]*=(1+.12*lid+.22*wide)
            else: q[:,2]=ez+(q[:,2]-ez)*(1+.2*wide); q[:,1]+=.2*(lid>.35)
            q[:,0]+=sx*.15+look; x0=sx*.15; dy=lambda x:-.4*np.sqrt(np.maximum(0,1-(x/.47)**2)); q[:,1]+=dy(x0+look)-dy(x0)
            w=little(q@HRn.T+np.array(HC)); o.data.vertices.foreach_set('co',(w@hd[:3,:3].T+hd[:3,3]).astype('f').ravel()); o.data.update()
        s.book.pose(p.get('book'),(p.get('book') or {}).get('m')); s.specs.pose(None if WEAR=='summer' else p.get('specs'),D); s.things.pose(p,D); s.life.pose(p,D)
        mo=p.get('mouth','smile')
        for n,l in s.m.items():
            for o,v in l: o.hide_render=n!=mo; o.data.vertices.foreach_set('co',(little(v)@hd[:3,:3].T+hd[:3,3]).astype('f').ravel()); o.data.update()
    def axis(s,P,W):
        b=W.argmax(1); a=np.stack([H[x] for x in B])[b]; u=np.stack([T[x]-H[x] for x in B])[b]; h=np.clip(((P-a)*u).sum(1)/(u*u).sum(1),0,1); return a+h[:,None]*u
def _bind(self,rig):
    """Skins every mesh to the armature with the same weights the baker uses. Fur follows its main bone here; its springs live in this script."""
    parts=[(o,v,W) for o,v,W,_ in self.parts]+[(o,v,weights(v,['head'])) for o,v,_ in self.face]+[(o,v,weights(v,['head'])) for l in self.m.values() for o,v in l]
    for o,v,W in parts:
        o.data.vertices.foreach_set('co',v.astype('f').ravel()); o.data.update(); o.parent=rig; m=o.modifiers.new('rig','ARMATURE'); m.object=rig
        for i,b in enumerate(B):
            w=W[:,i]; idx=np.nonzero(w>.01)[0]
            if len(idx):
                g=o.vertex_groups.new(name=b)
                for q in np.unique(np.round(w[idx],2)): g.add(idx[np.round(w[idx],2)==q].tolist(),float(max(q,.01)),'REPLACE')
    main={'head':'head','body':'spine','armR':'uarmR','armL':'uarmL'}; sc=bpy.context.scene; rig.data.pose_position='REST'; bpy.context.view_layer.update()
    for g in self.hair:
        k=g['X'].shape[1]; g['obj'].data.attributes['position'].data.foreach_set('vector',g['X'].astype('f').ravel()); g['obj'].data.update_tag(); c=g['obj'].constraints.new('CHILD_OF'); c.target=rig; c.subtarget=main[g['src']]; c.inverse_matrix=(rig.matrix_world@rig.pose.bones[main[g['src']]].matrix).inverted()
    for n,l in self.m.items():
        for o,_ in l: o.hide_render=o.hide_viewport=n!='smile'
    rig.data.pose_position='POSE'
Yeti.bind=_bind
def armature(name,n,fn):
    """A real Blender armature carrying the same animation, for anyone editing the .blend"""
    ar=bpy.data.armatures.new('yeti_rig'); o=link(bpy.data.objects.new('yeti_rig',ar)); bpy.context.view_layer.objects.active=o; bpy.ops.object.mode_set(mode='EDIT')
    for b in B: e=ar.edit_bones.new(b); e.head,e.tail=H[b],T[b]
    for b in B:
        if S[b][2]: ar.edit_bones[b].parent=ar.edit_bones[S[b][2]]; ar.edit_bones[b].inherit_scale='NONE'
    bpy.ops.object.mode_set(mode='POSE')
    for f in range(n):
        D=solve(fn(f))
        for b in B:
            pb=o.pose.bones[b]; pb.rotation_mode='QUATERNION'; pb.matrix=Matrix(D[b])@ar.bones[b].matrix_local; bpy.context.view_layer.update()
            for c in('location','rotation_quaternion','scale'): pb.keyframe_insert(c,frame=f+1)
    bpy.ops.object.mode_set(mode='OBJECT'); return o
if __name__=='__main__':
    C=clips(); name=env('CLIP','idle'); n,loop,fn=C[name]; stage(); y=Yeti(); sc=bpy.context.scene; sc.render.fps=FPS
    cam=sc.camera; cam.data.lens=env('LENS',97); T0=Vector((.02,0,env('AIMZ',1.47))); cam.rotation_euler=(T0-cam.location).to_track_quat('-Z','Y').to_euler()
    out=env('OUT','out/'+name); os.makedirs(out,exist_ok=True); fr=[int(x) for x in os.environ['FRAMES'].split(',')] if 'FRAMES' in os.environ else range(n)
    for i in range(-(2*n if loop else 24),0): y.pose(fn(i%n if loop else 0),write=False)   # let the physics settle first
    if os.environ.get('SAVE'):
        o=armature(name,n,fn); y.bind(o); sc.frame_start,sc.frame_end=1,n; sc.frame_set(1); bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(os.environ['SAVE']),compress=True); sys.exit()
    for f in range(n):
        want=f in fr and not os.path.exists(f'{out}/{f:03d}.png'); y.pose(fn(f),write=want)
        if want: render(f'{out}/{f:03d}.png',bg='#9AD4FF')
