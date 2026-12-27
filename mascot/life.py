"""Small moments: plane and crash (a note is posted, or comes back), cable (loop) and power (offline and back), paint (loop, a picture goes up),
night (loop, very late), carpet (a first follower), eat (a deleted note), push (someone is muted) and the baby's first steps."""
from treasure import *
RED=mat('carpet','#B5201C',rough=.95,sss=0,sheen=.6); GILT=mat('gilt','#E5A62B',rough=.4,sss=0,coat=.3); CORD=mat('cord2','#23262F',rough=.5,sss=0,coat=.2); PLUG=mat('plug','#F4F1EA',rough=.35,sss=0,coat=.4); STEEL=mat('steel','#B9C0CC',rough=.25,sss=0,coat=.4); COPPER=mat('copper','#D9773A',rough=.35,sss=0); SPARK=glowing('spark','#FFE27A',5.); ICE=glowing('flake','#6DBBFA',.35); WHITE=mat('canvas','#FFFFFF',rough=.95,sss=0); WAX=mat('wax','#F7EBD0',rough=.6,sss=.4); FLAME=glowing('flame','#FFB13B',7.)
def norm(v): v=np.asarray(v,float); return v/np.linalg.norm(v)
def frame(p,d,up=(0,0,1)):
    """y along d, z as much up as it can"""
    y=norm(d); x=norm(np.cross(y,up)); m=np.eye(4); m[:3,0],m[:3,1],m[:3,2],m[:3,3]=x,y,np.cross(x,y),p; return m
class Sheet:
    """a note. k 0: flat, 1: a paper plane with its nose towards y. crumple: a ball"""
    def __init__(s): s.h=[_grid('note%d'%i,9,15,PAPER) for i in(0,1)]; s.l=[Part([box('n_ink',(w,.020,.004),(x,y,.008),INK,.001)]) for x,y,w in((-.01,.17,.30),(-.04,.09,.24),(0,.01,.32),(-.06,-.07,.20))]
    def pose(s,q):
        for o in s.h: o.hide_render=q is None
        for l in s.l: l.pose(q['m'] if q and q.get('k',0)<.04 and not q.get('ball') else None)
        if q is None: return
        k,b=q.get('k',0.),q.get('ball',0.); u,v=np.meshgrid(np.linspace(0,1,9),np.linspace(-1,1,15),indexing='ij')
        for sd,o in zip((-1,1),s.h):
            A=np.stack([sd*u*.24,v*.31,.012*np.sin(v*2)*u],-1); tp=np.clip((1-v)/2,.02,1); body=u<.25; e=np.clip((u-.25)/.75,0,1); D_=np.stack([sd*(.004+e*.25*tp),v*.36,np.where(body,-.085*(1-u/.25)*np.minimum(1,tp*2.6),.025*e*tp)],-1); P=A*(1-k)+D_*k+np.stack([0*u,0*u,.16*math.sin(math.pi*k)*u],-1)
            if b: r=norm3(P+np.array([sd*.02,0,.02])); w=.095*(1+.22*np.sin(9*u+7*v+sd)*np.cos(11*v)); P=P*(1-b)+r*w[...,None]*b
            n=np.gradient(P,axis=0); m_=np.gradient(P,axis=1); N=norm3(np.cross(n,m_))*sd; Q=np.stack([P+N*.003,P-N*.003]); put_(o,Q,q['m'])
def norm3(v): return v/np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1e-9)
from props import _mesh as _grid,_put as put_
class Cord:
    def __init__(s,m,n=30,c=12,r=.024): s.n,s.c,s.r=n,c,r; f=[(i*c+j,i*c+(j+1)%c,(i+1)*c+(j+1)%c,(i+1)*c+j) for i in range(n-1) for j in range(c)]; me=bpy.data.meshes.new('cable'); me.from_pydata([(0,0,0)]*(n*c),[],f); me.update(); me.materials.append(m); s.o=link(bpy.data.objects.new('cable',me)); [setattr(p,'use_smooth',True) for p in me.polygons]
    def pose(s,pts):
        s.o.hide_render=pts is None
        if pts is None: return
        from scipy.interpolate import CubicSpline
        P=np.array(pts,float); d=np.r_[0,np.cumsum(np.linalg.norm(np.diff(P,axis=0),axis=1))]; x=CubicSpline(d,P)(np.linspace(0,d[-1],s.n)); x[:,2]=np.maximum(x[:,2],s.r); t=norm3(np.gradient(x,axis=0)); a=norm3(np.cross(t,[.13,.9,.3])); b=np.cross(t,a); q=np.linspace(0,2*math.pi,s.c+1)[:-1]; V=x[:,None]+s.r*(np.cos(q)[None,:,None]*a[:,None]+np.sin(q)[None,:,None]*b[:,None]); s.o.data.vertices.foreach_set('co',V.astype('f').ravel()); s.o.data.update()
