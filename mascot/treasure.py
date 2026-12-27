"""The yeti's treasure: a chest he hides under the snow, its key, and a notepad. Clips around the backup of an account:
chest (a held button scrubs it: out of the snow, and open), bury, quiz (loop), right, wrong, dig (loop) and treasure."""
from props import *
def tr(v): m=np.eye(4); m[:3,3]=v; return m
def scl(x,y,z): return np.diag([x,y,z,1.])
def rot(x=0,y=0,z=0): return np.array((Matrix.Rotation(math.radians(z),4,'Z')@Matrix.Rotation(math.radians(y),4,'Y')@Matrix.Rotation(math.radians(x),4,'X')))
WOOD=mat('wood','#8A4B24',rough=.6,sss=0); DARKWOOD=mat('darkwood','#5E2F14',rough=.7,sss=0); BRASS=mat('brass','#F0AE2C',rough=.3,sss=0,coat=.5); HOLE=mat('hole','#1B1420',rough=.8,sss=0); SNOW=mat('drift','#F4F6FC',rough=.75,sss=.25); BOARD=mat('board','#B9783F',rough=.6,sss=0); PINE=mat('tickgreen','#1E9E57',rough=.5,sss=0); LEAD=mat('pencil','#F2B233',rough=.4,sss=0,coat=.3)
def glowing(name,color,power):
    m=mat(name,color,rough=.4,sss=0); b=m.node_tree.nodes['Principled BSDF']; b.inputs['Emission Color'].default_value=lin(color); b.inputs['Emission Strength'].default_value=power; return m
GLOW=glowing('glow','#FFC94A',1.6); GOLDKEY=glowing('goldkey','#F0A21C',.28)
W,D,HB,HL_=1.04,.44,.46,.25   # the chest: width, depth, height of the box and of the lid
CY=-.91                       # how far in front of him it stands
def verts(o): n=len(o.data.vertices); v=np.empty(n*3,'f'); o.data.vertices.foreach_get('co',v); M=np.array(o.matrix_world); return v.reshape(-1,3).astype(float)@M[:3,:3].T+M[:3,3]
class Part:
    """meshes that move as one"""
    def __init__(s,objs):
        bpy.context.view_layer.update(); s.o=[]
        for o in objs:
            for q in [o]+list(o.children): v=verts(q); q.parent=None; q.matrix_world=Matrix.Identity(4); s.o.append((q,v))
    def pose(s,M,floor=None):
        for o,v in s.o:
            o.hide_render=M is None
            if M is None: continue
            w=v@M[:3,:3].T+M[:3,3]
            if floor is not None: w[:,2]=np.maximum(w[:,2],floor)   # nothing is drawn below the ground: the shadow there does not cover it
            o.data.vertices.foreach_set('co',w.astype('f').ravel()); o.data.update()
def box(name,size,at,m,bevel=.02):
    bpy.ops.mesh.primitive_cube_add(size=1,location=at); o=bpy.context.object; o.name=name; o.scale=size; bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    b=o.modifiers.new('b','BEVEL'); b.width=bevel; b.segments=3; o=to_mesh(o); o.data.materials.append(m); return o
def arch(name,w,d,h,at,m,bevel=.02):
    """a lid: half an ellipse, w long"""
    k=18; ring=[(d/2*math.cos(math.pi*i/k),h*math.sin(math.pi*i/k)) for i in range(k+1)]; vs=[(sx*w/2,y,z) for sx in(-1,1) for y,z in ring]; n=k+1
    fs=[tuple(range(n))[::-1],tuple(range(n,2*n))]+[(i,i+1,n+i+1,n+i) for i in range(k)]+[(0,n,2*n-1,n-1)]
    me=bpy.data.meshes.new(name); me.from_pydata([(x+at[0],y+at[1],z+at[2]) for x,y,z in vs],[],fs); me.update(); o=link(bpy.data.objects.new(name,me)); b=o.modifiers.new('b','BEVEL'); b.width=bevel; b.segments=3; b.limit_method='ANGLE'; o=to_mesh(o); o.data.materials.append(m)
    for p in o.data.polygons: p.use_smooth=False
    return o
