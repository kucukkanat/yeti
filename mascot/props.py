"""The yeti's book and reading glasses, and the four clips they are for: book (taking them out), read (loop), found, toss.

The book is the source of truth: while he holds it, his wrists are solved to its edges (two-bone reach in rig.solve)."""
from yeti import *
COVER=mat('cover','#2F55D4',rough=.5,sss=0,coat=.25); PAPER=mat('paper','#FFF6E6',rough=.85,sss=0); INK=mat('ink','#8C93B4',rough=.9,sss=0); GOLD=mat('gold','#F2B233',rough=.28,sss=0,coat=.6)
PW,PH=.47,.62   # one page
def _mesh(name,nu,nv,m):
    """a grid with a front, a back and a rim: nu by nv points on each side"""
    f=[]; k=nu*nv; i=lambda a,b,s:s*k+a*nv+b
    for a in range(nu-1):
        for b in range(nv-1): f+=[(i(a,b,0),i(a+1,b,0),i(a+1,b+1,0),i(a,b+1,0)),(i(a,b,1),i(a,b+1,1),i(a+1,b+1,1),i(a+1,b,1))]
    for a in range(nu-1): f+=[(i(a,0,0),i(a,0,1),i(a+1,0,1),i(a+1,0,0)),(i(a,nv-1,0),i(a+1,nv-1,0),i(a+1,nv-1,1),i(a,nv-1,1))]
    for b in range(nv-1): f+=[(i(0,b,0),i(0,b+1,0),i(0,b+1,1),i(0,b,1)),(i(nu-1,b,0),i(nu-1,b,1),i(nu-1,b+1,1),i(nu-1,b+1,0))]
    me=bpy.data.meshes.new(name); me.from_pydata([(0,0,0)]*(2*k),[],f); me.update(); o=link(bpy.data.objects.new(name,me)); me.materials.append(m); return o
def _put(o,P,M): P=P.reshape(-1,3)@M[:3,:3].T+M[:3,3]; o.data.vertices.foreach_set('co',P.astype('f').ravel()); o.data.update()
NU,NV=13,3
class Book:
    """Local space: x across, y up the page, z towards the reader. Closed, both halves stand up on z and meet."""
    def __init__(s):
        s.cover=[_mesh('cover',NU,NV,COVER) for _ in'ab']; s.block=[_mesh('block',NU,NV,PAPER) for _ in'ab']; s.leaf=[_mesh('leaf',NU,NV,PAPER) for _ in'abcd']; s.ink=[_mesh('ink',NU,2,INK) for _ in range(12)]; s.spine=_mesh('spine',9,NV,COVER)
        s.all=s.cover+s.block+s.leaf+s.ink+[s.spine]
    def half(s,side,ang,w,h,lo,hi,curl=0.,y0=0.,x0=0.,x1=1.,nv=NV,belly=0.):
        """points of a slab hinged at the spine. ang: degrees up from flat; curl bends it towards the reader further out; belly swells it near the spine, as open pages do"""
        u=np.linspace(x0,x1,NU); a=np.radians(ang+curl*(u-.0)); d=w/(NU-1)*(x1-x0); c=np.radians(ang+curl*(np.linspace(0,1,60)))
        fx=np.r_[0,np.cumsum(np.cos(c))*w/60]; fz=np.r_[0,np.cumsum(np.sin(c))*w/60]; g=np.linspace(0,1,61); X=np.interp(u,g,fx); Z=np.interp(u,g,fz); n=np.stack([-np.sin(a),np.cos(a)],1); sw=belly*np.sin(np.pi*np.clip(u,0,1)**.6)
        out=[]
        for t in(hi,lo):
            k=t+(sw if t==hi or lo>.03 else 0); x=(X+n[:,0]*k)*side; z=Z+n[:,1]*k; out.append(np.stack([np.repeat(x,nv),np.tile(np.linspace(-h/2,h/2,nv)+y0,NU),np.repeat(z,nv)],1))
        return np.concatenate(out)
    def pose(s,b,Rw):
        for o in s.all: o.hide_render=b is None
        if b is None: return
        op=b.get('open',1.); ang=90-(90-9)*op; M=Rw; g=.03*(1-op)
        for i,sd in enumerate((-1,1)):
            sh=np.array([sd*(.05*(1-op)+.012),0,0])
            _put(s.cover[i],s.half(sd,ang,PW+.03,PH+.05,-.026,0)+sh,M); _put(s.block[i],s.half(sd,ang,PW,PH,.002,.05,belly=.035*op)+sh,M)
            for j in range(6):   # lines of writing
                o=s.ink[i*6+j]; o.hide_render=op<.5; ln=[.9,.8,.9,.86,.9,.55][j]; _put(o,s.half(sd,ang,PW,.024,.049,.054,belly=.035*op,y0=.22-j*.088,x0=.12,x1=ln,nv=2)+sh,M)
        t=np.linspace(-1,1,9)*(.05*(1-op)+.03); q=[]
        for z in(-.004,-.03): q.append(np.stack([np.repeat(t,NV),np.tile(np.linspace(-(PH+.05)/2,(PH+.05)/2,NV),9),np.full(9*NV,z)],1))
        _put(s.spine,np.concatenate(q),M)
        fl=b.get('leaves',[])
        for i,o in enumerate(s.leaf):
            k=fl[i] if i<len(fl) else 0; o.hide_render=not(0<k<1) or op<.5
            if o.hide_render: continue
            a=14+(180-28)*k; c=-70*math.sin(math.pi*min(1,k*1.15))*(1 if k<.87 else 0) # the free edge trails behind
            _put(o,s.half(1,a,PW*.98,PH*.98,.05*0,.004,curl=c)+np.array([0,0,.05]),M)