class Bits:
    def __init__(s,n,m,r=(.012,.028)): s.p=[Part([ball('spk',(0,0,0),(q,)*3,m,seg=10)]) for q in np.random.default_rng(2).uniform(*r,n)]
    def pose(s,at): [p.pose(tr(at[i]) if i<len(at) and at[i] is not None and at[i][2]>.01 else None,.004) for i,p in enumerate(s.p)]
class Life:
    def __init__(s):
        s.sheet=Sheet(); s.sparks=Bits(16,SPARK); s.cord=[Cord(CORD),Cord(CORD)]
        s.plug=Part([box('pl',(.17,.24,.15),(0,0,0),PLUG,.035),box('pl2',(.11,.10,.10),(0,-.15,0),PLUG,.03),box('pr',(.024,.13,.036),(-.045,.17,0),STEEL,.006),box('pr',(.024,.13,.036),(.045,.17,0),STEEL,.006)]); s.sock=Part([box('so',(.24,.22,.21),(0,0,0),PLUG,.04),box('sh',(.034,.02,.05),(-.045,-.108,0),HOLE,.004),box('sh',(.034,.02,.05),(.045,-.108,0),HOLE,.004)])
        r=np.random.default_rng(6); s.fray=Part([tube('fr_',[(0,0,0),tuple(q*.05),tuple(q*.09+[0,0,.02])],[.005,.004,.002],COPPER,res=5) for q in (norm3(r.normal(size=(12,3))))])
        PI=mat('easel','#B9783F',rough=.6,sss=0); s.easel=Part([box('ea',(EW+.10,.04,EH+.10),(0,.03,0),PI,.015),box('ec',(EW,.05,EH),(0,-.004,0),WHITE,.008),box('el',(EW+.24,.12,.05),(0,-.02,-EH/2-.07),PI,.012)]+[tube('eg',[(x0,.06,EH/2+.16),(x1,.10,-EZ+.02)],[.03,.03],PI,res=4) for x0,x1 in((-.12,-EW/2-.02),(.12,EW/2+.02))])
        s.brush=Part([tube('br',[(0,0,-.30),(0,0,0),(0,0,.16)],[.014,.022,.018],PI,res=6),tube('bf',[(0,0,.15),(0,0,.20)],[.026,.026],STEEL,res=4),ball('bt',(0,0,.25),(.030,.030,.070),mat('paint','#2F8FE0',rough=.35,sss=0,coat=.5),seg=20)])
        s.pal=Part([ball('pa',(0,0,0),(.25,.19,.016),PI)]+[ball('pd',(.15*math.cos(a),.11*math.sin(a),.018),(.040,.034,.016),mat('pd%d'%i,c,rough=.3,sss=0,coat=.6),seg=16) for i,(a,c) in enumerate(((.2,'#E8453C'),(1.2,'#F7B52C'),(2.2,'#3FA85B'),(3.2,'#2F8FE0'),(4.2,'#8A5CD6')))])
        s.candle=Part([ball('cd',(0,0,0),(.17,.17,.030),BRASS),tube('cw',[(0,0,.02),(0,0,.12),(0,0,.25)],[.052,.050,.047],WAX,res=5),tube('ck',[(0,0,.25),(.004,0,.29)],[.006,.005],HOLE,res=4),tube('ch',[(.15,0,.0),(.235,0,.02),(.225,0,.09),(.15,0,.06)],[.018]*4,BRASS,res=6)]); s.flame=Part([ball('fl',(0,0,.065),(.030,.030,.068),FLAME,seg=24)]); d=bpy.data.lights.new('candle','POINT'); d.color=(1,.62,.25); d.shadow_soft_size=.08; s.lamp=link(bpy.data.objects.new('candle',d))
        bpy.ops.mesh.primitive_cylinder_add(vertices=48,radius=1,depth=CWD,rotation=(0,math.pi/2,0)); ro=bpy.context.object; bpy.ops.object.transform_apply(rotation=True); ro.data.materials.append(RED); [setattr(q,'use_smooth',abs(q.normal.x)<.5) for q in ro.data.polygons]; sp=[tube('rs',[(x,.12*a*math.cos(a)*.42,.12*a*math.sin(a)*.42) for a in np.linspace(1,19,60)],[.035]*60,GILT,res=2) for x in(-CWD/2,CWD/2)]; s.roll=Part([ro]+sp); s.strip=_grid('strip',30,5,RED); s.hem=[_grid('hem%d'%i,30,3,GILT) for i in(0,1)]
        f=[]
        for i in range(6): a=i*math.pi/3; c,q=math.cos(a),math.sin(a); f.append(tube('sf',[(0,0,0),(c*.10,0,q*.10),(c*.20,0,q*.20)],[.012,.010,.007],ICE,res=4)); f+=[tube('sf',[(c*h,0,q*h),(c*h+math.cos(a+g)*.055,0,q*h+math.sin(a+g)*.055)],[.008,.005],ICE,res=3) for h in(.09,.14) for g in(-.9,.9)]
        s.flake=Part(f)
    def pose(s,p,D):
        s.sheet.pose(p.get('note')); s.sparks.pose(p.get('sparks',())); c=p.get('cable')
        for q in(s.plug,s.sock): q.pose(None)
        s.fray.pose(None); s.cord[0].pose(None); s.cord[1].pose(None)
        if c:
            a,b=c['plug'],c['sock']; s.plug.pose(a); s.sock.pose(b); g=lambda M,v:(M@np.r_[v,1])[:3]; fr=np.array([-.86,-.95,.30]) if c.get('frayed',1) else None
            w=g(a,(0,-.20,0)); w1=g(a,(0,-.36,-.02)); s.cord[0].pose([w,w1,(w1+[-.42,.10,-.42]),(-1.02,-.62,.10),(-1.5,-.45,.03),(-1.95,-.2,.03)]); s.fray.pose(tr(w1+[-.20,.05,-.17])@scl(1.1,1.1,1.1) if c.get('frayed',1) else None)
            w=g(b,(0,.11,0)); w1=g(b,(0,.27,-.02)); s.cord[1].pose([w,w1,(w1+[.32,.10,-.45]),(1.02,-.62,.08),(1.5,-.45,.03),(1.95,-.2,.03)])
        s.easel.pose(EASEL if p.get('easel') else None); q=p.get('brush'); s.brush.pose(q)
        wl=(D['handL']@np.r_[H_L,1])[:3]; s.pal.pose(tr(wl+[-.02,-.30,.13])@rot(38,-6,0) if p.get('pal') else None)
        q=p.get('candle'); s.lamp.data.energy=0
        if q is None: s.candle.pose(None); s.flame.pose(None)
        else: M=tr(wl+[-.02,-.27,.15]); s.candle.pose(M); f=q['f']; s.flame.pose(M@tr((.004,0,.27))@rot(0,6*math.sin(f*1.9),0)@scl(1,1,1+.12*math.sin(f*2.7))); s.lamp.location=(M@np.r_[0,-.06,.40,1])[:3]; s.lamp.data.energy=9*(1+.10*math.sin(f*2.3)+.06*math.sin(f*5.1))
        k=p.get('carpet'); [setattr(o,'hide_render',k is None or k<=.03) for o in[s.strip,*s.hem]]
        if k is None: s.roll.pose(None)
        else:
            a=np.array(CA); d=np.array(CB)-a; L=np.linalg.norm(d); d=d/L; e=np.array([-d[1],d[0],0]); r=.155*math.sqrt(max(0,1-k))+.02; c_=a+d*L*k; M=np.eye(4); M[:3,0]=e; M[:3,1]=np.cross([0,0,1],e); M[:3,2]=[0,0,1]; M[:3,3]=c_+[0,0,r]; s.roll.pose(M@rot(-math.degrees(L*k/.12),0,0)@scl(1,r,r) if k<.985 else None)
            t=np.linspace(0,k,30); lay=lambda w0,w1,n,z:np.stack([(a+d*L*t[:,None])[:,None]+e*np.linspace(w0,w1,n)[None,:,None]+np.array([0,0,z+h])+np.array([0,0,1])*(.006*np.sin(t*14))[:,None,None] for h in(.012,.0)]); put_(s.strip,lay(-CWD/2,CWD/2,5,.008),np.eye(4)); [put_(o,lay(w,w+.05,3,.012),np.eye(4)) for o,w in zip(s.hem,(-CWD/2+.04,CWD/2-.09))]
        q=p.get('flake'); s.flake.pose(q)
