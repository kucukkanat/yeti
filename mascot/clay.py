"""Solid sculpting with distance fields: smooth masses joined with soft blends, creases cut with tapering tools.
Local axes for every form: u = right, v = towards the viewer, w = up."""
import numpy as np
from skimage import measure
P=lambda *a:np.array(a,float)
def ell(p,c,r): q=(p-P(*c)); k0=np.linalg.norm(q/P(*r),axis=-1); k1=np.linalg.norm(q/P(*r)**2,axis=-1); return k0*(k0-1)/np.maximum(k1,1e-6)
def box(p,c,h,r): q=np.abs(p-P(*c))-(P(*h)-r); return np.linalg.norm(np.maximum(q,0),axis=-1)+np.minimum(q.max(-1),0)-r
def cone(p,a,b,ra,rb):
    a,b=P(*a),P(*b); d=b-a; h=np.clip(((p-a)@d)/(d@d),0,1); return np.linalg.norm(p-a-h[...,None]*d,axis=-1)-(ra+(rb-ra)*h)
def limb(p,pts,rs,k=.03):
    d=cone(p,pts[0],pts[1],rs[0],rs[1])
    for i in range(1,len(pts)-1): d=join(d,cone(p,pts[i],pts[i+1],rs[i],rs[i+1]),k)
    return d
def join(a,b,k): h=np.clip(.5+.5*(b-a)/k,0,1); return b*(1-h)+a*h-k*h*(1-h)
def cut(a,b,k): return -join(-a,b,k)     # remove tool b from a, with a rounded lip of size k
def onto(f,p,d,far=.4):
    """slide point p along direction d until it meets the surface of f, coming from outside"""
    p,d=P(*p),P(*d); d/=np.linalg.norm(d); t=np.linspace(far,-far,400); v=f(p+t[:,None]*d); i=np.argmax(v<0); return p+t[i]*d
def crease(f,path,rmax,sink=.004,lip=.02,fade=(0,1)):
    """path: (point, direction to look for the surface from). Deepest at the start, dying away at the end."""
    q=[onto(f,p,d)-P(*d)/np.linalg.norm(d)*sink for p,d in path]; n=len(q); s=np.linspace(0,1,n); r=rmax*np.clip((1-s)/(1-fade[0]+1e-9),0,1)**.7+.0008; q=[x+P(*d)/np.linalg.norm(d)*(rmax-ri)*.55 for x,(p,d),ri in zip(q,path,r)]
    def g(p):
        d=np.full(p.shape[:-1],9.)
        for i in range(n-1): d=np.minimum(d,cone(p,q[i],q[i+1],r[i],r[i+1]))
        return d
    return lambda p:cut(f(p),g(p),lip)
def mesh(f,lo,hi,step=.0065):
    ax=[np.arange(a,b+step,step) for a,b in zip(lo,hi)]; G=np.stack(np.meshgrid(*ax,indexing='ij'),-1); v,t,_,_=measure.marching_cubes(f(G),0,spacing=(step,)*3); return v+P(*lo),t[:,::-1]
# ------------------------------------------------------------------ the forms
def thumbs_up():
    def fist(p):
        q=p.copy(); q[...,0]=(q[...,0]-.01)/(1+.30*np.clip(q[...,2],-.25,.25))+.01        # narrower towards the little finger
        d=box(q,(.03,-.005,0),(.118,.118,.2),.098)                                          # palm and back of the hand: one smooth block
        for w,x,r,v in ((.112,-.052,.082,.062),(-.008,-.066,.084,.066),(-.122,-.044,.074,.056)): d=join(d,cone(p,(.045,v-.012,w),(x,v,w),r*.94,r),.022)
        return d
    f=fist
    for w in (.056,-.064): f=crease(f,[((-.02,-.045,w),(-1,-.25,0)),((-.02,.0,w),(-1,0,0)),((-.05,.03,w),(-1,.7,0)),((-.07,0,w+.001),(-.35,1,0)),((-.03,0,w+.003),(0,1,0)),((.02,0,w+.007),(0,1,0)),((.07,0,w+.012),(0,1,0))],.0145,sink=.007,lip=.015)
    th=lambda p:limb(p,[(.050,-.035,.08),(.062,-.014,.20),(.044,.010,.285),(.014,.014,.345)],[.100,.081,.091,.081],.09)
    g=lambda p:join(f(p),th(p),.012)                                                       # thumb tucks in behind the first finger
    return crease(g,[((.0,0,.262),(-.25,1,0)),((.03,0,.256),(0,1,0)),((.075,0,.262),(.2,1,0))],.003,sink=0,lip=.02)
def relaxed():
    def f(p):
        d=box(p,(-.005,-.01,.055),(.168,.115,.165),.108)
        for x,z,r,v in ((-.108,-.078,.073,.035),(-.012,-.098,.082,.046),(.082,-.086,.073,.040)): d=join(d,limb(p,[(x*.92,.02,.06),(x,v+.008,-.02),(x*1.02,v-.018,z)],[r*1.02,r*1.05,r*.9],.04),.03)
        return d
    for x,l in ((-.063,-.0),(.036,.035)): f=crease(f,[((x+.002,-.03,-.1),(0,-.1,-1)),((x,.03,-.1),(0,.2,-1)),((x,0,-.13),(0,1,-.6)),((x-.002,0,-.09),(0,1,-.1)),((x-.007,0,-.045),(0,1,0)),((x-.013,0,l),(0,1,0))],.015,sink=.007,lip=.016)
    th=lambda p:limb(p,[(.112,-.005,.135),(.168,.055,.075),(.178,.085,.0),(.158,.092,-.045)],[.088,.082,.082,.068],.05)
    return lambda p:join(f(p),th(p),.013)
def foot(s=1):
    """s=1: big toe on the left as seen from the front"""
    def f(p):
        d=join(ell(p,(0,-.10,.05),(.232,.27,.205)),ell(p,(0,.05,.04),(.238,.25,.165)),.1)
        for x,v,rx,ry,rz in ((-.150*s,.160,.122,.150,.142),(.018*s,.200,.112,.150,.148),(.165*s,.140,.090,.140,.122)): d=join(d,ell(p,(x,v,.045),(rx,ry,rz)),.045)
        return cut(d,p[...,2]+0.,.035)
    f0=f
    for x,b in ((-.066*s,.004*s),(.106*s,-.020*s)): f0=crease(f0,[((x,0,.012),(0,1,0)),((x,0,.05),(0,1,.05)),((x+b*.15,0,.09),(0,1,.35)),((x+b*.4,.12,.10),(0,.7,1)),((x+b*.75,.10,.1),(0,.35,1)),((x+b,.05,.1),(0,.1,1))],.017,sink=.012,lip=.02)
    return f0