class Chest:
    """Local space: x across, z up, front towards -y, standing on z=0"""
    def __init__(s):
        b=[box('c_box',(W,D,HB),(0,0,HB/2),WOOD,.025)]+[box('c_gap',(W+.006,D+.006,.014),(0,0,z),DARKWOOD,.004) for z in(.15,.30)]
        b+=[box('c_strap',(.10,D+.035,HB+.012),(x,0,HB/2),BRASS,.012) for x in(-.34,.34)]+[box('c_rim',(W+.03,D+.03,.05),(0,0,HB-.025),BRASS,.012),box('c_foot',(W+.03,D+.03,.05),(0,0,.025),BRASS,.012)]
        g=ball('c_gold',(0,0,HB-.02),(W*.45,D*.43,.085),GLOW); b.append(g); s.base=Part(b)
        l=[arch('l_wood',W,D,HL_,(0,-D/2,0),WOOD)]+[arch('l_strap',.10,D+.035,HL_+.018,(x,-D/2,0),BRASS,.01) for x in(-.34,.34)]
        l+=[box('l_plate',(.19,.05,.20),(0,-D-.012,-.02),BRASS,.02),box('l_hole',(.035,.02,.075),(0,-D-.04,-.03),HOLE,.008),ball('l_dot',(0,-D-.036,.015),(.032,.014,.032),HOLE,seg=24)]
        s.lid=Part(l); d=bpy.data.lights.new('treasure','POINT'); d.color=(1,.74,.32); d.shadow_soft_size=.25; s.lamp=link(bpy.data.objects.new('treasure',d))
    def pose(s,c):
        if c is None: s.base.pose(None); s.lid.pose(None); s.lamp.data.energy=0; return
        M=tr((c.get('x',0),CY,c['z']))@rot(0,c.get('tip',0),0); a=c.get('lid',0.); s.base.pose(M,.004); s.lid.pose(M@tr((0,D/2,HB))@rot(-a,0,0),.004)
        s.lamp.location=(M@np.r_[0,-.05,HB+.16,1])[:3]; s.lamp.data.energy=16*min(1,max(0,a/70))
def on_lid(c,x,out=0.):   # a point on the front edge of the lid, where hands hold it
    M=tr((c.get('x',0),CY,c['z']))@tr((0,D/2,HB))@rot(-c.get('lid',0.),0,0); return (M@np.r_[x,-D-.02-out,.07,1])[:3]
class Drift:
    """a heap of snow in front of him"""
    def __init__(s):
        r=np.linspace(0,1,26); a=np.linspace(0,2*math.pi,73)[:-1]; R,A=np.meshgrid(r,a,indexing='ij'); s.R,s.A=R.ravel(),A.ravel(); n=len(a)
        f=[(i*n+j,(i+1)*n+j,(i+1)*n+(j+1)%n,i*n+(j+1)%n) for i in range(len(r)-1) for j in range(n)]; me=bpy.data.meshes.new('drift'); me.from_pydata([(0,0,0)]*len(s.R),[],f); me.update(); me.materials.append(SNOW); s.o=link(bpy.data.objects.new('drift',me))
        for p in me.polygons: p.use_smooth=True
        s.bits=Part([]); s.b=[ball('bit',(0,0,0),(q,q*.9,q*.95),SNOW,seg=16) for q in np.random.default_rng(5).uniform(.028,.062,16)]; s.v=[verts(o) for o in s.b]
    def pose(s,k,bits=()):
        s.o.hide_render=not k
        if k:
            w=1+.10*np.sin(3*s.A+.7)+.05*np.sin(7*s.A+2); x=s.R*np.cos(s.A)*w*1.03; y=s.R*np.sin(s.A)*w*.27; z=k*((1-s.R**3)**1.3)*(1+.16*np.sin(9*x+1)*np.cos(11*y)+.10*np.sin(17*x+3)); s.o.data.vertices.foreach_set('co',np.stack([x,y+CY+.02,np.maximum(z,0)+.003],1).astype('f').ravel()); s.o.data.update()
        for i,(o,v) in enumerate(zip(s.b,s.v)):
            q=bits[i] if i<len(bits) else None; o.hide_render=bool(q is None or q[2]<.02)
            if not o.hide_render: o.data.vertices.foreach_set('co',(v+np.array(q)).astype('f').ravel()); o.data.update()