class Specs:
    def __init__(s):
        s.o=[]; R=.118
        for sd in(-1,1):
            c=np.array([sd*.152,0]); y=-.445; a=np.linspace(0,2*math.pi,33); yy=lambda x:y+.10*max(0,abs(x)-.1)
            pts=[hp(c[0]+R*math.sin(q),yy(c[0]+R*math.sin(q)),.0+R*.98*math.cos(q)) for q in a]; s.o+=s.solid(tube('rim',pts,[.0165]*33,GOLD,res=4)); s.o+=s.solid(tube('temple',[hp(sd*.268,yy(.268),.03),hp(sd*.40,-.30,.045),hp(sd*.50,-.08,.05)],[.013]*3,GOLD,res=6))
        s.o+=s.solid(tube('bridge',[hp(-.045,-.455,.03),hp(0,-.47,.055),hp(.045,-.455,.03)],[.0145]*3,GOLD,res=6)); s.c=np.array(hp(0,-.445,0))
    def solid(s,o):
        out=[]; bpy.context.view_layer.update()
        for q in [o]+list(o.children):
            n=len(q.data.vertices); v=np.empty(n*3,'f'); q.data.vertices.foreach_get('co',v); M=np.array(q.matrix_world); v=v.reshape(-1,3)@M[:3,:3].T+M[:3,3]; q.parent=None; q.matrix_world=Matrix.Identity(4); out.append((q,v.astype(float)))
        return out
    def pose(s,k,D):
        """k: None put away, 0 in his left hand, 1 on his nose"""
        for o,v in s.o:
            o.hide_render=k is None
            if k is None: continue
            M=D['head']; w=v@M[:3,:3].T+M[:3,3]; c=M[:3,:3]@s.c+M[:3,3]; h=(D['handL']@np.r_[.74,-.5,1.32,1])[:3]; o.data.vertices.foreach_set('co',(w+(h-c)*(1-k)).astype('f').ravel()); o.data.update()