H_L=np.array([.90,-.38,1.08])   # his left wrist, at rest
EW,EH,EZ=1.16,1.16,1.24; EASEL=tr((-.93,-1.10,EZ))@rot(-3,0,-9)   # the canvas: its size, how high it stands, and square to the camera
CA,CB,CWD=(.02,-.70,0),(-1.20,-1.02,0),.56                       # the carpet: from, to, and how wide
def spray(t,t0,at,n=16,seed=0,v=2.6,life=9):
    r=np.random.default_rng(seed); s=(t-t0)/24
    if s<=0 or t-t0>life: return []
    d=norm3(r.normal(size=(n,3)))*r.uniform(.4,1,(n,1))*v; return [np.array(at)+q*s+[0,0,-4.9*s*s] if t-t0<life*w else None for q,w in zip(d,r.uniform(.4,1,n))]
def story(C,track,mix,REST,SHRUG,UP,CHEER,JOLT,blinkat,hopf,sinp,arm):
    T3=lambda keys:(lambda fs:lambda t:np.array([f(t) for f in fs]))([track([(k[0],k[1][i]) for k in keys]) for i in range(3)])
    wr,wl=np.array([-.90,-.15,.56]),np.array([.98,-.26,.58]); HR0,HL0=(-50,0,-22),(50,0,22)
    # plane: takes the note from behind him, folds it, throws it, and looks after it
    n=62; at=T3([(0,(-.70,.30,.72)),(3,(-.78,.18,.74)),(8,(-.42,-.94,.98)),(11,(0,-1.02,1.10)),(20,(0,-1.02,1.08)),(24,(-.20,-1.0,1.10)),(30,(-.82,-.28,1.80)),(32,(-.86,-.18,1.84)),(36,(-.50,-1.15,1.95))]); fk=track([(0,0),(11,0),(14,.55),(16,.55),(20,1),(62,1)]); pr=track([(0,0),(7,1),(36,1),(45,0),(62,0)]); pl=track([(0,0),(5,0),(11,1),(21,1),(27,0),(62,0)]); near=track([(0,.40),(11,.40),(14,.24),(16,.32),(20,.13),(24,.13),(62,.13)])
    def note(t):
        p=at(min(t,36)); k=fk(t)
        if t<=36:
            fly=track([(0,0),(20,0),(28,1),(36,1)])(t); A_=tr(p)@rot(34-24*(t<8)*(1-t/8),0,-25*(1-min(1,t/9))); d=norm(np.array([.42,-.55,.50-.95*track([(28,0),(32,.0),(36,.25)])(t)])*fly+np.array([0,.45,.9])*(1-fly)); return dict(m=frame(p,d,(0,-.6,1)) if fly>.02 else A_,k=k)
        s=(t-36)/24; q=at(36)+np.array([1.9*s+.5*s*s,-.9*s,1.75*s+.9*math.sin(s*3.4)*s]); d=norm([1.9+s,-.9,1.75+.9*math.sin(s*3.4)+3*s*math.cos(s*3.4)]); return dict(m=frame(q,d,(-.25*math.sin(s*5),0,1)),k=1) if s<1. else None
    fist=track([(0,0),(44,0),(48,1),(56,1),(62,0)]); hd=T3([(0,(0,0,0)),(9,(15,0,0)),(20,(16,0,0)),(28,(-2,-4,-10)),(32,(-4,-5,-14)),(37,(4,3,6)),(42,(-12,6,14)),(52,(-13,7,16)),(62,(0,0,0))]); sqz=track([(0,1),(10,.99),(13,.965),(15,1.005),(19,.955),(22,1.01),(31,.93),(35,1.08),(39,.97),(43,1.02),(48,1),(62,1)])
    def plane(t):
        p=at(min(t,36)); v=near(t); r=p+[-v,.10,-.12] if t<24 else p+np.array([-v,.10,-.12])*(1-min(1,(t-24)/5))+np.array([-.02,.20,-.16])*min(1,(t-24)/5)
        if t>36: r=T3([(36,r),(40,(-.12,-1.02,1.02)),(48,(-.70,-.45,.70)),(62,wr)])(t)
        hh=T3([(0,(-40,0,-30)),(11,(-60,0,-40)),(22,(-60,0,-30)),(29,(-10,150,-20)),(34,(-10,170,-10)),(38,(-60,0,-30)),(62,(-50,0,-22))])(t); l=p+[v,.10,-.12] if t<24 else np.array([.55,-.80,1.0]); f=fist(t)
        return dict(squash=sqz(t),lean=track([(0,0),(24,0),(31,-4),(36,4.5),(42,1),(62,0)])(t),bend=track([(0,0),(12,4),(24,2),(31,-5),(36,12),(42,0),(62,0)])(t),head=tuple(hd(t-.5)),look=track([(0,0),(30,-.4),(36,.3),(41,1),(52,1),(58,0),(62,0)])(t),lid=max(blinkat(5,23,57)(t),.18*track([(8,0),(11,1),(21,1),(25,0),(62,0)])(t)),mouth='flat' if 9<t<24 else 'open' if 38<t<54 else 'smile',arms=mix(REST,UP,f),note=note(t) if t>=2 else None,grab=dict(R=(r,pr(t),tuple(hh)),L=(l,pl(t),(60,0,40))))
    C['plane']=(n,False,plane)
    # crash: there it comes again
    n=48; HIT=13; aim=np.array([-.02,-.60,2.12])
    def crash(t):
        if t<=HIT: s=t/HIT; p=np.array([1.75,-1.5,2.75])*(1-s)+aim*s+np.array([0,0,.28])*math.sin(math.pi*s); d=aim-np.array([1.75,-1.5,2.75])+np.array([0,0,.28*math.pi*math.cos(math.pi*s)]); nt=dict(m=frame(p-norm(d)*.36,d),k=1)
        else:
            s=(t-HIT)/24; q=aim+np.array([.55*s,-1.0*s-.36,-.10+.9*s-4.9*s*s]); nt=dict(m=tr(np.maximum(q,[-9,-9,.10]))@rot(-120-260*min(s,.62),20+90*min(s,.62),35),k=1-.12*min(1,s*4))
        o=track([(0,0),(HIT,0),(HIT+2,1),(20,.55),(26,0),(48,0)])(t); rub=track([(0,0),(17,0),(23,1),(38,1),(45,0),(48,0)])(t); l=np.array([.52+.07*math.sin(t*1.5),-.30,2.18+.05*math.cos(t*1.5)])
        return dict(squash=1-.09*track([(HIT,0),(HIT+2,1),(19,-.4),(24,0)])(t),head=(track([(0,0),(7,-6),(HIT,-8),(HIT+2,20),(18,-7),(23,8),(38,8),(48,0)])(t),4*rub,track([(0,0),(7,12),(HIT,6),(18,0),(48,0)])(t)),look=track([(0,0),(5,1),(11,.5),(16,0),(48,0)])(t),wide=track([(0,0),(8,.3),(HIT-1,1),(HIT,0),(48,0)])(t),lid=max(track([(0,0),(HIT-1,0),(HIT+1,1),(20,1),(24,.4),(38,.4),(44,0),(48,0)])(t),blinkat(30)(t)),puff=.5*o,mouth='smile' if t<5 or t>43 else 'o' if t<20 else 'flat',arms=mix(REST,JOLT,.55*o),note=nt,grab=dict(L=(l,rub,(10,-60,10))))
    C['crash']=(n,False,crash)
    # cable: two ends that will not meet
    n=48; CM=np.array([0,-1.02,1.10]); miss=track([(0,.30),(6,.36),(10,.16),(12,.24),(16,.155),(18,.25),(24,.34),(48,.30)]); off=track([(0,0),(6,.02),(10,.075),(14,.02),(16,-.07),(20,0),(48,0)])
    def ends(g,o,r=0.): a=CM+[-g,0,o]; b=CM+[g,0,-o*.3]; X=np.array([1,0,0]); return dict(plug=frame(a,(1,0,.0))@rot(0,r,0),sock=frame(b,(1,0,0)))
    def hold(c): return dict(R=((c['plug']@np.r_[0,-.34,-.10,1])[:3]+[0,.06,0],1,(-62,0,-60)),L=((c['sock']@np.r_[0,.32,-.10,1])[:3]+[0,.06,0],1,(62,0,60)))
    def cable(t): g=miss(t); c=ends(g+.06,off(t),6*sinp(t,48)); q=track([(0,0),(22,0),(27,1),(40,1),(46,0),(48,0)])(t); return dict(squash=1+.012*sinp(t,24)-.02*track([(8,0),(10,1),(13,0),(16,1),(19,0)])(t),head=(15-3*q,9*q,-9*q),look=track([(0,0),(24,0),(28,-.7),(34,.7),(40,.5),(46,0),(48,0)])(t),lid=max(.22*(1-q),blinkat(23,43)(t)),mouth='flat',arms=REST,cable=c,grab=hold(c),sparks=spray(t,10,CM,5,3,1.2,5)+spray(t,16,CM,6,4,1.4,5))
    C['cable']=(n,True,cable)
    # power: it clicks, and every hair stands up
    n=48; IN=7; g2=track([(0,.36),(3,.42),(IN,.115),(48,.115)])
    def power(t):
        z=track([(0,0),(IN,0),(IN+1.5,1),(20,.9),(27,0),(48,0)])(t); j=.018*z*math.sin(t*5.3); c=ends(g2(t),0); h=track([(0,1),(23,1),(33,0),(48,0)])(t); dn=track([(0,0),(23,0),(32,1),(48,1)])(t)
        for q in('plug','sock'): c[q]=c[q].copy(); c[q][:3,3]+=np.array([j,.75*dn,-.55*dn])
        gr=hold(c); gr={s:(v[0]*(1-dn)+(wr if s=='R' else wl)*dn,h,v[2]) for s,v in gr.items()}
        return dict(dx=j,squash=track([(0,1),(4,.96),(IN+2,1.09),(14,1.05),(21,1.05),(27,.94),(31,1.03),(36,1),(48,1)])(t),head=(track([(0,15),(IN,16),(IN+2,-9),(20,-6),(27,6),(32,0),(48,0)])(t),0,3*z*math.sin(t*4.1)+9*math.sin((t-24)*1.15)*track([(23,0),(26,1),(31,.7),(35,0)])(t)),wide=z,puff=1.15*z,lid=max(.9*track([(24,0),(27,1),(38,1),(43,0),(48,0)])(t),blinkat(45)(t)),mouth='flat' if t<IN else 'o' if t<23 else 'open' if t<42 else 'smile',arms=REST,cable=c if dn<.72 else None,grab=gr,sparks=spray(t,IN,CM,16,5,3.2,9)+spray(t,IN+5,CM+[0,0,.05],10,6,2.4,7) if t<IN+5 else spray(t,IN+5,CM,16,6,2.4,8))
    C['power']=(n,False,power)
    # paint: at the easel. The picture on it is put there by the app
    n=48; T0=T3([(0,(.44,-.05,.20)),(6,(.30,-.05,.34)),(12,(.46,-.05,.08)),(18,(.27,-.05,.14)),(24,(.47,-.05,-.10)),(30,(.60,-.16,-.22)),(36,(.62,-.18,-.24)),(42,(.50,-.10,.05)),(48,(.44,-.05,.20))])
    def paint(t): tip=(EASEL@np.r_[T0(t),1])[:3]; w=tip+np.array([.36,.24,-.20]); d=norm(tip-w-np.array([0,0,.02])); m=frame(tip-d*.28,d)@rot(-90,0,0); q=track([(0,0),(26,0),(31,1),(37,1),(42,0),(48,0)])(t); return dict(dx=.50+.02*sinp(t,48),lean=2.2*sinp(t,24,1,.1)*(1-q)+2*q,squash=1+.012*sinp(t,24),head=(3-5*q,5*q-3,-16+8*q),look=-.9+.3*q,lid=max(.35*q,blinkat(28,45)(t)),mouth='smile' if q>.5 or t<4 or t>40 else 'flat',arms=mix(REST,UP,.62),easel=1,brush=m,pal=1,grab=dict(R=(w,1,(-62,0,-30)),L=(np.array([.98,-.62,1.00]),1,(60,0,20))))
    C['paint']=(n,True,paint)
    # night: up far too late. A yawn, and then his head sinks and catches itself
    n=96; yw=track([(0,0),(6,.0),(13,1),(24,1),(31,0),(96,0)]); dz=track([(0,.0),(34,0),(64,1),(74,1.12),(77,-.25),(82,.05),(86,0),(96,0)])
    def night(t): y,s=yw(t),dz(t); return dict(squash=1+.035*y-.03*s+.008*sinp(t,48),bend=3+2*s-4*y,lean=sinp(t,96,1.6),head=(4-13*y+10*s,5*s,-4*s),lid=max(.42,y,min(1,.42+.7*max(0,s)),0)-.42*track([(74,0),(77,1),(83,.3),(90,0)])(t),mouth='open' if 9<t<28 else 'o' if 6<t<31 else 'flat',arms=REST,candle=dict(f=t*2*math.pi/96*5,tip=0),grab=dict(L=(np.array([.62,-.80,1.02+.03*y-.05*max(0,s)]),1,(78,0,16)),R=(np.array([-.42,-.62,1.60]),.0 if y<.02 else y*.95,(-10,120,0))))
    C['night']=(n,True,night)
    # carpet: for the first who comes
    n=66; kc=track([(0,0),(12,0),(16,.10),(32,1),(66,1)]); bw=track([(0,0),(36,0),(39,-.12),(46,1),(56,1),(63,0),(66,0)]); hr=T3([(0,wr),(6,(-.52,-.62,.62)),(12,(-.38,-.86,.42)),(16,(-.55,-1.0,.50)),(24,(-.80,-.55,.75)),(36,(-.86,-.35,.80)),(46,(-.95,-.75,.95)),(56,(-.95,-.75,.95)),(66,wr)])
    def carpet(t): b=bw(t); sq=track([(0,1),(7,.92),(12,.84),(16,.90),(22,1.05),(27,.99),(32,1),(66,1)])(t); return dict(squash=sq,bend=track([(0,0),(8,20),(12,27),(16,24),(23,-2),(30,0),(66,0)])(t)+27*b,lean=-3*b,head=(track([(0,0),(8,10),(14,8),(22,-4),(32,2),(66,0)])(t)+16*b,-4*b,-8*track([(16,0),(24,1),(34,1),(40,0)])(t)),look=-.8*track([(12,0),(20,1),(34,1),(39,0)])(t),lid=max(blinkat(35)(t),.95*track([(40,0),(45,1),(56,1),(61,0)])(t)),mouth='flat' if 6<t<17 else 'smile',arms=REST,carpet=kc(t) if t>=4 else 0.,grab=dict(R=(hr(t),track([(0,0),(7,1),(58,1),(66,0)])(t),(-50,40*b,-30)),L=(T3([(0,wl),(7,(.40,-.80,.48)),(16,(.30,-.98,.48)),(24,(.85,-.40,.72)),(38,(.80,-.45,.75)),(46,(.10,-.78,1.02)),(56,(.10,-.78,1.02)),(66,wl)])(t),track([(0,0),(7,1),(58,1),(66,0)])(t),(50,0,30))))
    C['carpet']=(n,False,carpet)
    # eat: a note nobody needs any more
    n=70; MT=np.array([-.06,-.62,1.70]); p1=T3([(0,(-.72,.22,.74)),(8,(-.10,-1.02,1.18)),(13,(-.06,-1.0,1.24)),(17,(-.05,-.98,1.20)),(22,tuple(MT+[0,-.12,0])),(24,tuple(MT+[0,.12,0]))]); bl=track([(0,0),(12,0),(16,1),(70,1)]); chew=lambda t:track([(24,0),(26,1),(42,1),(45,0)])(t); bp=track([(0,0),(50,0),(54,1),(58,.8),(62,0),(70,0)])
    def eat(t):
        c=chew(t); s=math.sin((t-25)/3*math.pi); p=p1(min(t,24)); h=track([(0,0),(6,1),(23,1),(30,0),(50,0),(56,0),(70,0)])(t); m=tr(p)@rot(30,0,8*math.sin(t*.9)*(8<t<12)); f=None
        if t>=53: u=(t-53)/17; f=tr(MT+np.array([.10*math.sin(u*5),-.22-.35*u,.02+.62*u]))@rot(0,140*u,18)@scl(*(min(1,u*4)*(1-max(0,u-.8)*4.9),)*3)
        return dict(squash=1+.018*c*s+.05*track([(43,0),(45,-1),(48,.8),(51,0)])(t)+.06*track([(50,0),(52,-1),(54,1),(58,0)])(t),head=(track([(0,0),(8,14),(16,12),(21,-6),(24,-4),(28,4),(43,3),(46,-8),(50,7),(54,-9),(60,-3),(70,0)])(t)+2.6*c*s,2.4*c*math.sin((t-25)/6*math.pi),0),wide=.8*bp(t),puff=.12*c*max(0,s)+.25*bp(t),look=.6*track([(24,0),(28,1),(33,-1),(39,.6),(44,0)])(t),lid=max(blinkat(11,36,66)(t),.75*track([(42,0),(45,1),(48,.4),(51,0)])(t)),mouth='flat' if t<18 else 'open' if t<24 else ('flat' if s>0 else 'o') if t<43 else 'flat' if t<52 else 'o' if t<60 else 'smile',arms=REST,note=dict(m=m,k=0,ball=bl(t)) if 2<=t<24 else None,flake=f,grab=dict(R=(p+[-.30+.17*bl(t),.12,-.12],h,(-60,0,-45)),L=(p+[.30-.17*bl(t),.12,-.12],track([(0,0),(9,1),(23,1),(30,0),(70,0)])(t),(60,0,45))))
    C['eat']=(n,False,eat)
    # push: out, to his left
    n=52; r1=T3([(0,wr),(5,(-.55,-.60,.95)),(10,(-.20,-.80,1.12)),(15,(.92,-.66,1.22)),(26,(1.02,-.62,1.18)),(33,(.12,-.95,1.12)),(44,(.10,-.95,1.10)),(52,wr)]); l1=T3([(0,wl),(5,(.70,-.62,.95)),(10,(.45,-.62,1.15)),(15,(1.12,-.40,1.12)),(26,(1.18,-.38,1.08)),(33,(.32,-.92,1.02)),(44,(.32,-.92,1.02)),(52,wl)])
    def push(t): c=.10*math.sin((t-33)*1.35)*track([(32,0),(34,1),(42,1),(45,0)])(t); e=track([(13,0),(15,1),(25,1),(29,0)])(t); return dict(dx=track([(0,0),(10,-.12),(15,.10),(26,.15),(34,0),(52,0)])(t),lean=track([(0,0),(10,-8),(15,11),(26,13),(33,-1),(37,0),(52,0)])(t),squash=track([(0,1),(9,.92),(15,1.05),(20,.98),(26,1),(32,1.03),(36,1),(52,1)])(t)+.01*e*math.sin(t*2),head=(4*e,-6*e,track([(0,0),(8,14),(15,20),(27,18),(34,0),(52,0)])(t)),look=track([(0,0),(7,1),(28,1),(34,0),(52,0)])(t),lid=max(.65*e,blinkat(31,49)(t),.8*track([(35,0),(38,1),(43,1),(46,0)])(t)),mouth='flat' if 6<t<28 else 'smile',arms=REST,grab=dict(R=(r1(t)+[0,0,c],track([(0,0),(6,1),(44,1),(52,0)])(t),(-30,0,60) if 8<t<30 else (-70,0,-40)),L=(l1(t)-[0,0,c],track([(0,0),(6,1),(44,1),(52,0)])(t),(30,0,-60) if 8<t<30 else (70,0,40))))
    C['push']=(n,False,push)
    # baby: his clips are the grown-up's, on short legs; and his first steps
    C['babyidle']=C['idle']; C['babyup']=C['thumbsup']; n=60
    def steps(t):
        k=track([(0,0),(5,1),(40,1),(45,0),(60,0)])(t); a=(t-4)/9*math.pi; s=math.sin(a)*k; w=track([(24,0),(28,1),(33,-.7),(38,0)])(t); y=track([(40,0),(46,1),(56,1),(60,0)])(t); f=lambda q:dict(up=.13*max(0,q*s),x=.0,fw=-.10*q*math.cos(a)*k)
        return dict(dx=.09*s*1.0+.03*w,lean=-5*s+7*w,squash=1+.03*abs(s)-.02*k+.05*track([(40,0),(43,-1),(47,1),(52,0)])(t),bend=3*k-6*y,head=(-2*k-6*y,4*s-6*w,3*s),wide=.7*max(0,abs(w))+.2*k,arms=mix(REST,JOLT if y<.05 else CHEER,.75*k if y<.05 else y),step=dict(R=f(1),L=f(-1)),mouth='o' if abs(w)>.3 else 'open' if y>.3 else 'smile',lid=max(.85*y,blinkat(15)(t)))
    C['babysteps']=(n,False,steps)