def puff(t,t0,at,n=8,seed=0,up=2.6,side=1.5,back=.0):
    """snow thrown up at frame t0: where its lumps are at t"""
    r=np.random.default_rng(seed); s=(t-t0)/24; v=np.stack([r.uniform(-side,side,n),r.uniform(-.4,.5,n)+back,r.uniform(.55,1,n)*up],1); p=np.array(at)+np.stack([r.uniform(-.3,.3,n),r.uniform(-.1,.1,n),np.zeros(n)],1)
    if s<=0: return [None]*n
    q=p+v*s+np.array([0,0,-4.9*s*s]); return [tuple(x) if x[2]>.02 else None for x in q]
class Key:
    def __init__(s):
        a=np.linspace(0,2*math.pi,25); s.p=Part([tube('k_ring',[(.115*math.sin(q),0,.26+.115*math.cos(q)) for q in a],[.034]*25,GOLDKEY,res=4),tube('k_shaft',[(0,0,.15),(0,0,-.02),(0,0,-.24)],[.034]*3,GOLDKEY,res=6),box('k_t1',(.13,.05,.05),(.08,0,-.21),GOLDKEY,.012),box('k_t2',(.10,.05,.05),(.065,0,-.12),GOLDKEY,.012)])
    def pose(s,M): s.p.pose(M)
class Pad:
    """Local space like the book's: x across, y up the page, z towards the reader"""
    def __init__(s):
        s.p=Part([box('p_board',(.56,.70,.035),(0,0,-.02),BOARD,.02),box('p_paper',(.49,.60,.02),(0,-.03,.006),PAPER,.006),box('p_clip',(.22,.07,.05),(0,.31,.02),BRASS,.015)]); s.l=[Part([box('p_ink',(w,.022,.006),(x,y,.02),INK,.002)]) for x,y,w in((0,.17,.36),(-.03,.08,.30),(0,-.01,.36),(-.05,-.10,.26),(-.01,-.19,.34),(-.06,-.27,.22))]
        s.t=[Part([box('t_a',(1,.075,.02),(.5,0,0),PINE,.008)]),Part([box('t_b',(1,.075,.02),(.5,0,0),PINE,.008)])]
    def pose(s,M,tick=0.):
        s.p.pose(M)
        for l in s.l: l.pose(None if M is None or tick>.02 else M)
        a,b,c=np.array([-.17,-.02]),np.array([-.04,-.17]),np.array([.19,.16])
        for q,(p0,p1),k in((s.t[0],(a,b),min(1,tick/.35)),(s.t[1],(b,c),(tick-.35)/.65)):
            d=p1-p0; n=np.linalg.norm(d); q.pose(None if M is None or k<=.02 else M@tr((*p0,.035))@rot(0,0,math.degrees(math.atan2(d[1],d[0])))@scl(n*k+.03,1,1))
class Pencil:
    def __init__(s): s.p=Part([tube('n_wood',[(0,0,-.20),(0,0,.0),(0,0,.24)],[.03]*3,LEAD,res=6),tube('n_tip',[(0,0,-.29),(0,0,-.24),(0,0,-.19)],[.005,.017,.029],PAPER,res=6),ball('n_end',(0,0,.25),(.033,.033,.035),SC,seg=20)])
    def pose(s,M): s.p.pose(M)
class Treasure:
    def __init__(s): s.chest,s.drift,s.key,s.pad,s.pencil=Chest(),Drift(),Key(),Pad(),Pencil()
    def pose(s,p,DD):
        s.chest.pose(p.get('chest')); s.drift.pose(p.get('snow',0),p.get('bits',())); k=p.get('key')
        if k is None: s.key.pose(None)
        else:   # 0 in the chest, 1 above his left hand
            h=(DD['handL']@np.r_[.90,-.56,1.44,1])[:3]; a=np.array([.1,CY,.75]); q=a*(1-k)+h*k; s.key.pose(tr(q)@rot(0,-12+p.get('swing',0),0)@scl(1.1,1.1,1.1))
        q=p.get('pad'); s.pad.pose(q and q['m'],(q or {}).get('tick',0)) if q else s.pad.pose(None)
        s.pencil.pose(DD['handL']@tr((.68,-.68,1.20))@rot(0,60,0) if p.get('pencil') else None)