# ------------------------------------------------------------------ the story
def story(C,track,mix,REST,SHRUG,rot,tr,blinkat,hopf,sinp):
    T3=lambda keys:(lambda fs:lambda t:np.array([f(t) for f in fs]))([track([(k[0],k[1][i]) for k in keys]) for i in range(3)])
    HOLD=(0,-1.0,1.0); TILT=(28,0,0)   # leaning towards us, so the pages can be seen
    M=lambda at,r:tr(at)@rot(*r)
    HR,HL=(-62,0,-38),(8,-14,18)          # how the hands are turned while holding
    gR,gL=(-.60,-.02,-.10),(.60,-.10,-.16) # wrists, in the book's space
    def held(m,g): return (m@np.r_[g,1])[:3]
    def reading(m,op=1,leaves=(),lift=0.,**k):
        l=held(m,gL)+np.array([-.42*lift,-.04,.10*math.sin(math.pi*min(1,lift))]); return dict(book=dict(m=m,open=op,leaves=list(leaves)),grab=dict(R=(held(m,gR),1,HR),L=(l,1,HL)),arms=REST,specs=1,**k)
    # book: the finger scrubs through this, and it plays on when it lets go. Ends where read begins.
    n=40; at=T3([(0,(-.35,.75,.95)),(8,(-.35,.75,.95)),(13,(-.95,.30,1.02)),(18,(-.72,-.75,1.12)),(23,(-.18,-1.0,1.06)),(31,(-.10,-1.0,1.04)),(36,(0,-1.0,1.03)),(40,HOLD)]); rt=T3([(0,(-80,0,-150)),(9,(-80,0,-150)),(14,(-85,10,-90)),(19,(-75,0,-25)),(24,(-50,0,-8)),(30,(-30,0,-4)),(36,TILT),(40,TILT)])
    op=track([(0,0),(29,0),(36,1.06),(40,1)]); wR=track([(0,0),(2,-.0),(9,1),(40,1)]); wL=track([(0,0),(11,0),(16,1),(40,1)])
    lt=T3([(0,(.75,.30,.85)),(16,(.80,.34,.86)),(20,(.98,-.25,1.12)),(25,(.62,-.74,1.42)),(28,(.60,-.70,1.45)),(31,(.62,-.80,1.25)),(36,tuple(held(M(HOLD,TILT),gL))),(40,tuple(held(M(HOLD,TILT),gL)))])
    on_=track([(0,0),(21,0),(27,1),(40,1)]); lk=track([(0,0),(3,-1),(12,-1),(17,.2),(21,.9),(26,0),(40,0)]); hd=T3([(0,(0,0,0)),(4,(2,-5,-16)),(12,(2,-5,-14)),(17,(4,2,4)),(21,(2,5,12)),(27,(-4,0,0)),(30,(3,0,0)),(37,(16,0,0)),(40,(14,0,0))]); sq=track([(0,1),(4,.97),(9,.96),(17,1.03),(22,.99),(27,1.02),(31,.985),(36,1.01),(40,1)]); ln=track([(0,0),(8,3.2),(17,-1.6),(22,-2.4),(28,.6),(40,0)])
    hl=T3([(0,(60,0,-10)),(16,(40,0,-30)),(20,(20,0,10)),(26,(0,-40,20)),(36,HL),(40,HL)]); hr_=T3([(0,(0,0,0)),(9,(30,0,30)),(15,(-30,0,-10)),(24,HR),(40,HR)])
    def book(t):
        m=M(at(t),rt(t)); o=max(0.,op(t)); r=held(m,gR)*0+(m@np.r_[(gR[0]*o+(-.12)*(1-o)),gR[1]-.22*(1-o),gR[2]*o+.10*(1-o),1])[:3]
        return dict(squash=sq(t),lean=ln(t),head=tuple(hd(t-.5)),look=lk(t),lid=max(blinkat(15,28)(t),.12*track([(31,0),(38,1)])(t)),arms=REST,specs=on_(t) if t>=16 else None,book=dict(m=m,open=min(1.06,o)) if t>=8 else None,grab=dict(R=(r,wR(t),tuple(hr_(t))),L=(lt(t),wL(t),tuple(hl(t)))))
    C['book']=(n,False,book)
    # read: two pages a loop, eyes along the lines
    n=44; fl=lambda t,a:float(np.clip(track([(a,0),(a+3,.10),(a+10,.93),(a+13,1)])(t),0,1)); hand=lambda t,a:track([(a-3,0),(a+1,.12),(a+9,1),(a+11,.7),(a+16,0)])(t) if a-3<t<a+16 else 0.
    scan=track([(0,0),(3,.5),(9,.2),(14,-.9),(24,.7),(27,.5),(32,.2),(37,-.9),(44,0)])
    def read(t):
        b=sinp(t,44); h=hand(t,4)+hand(t,26); m=M(np.array(HOLD)+[0,0,.012*b],TILT)
        return reading(m,1,(fl(t,4),fl(t,26)),h,squash=1+.010*b,head=(14+1.4*sinp(t,22,1,.1),2*scan(t-1),5*scan(t-1)),look=.8*scan(t),lid=max(.12,blinkat(21)(t)))
    C['read']=(n,True,read)
    # found: stops, eyes go wide, then he shakes the news out of the book
    n=42; za=T3([(0,HOLD),(4,(0,-.98,1.05)),(8,(0,-.98,1.08)),(12,(0,-.96,.88)),(16,(0,-1.02,1.20)),(19,(.05,-1.0,1.08)),(22,(-.04,-1.02,1.18)),(25,(.04,-1.0,1.08)),(28,(0,-1.0,1.14)),(33,(0,-1.0,1.05)),(42,(0,-1.0,1.06))]); zr=T3([(0,TILT),(8,(24,0,0)),(12,(12,0,0)),(16,(66,0,0)),(19,(46,5,0)),(22,(62,-5,0)),(25,(46,4,0)),(28,(58,-3,0)),(34,(34,0,0)),(42,(32,0,0))])
    sf=track([(0,1),(4,1.01),(8,1.05),(12,.88),(16,1.10),(19,.97),(22,1.04),(25,.98),(28,1.02),(34,1),(42,1)]); hf=track([(0,14),(4,20),(8,2),(12,9),(16,-10),(22,-5),(30,-3),(42,0)]); wd=track([(0,0),(4,0),(7,1),(13,1),(17,0),(42,0)]); zf,_=hopf(13.5,.055)
    C['found']=(n,False,lambda t:reading(M(za(t)+[0,0,zf(t)],zr(t)),1,(),0,z=zf(t),squash=sf(t),head=(hf(t-.5),0,2.5*math.sin(t*1.05)*track([(15,0),(18,1),(28,1),(33,0)])(t)),wide=wd(t),puff=.35*track([(4,0),(8,1),(16,.3),(24,0)])(t),lid=.9*track([(16,0),(18,1),(30,1),(34,0)])(t),mouth='o' if 5<t<13 else 'open' if 13<=t<34 else 'smile'))
    # toss: shuts it, over the shoulder it goes, and a shrug
    n=48; RL=17; ta=T3([(0,HOLD),(4,(0,-1.0,1.03)),(8,(-.12,-.98,1.02)),(12,(-.52,-.95,.82)),(15,(-.92,-.42,1.25)),(RL,(-.82,.12,1.78))]); trt=T3([(0,TILT),(4,(18,0,0)),(8,(-25,0,-10)),(12,(-50,0,-30)),(15,(-20,0,-40)),(RL,(50,0,-40))]); cl=track([(0,1),(3,1),(8,0),(RL,0)])
    v0=np.array([1.1,1.25,3.4]); p0=np.array([-.82,.12,1.78]); kR=track([(0,1),(RL,1),(23,0),(48,0)]); kL=track([(0,1),(8,1),(14,0),(48,0)]); sh=track([(0,0),(18,0),(21,-.12),(27,1.1),(30,.97),(34,1),(48,1)])
    hR=T3([(0,HR),(12,HR),(RL,(120,0,-20)),(48,(120,0,-20))]); th=T3([(0,(14,0,0)),(4,(3,0,0)),(8,(6,0,0)),(12,(8,-4,-8)),(16,(-4,-5,-12)),(21,(0,0,0)),(28,(3,11,5)),(48,(3,11,5))])
    def toss(t):
        o=cl(t)
        if t<=RL: m=M(ta(t),trt(t)); bk=dict(m=m,open=o)
        else:
            s=(t-RL)/24; q=p0+v0*s+np.array([0,0,-4.9*s*s]); m=M(q,(50+520*s,0,-40)); bk=dict(m=m,open=0) if q[2]>.75 else None
        mm=M(ta(min(t,RL)),trt(min(t,RL))); r=(mm@np.r_[(gR[0]*o+(-.12)*(1-o)),gR[1]-.22*(1-o),gR[2]*o+.10*(1-o),1])[:3]
        return dict(squash=track([(0,1),(8,.985),(12,.93),(16,1.06),(21,.97),(28,1.03),(33,1.01),(48,1.01)])(t),lean=track([(0,0),(12,2.5),(17,-2.5),(23,0),(48,0)])(t),head=tuple(th(t-.5)),look=track([(0,0),(9,-.2),(16,-.9),(21,0),(48,0)])(t),lid=max(blinkat(20)(t),track([(0,.12),(4,0),(8,.3),(14,.2),(24,.42),(48,.42)])(t)),mouth='flat',arms=mix(REST,SHRUG,sh(t)),specs=1,book=bk,grab=dict(R=(r,kR(t),tuple(hR(t))),L=(held(M(HOLD,TILT),gL),kL(t),HL)))
    C['toss']=(n,False,toss)