# ------------------------------------------------------------------ the story
def story(C,track,mix,REST,SHRUG,UP,CHEER,rot,tr,blinkat,hopf,sinp):
    T3=lambda keys:(lambda fs:lambda t:np.array([f(t) for f in fs]))([track([(k[0],k[1][i]) for k in keys]) for i in range(3)])
    FLAT=((-70,0,30),(60,0,-30))   # palms on something in front of him: right, left
    DOWN=.14                       # the chest stands on the snow, not on the ground
    LOW=-.41                       # hidden, but for the top of the lid
    def hands(r,l,kr=1.,kl=1.,hr=FLAT[0],hl=FLAT[1]): return dict(R=(r,kr,hr),L=(l,kl,hl))
    # chest: scrubbed by the button. Takes hold, heaves it out of the snow, and lifts the lid.
    n=32; z=track([(0,LOW),(8,LOW),(10,LOW+.04),(19,DOWN+.09),(22,DOWN),(31,DOWN)]); lid=track([(0,0),(22,0),(24,8),(29,108),(31,101)]); k=track([(0,0),(7,1),(31,1)])
    bd=track([(0,0),(8,25),(11,26),(19,8),(22,15),(26,14),(31,7)]); sq=track([(0,1),(8,.85),(11,.83),(19,1.07),(22,.96),(26,1.0),(31,1.02)]); hd=track([(0,0),(8,16),(15,10),(22,14),(27,8),(31,-2)]); wd=track([(0,0),(25,0),(29,1),(31,.9)])
    def chest(t):
        c=dict(z=z(t),lid=lid(t),tip=3.5*math.sin(t*1.5)*track([(0,0),(9,0),(12,1),(18,.6),(22,0),(31,0)])(t)); return dict(squash=sq(t),bend=bd(t),head=(hd(t-.5),0,0),wide=wd(t),lid=max(blinkat(4)(t),.75*track([(8,0),(11,1),(18,1),(20,0),(31,0)])(t)),mouth='flat' if 8<t<20 else 'o' if t>=26 else 'smile',arms=REST,chest=c,snow=.26,bits=puff(t,11,(0,CY,.2),8,3,2.3,1.3)+puff(t,16,(0,CY,.22),8,4,2.0,1.6),grab=hands(on_lid(c,-.46),on_lid(c,.46),k(t),k(t)))
    C['chest']=(n,False,chest)
    # bury: shuts it, shoves it down, pats the snow flat, and tells nobody
    n=92; lid2=track([(0,101),(3,106),(9,0),(11,7),(13,0),(92,0)]); z2=track([(0,DOWN),(17,DOWN),(21,-.16),(25,-.14),(30,-.62),(92,-.62)]); sn=track([(0,.24),(20,.24),(32,.16),(37,.30),(92,.27)])
    bd2=track([(0,8),(9,17),(12,14),(16,9),(21,24),(25,16),(30,28),(34,20),(40,26),(56,25),(64,0),(92,0)]); sq2=track([(0,1.02),(9,.93),(12,1.0),(16,1.05),(21,.86),(25,1.0),(30,.81),(35,.95),(40,.86),(44,.89),(47,.85),(51,.89),(54,.85),(58,.92),(65,1.04),(69,1),(92,1)]); hd2=track([(0,2),(9,14),(20,12),(32,16),(56,14),(64,-3),(70,0),(92,0)])
    pat=lambda t,a:.16*max(0.,math.sin((t-a)/7*math.pi*2)) if 38<t<57 else 0.; hold=track([(0,1),(57,1),(64,0),(92,0)]); sh=track([(0,0),(60,0),(68,1),(82,1),(90,0),(92,0)]); lk=track([(0,0),(68,0),(71,-1),(75,-1),(78,1),(82,1),(85,0),(92,0)])
    def bury(t):
        c=dict(z=z2(t),lid=lid2(t)); top=lambda x:on_lid(c,x) if t<13 else np.array([x*.85,CY+.02,max(c['z']+HB+HL_*.9,sn(t)*.8)])
        r,l=top(-.46)+[0,0,pat(t,38)],top(.46)+[0,0,pat(t,41.5)]; s=sh(t); kl=max(hold(t),s); l=l*(1-s)+np.array([.0,-.74,1.17])*s; hl=tuple(np.array(FLAT[1])*(1-s)+np.array((6,-6,10))*s)
        return dict(squash=sq2(t),bend=bd2(t),head=(hd2(t-.6),3*lk(t-1),0),look=.9*lk(t),lid=max(blinkat(14,60)(t),.8*track([(17,0),(20,1),(31,1),(35,0)])(t),.55*track([(66,0),(70,1),(80,1),(84,0),(92,0)])(t)),mouth='flat' if 15<t<33 else 'smile',arms=REST,chest=c if c['z']>-.61 else None,snow=sn(t),bits=puff(t,20,(0,CY,.2),8,7,2.2,1.7)+puff(t,29,(0,CY,.2),8,8,2.6,1.9),grab=dict(R=(r,hold(t),FLAT[0]),L=(l,kl,hl)))
    C['bury']=(n,False,bury)
    # quiz: glasses on, notepad in hand, waiting for an answer
    PADM=lambda at=(-.10,-1.0,1.03),r=(30,0,5):tr(at)@rot(*r); HR=(-62,0,-38); HL=(8,-14,18); WL=np.array([.60,-.88,.98])
    def asking(m,l=WL,tick=0.,hl=HL,r=None,**k): return dict(pad=dict(m=m,tick=tick),pencil=1,specs=1,arms=REST,grab=dict(R=((m@np.r_[-.46,-.06,-.10,1])[:3] if r is None else r,1,HR),L=(np.asarray(l),1,hl)),**k)
    n=48; up=track([(0,0),(15,0),(21,1),(37,1),(43,0),(48,0)])
    C['quiz']=(n,True,lambda t:asking(PADM(np.array([-.10,-1.0,1.03])+[0,0,.012*sinp(t,48)]),WL+[0,0,.035*max(0,math.sin(t/3*math.pi))*(up(t)>.9)],squash=1+.010*sinp(t,24),head=(14-14*up(t-1),-3*up(t),4*up(t-1)),look=.35*sinp(t,48)*(1-up(t)),lid=max(.12*(1-up(t)),blinkat(17,31)(t))))
    # right: a big tick, shown round, and a nod
    n=36; tk=track([(0,0),(5,0),(9,.35),(14,1),(27,1),(31,0),(36,0)]); sw=track([(0,0),(14,0),(19,1.08),(22,1),(27,1),(34,0),(36,0)]); w=T3([(0,WL),(5,(.12,-1.06,1.04)),(9,(.22,-1.08,.93)),(14,(.46,-1.0,1.18)),(18,(.68,-.80,1.05)),(27,(.68,-.80,1.05)),(36,WL)]); nod=track([(0,14),(14,13),(18,-6),(21,9),(24,-4),(27,7),(36,14)])
    C['right']=(n,False,lambda t:asking(PADM(np.array([-.10,-1.0,1.03])+np.array([.02,-.06,.13])*sw(t),(30+36*sw(t),0,5-5*sw(t))),w(t),tk(t),squash=1+.05*track([(14,0),(17,1),(21,-.6),(25,.5),(30,0)])(t),head=(nod(t),0,2*sw(t)),lid=.9*track([(16,0),(18,1),(28,1),(31,0)])(t),mouth='open' if 15<=t<30 else 'smile'))
    # wrong: that cannot be. Upside down, perhaps?
    n=50; tn=track([(0,0),(9,0),(19,186),(21,180),(37,180),(47,364),(50,360)]); tl=track([(0,0),(5,1),(10,.8),(20,-1.1),(36,-1),(46,0),(50,0)]); sc=track([(0,0),(20,0),(25,1),(35,1),(40,0),(50,0)])
    def wrong(t):
        m=PADM()@rot(0,0,tn(t)); s=sc(t); l=WL*(1-s)+np.array([.66+.05*math.sin(t*1.7),-.18,1.70+.05*math.cos(t*1.7)])*s
        return dict(asking(m,l,0,tuple(np.array(HL)*(1-s)+np.array((10,-62,10))*s),r=(PADM()@np.r_[-.46,-.06,-.10,1])[:3]+[0,0,-.05*math.sin(math.radians(tn(t)))],squash=1-.02*abs(tl(t)),lean=2*tl(t-1),head=(13-4*s,9*tl(t),-11*tl(t-1)),look=.3*tl(t),lid=max(.45*track([(0,0),(4,1),(40,1),(46,0),(50,0)])(t),.12),mouth='flat' if 3<t<45 else 'smile'),pencil=1)
    C['wrong']=(n,False,wrong)
    # dig: hand over hand, snow everywhere
    n=28
    def paw(t,sd):
        q=(t/14+(0 if sd<0 else .5))%1; f=T3([(0,(sd*.30,-1.04,.36)),(.18,(sd*.34,-.92,.30)),(.45,(sd*.86,-.25,.78)),(.62,(sd*.90,-.05,.92)),(.85,(sd*.42,-.95,.62)),(1,(sd*.30,-1.04,.36))]); return f(q)
    def digging(t): return dict(squash=.87+.025*sinp(t,7,1,.1),bend=23+2.5*sinp(t,7),lean=3.2*sinp(t,14),head=(15+2*sinp(t,7,1,-.1),4*sinp(t,14),0),lid=.35,mouth='flat',arms=REST,snow=.27+.02*sinp(t,7),bits=sum([puff(t+o,a,(sd*.35,CY+.1,.3),4,s,2.7,.7,.9) for a,sd,s in((2.5,-1,1),(9.5,1,2),(16.5,-1,1),(23.5,1,2)) for o in((28,) if t<a-12 else (0,))],[]),grab=dict(R=(paw(t,-1),1,(-40,0,10)),L=(paw(t,1),1,(50,0,-10))))
    C['dig']=(n,True,digging)
    # treasure: something hard. Out it comes, and there is the key
    n=46; z3=track([(0,-.60),(5,-.60),(9,LOW),(12,LOW-.03),(18,DOWN+.12),(21,DOWN),(46,DOWN)]); lid3=track([(0,0),(18,0),(23,112),(26,101),(46,101)]); ky=track([(0,0),(20,0),(28,1),(46,1)]); ar=track([(0,0),(19,0),(26,1.14),(29,.96),(33,1.02),(46,1)]); kd=track([(0,1),(18,1),(23,0),(46,0)]); zf,_=hopf(27,.05); zg,_=hopf(35,.03)
    bd3=track([(0,24),(4,20),(9,27),(12,28),(19,6),(24,0),(46,0)]); sq3=track([(0,.87),(4,.93),(9,.84),(12,.82),(19,1.08),(24,.93),(28,1.07),(33,.96),(37,1.04),(41,1),(46,1)]); hd3=track([(0,15),(4,8),(12,16),(20,8),(26,-10),(34,-4),(46,-4)]); wd3=track([(0,0),(2,0),(4,1),(9,.6),(13,0),(20,.9),(25,0),(46,0)])
    def treasure(t):
        c=dict(z=z3(t),lid=lid3(t),tip=4*math.sin(t*1.6)*track([(0,0),(8,0),(11,1),(17,.5),(20,0),(46,0)])(t)); kk=kd(t); h=zf(t)+zg(t)
        return dict(z=h,squash=sq3(t),bend=bd3(t),head=(hd3(t-.5),0,3*math.sin(t*.7)*(t>28)),wide=wd3(t),lid=max(.9*track([(25,0),(27,1),(38,1),(42,0),(46,0)])(t),.7*track([(9,0),(11,1),(17,1),(19,0),(46,0)])(t)),mouth='o' if 3<t<9 or 20<=t<24 else 'open' if t>=24 else 'flat',arms=mix(REST,CHEER,ar(t)),chest=c if c['z']>-.59 else None,snow=.27,key=ky(t) if t>19.5 else None,swing=9*math.sin(t*.8)*(t>27),bits=puff(t,12,(0,CY,.2),8,11,2.4,1.6)+puff(t,17,(0,CY,.2),8,12,2.8,1.9),grab=hands(on_lid(c,-.44) if t>6 else np.array([-.30,-1.04,.36]),on_lid(c,.44) if t>6 else np.array([.30,-1.04,.36]),kk,kk))
    C['treasure']=(n,False,treasure)
