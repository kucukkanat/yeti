import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
reset(); N=env('N',40000); FACE=os.environ.get('FACE','base')
SK=mat('skin','#667894',rough=.62,sss=.08)
def leather(m,base):
    nt=m.node_tree; n=nt.nodes; b=n['Principled BSDF']; tc=n.new('ShaderNodeTexCoord')
    a=n.new('ShaderNodeTexNoise'); a.inputs['Scale'].default_value=90; a.inputs['Detail'].default_value=6
    v=n.new('ShaderNodeTexVoronoi'); v.inputs['Scale'].default_value=70
    add=n.new('ShaderNodeMath'); add.operation='ADD'; bp=n.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.16; bp.inputs['Distance'].default_value=.006
    for q in (a,v): nt.links.new(tc.outputs['Object'],q.inputs['Vector'])
    nt.links.new(a.outputs[0],add.inputs[0]); nt.links.new(v.outputs['Distance'],add.inputs[1]); nt.links.new(add.outputs[0],bp.inputs['Height']); nt.links.new(bp.outputs[0],b.inputs['Normal'])
    g=n.new('ShaderNodeNewGeometry'); r=n.new('ShaderNodeValToRGB'); r.color_ramp.elements[0].position=.43; r.color_ramp.elements[1].position=.56
    c=np.array(lin(base)); r.color_ramp.elements[0].color=(*(c[:3]*[.22,.24,.34]),1); r.color_ramp.elements[1].color=(*(c[:3]*1.12),1); e=r.color_ramp.elements.new(.495); e.color=tuple(c)
    nt.links.new(g.outputs['Pointiness'],r.inputs[0]); nt.links.new(r.outputs[0],b.inputs['Base Color'])
leather(SK,'#667894'); UND=mat('under','#FBF7FA',rough=.95,sss=0); DK=mat('dark','#171A2B',rough=.25,sss=0,coat=.4)
SC=mat('scarf','#B03A14',rough=.85,sss=0,sheen=.35)
def knit(m):
    nt=m.node_tree; n=nt.nodes; b=n['Principled BSDF']; tc=n.new('ShaderNodeTexCoord'); w=n.new('ShaderNodeTexWave'); w.bands_direction='DIAGONAL'; w.inputs['Scale'].default_value=17; w.inputs['Distortion'].default_value=3.5; w.inputs['Detail'].default_value=3; w.inputs['Detail Scale'].default_value=5
    f=n.new('ShaderNodeTexNoise'); f.inputs['Scale'].default_value=170; f.inputs['Detail'].default_value=4; a=n.new('ShaderNodeMath'); a.operation='MULTIPLY_ADD'; a.inputs[1].default_value=.55; bp=n.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.55; bp.inputs['Distance'].default_value=.012
    for q in (w,f): nt.links.new(tc.outputs['Object'],q.inputs['Vector'])
    nt.links.new(w.outputs[1],a.inputs[0]); nt.links.new(f.outputs[0],a.inputs[2]); nt.links.new(a.outputs[0],bp.inputs['Height']); nt.links.new(bp.outputs[0],b.inputs['Normal'])
    mx=n.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.inputs[6].default_value=lin('#8E2A0C'); mx.inputs[7].default_value=lin('#C4491F'); nt.links.new(a.outputs[0],mx.inputs[0]); nt.links.new(mx.outputs[2],b.inputs['Base Color'])
knit(SC); HM=hair_mat('fur','#F6EFEC',rough=.6,radial=.95,random=.03)
_n=HM.node_tree; _o=[x for x in _n.nodes if x.type=='OUTPUT_MATERIAL'][0]; _h=[x for x in _n.nodes if x.type=='BSDF_HAIR_PRINCIPLED'][0]
_d=_n.nodes.new('ShaderNodeBsdfDiffuse'); _d.inputs[0].default_value=lin('#EFE8E6'); _e=_n.nodes.new('ShaderNodeEmission'); _e.inputs[0].default_value=lin('#DCD3EA'); _e.inputs[1].default_value=.035
_m=_n.nodes.new('ShaderNodeMixShader'); _m.inputs[0].default_value=.35; _a=_n.nodes.new('ShaderNodeAddShader')
_n.links.new(_h.outputs[0],_m.inputs[1]); _n.links.new(_d.outputs[0],_m.inputs[2]); _n.links.new(_m.outputs[0],_a.inputs[0]); _n.links.new(_e.outputs[0],_a.inputs[1]); _n.links.new(_a.outputs[0],_o.inputs[0])
# ---- head space: origin at head centre, tilted like the reference
HC=Vector((-.07,-.07,1.8)); HR=Matrix.Rotation(math.radians(-9),3,'Y')@Matrix.Rotation(math.radians(-6),3,'Z')
hp=lambda x,y,z:tuple(HC+HR@Vector((x,y,z))); HRn=np.array(HR); loc=lambda P:(P-np.array(HC))@HRn
head=ball('head',HC,(.47,.4,.42),SK); head.rotation_euler=HR.to_euler()
bpy.context.view_layer.update()
# ---- body
body=merge('body',[ball('b1',(0,-.02,.86),(.61,.47,.5)),ball('b2',(0,.0,1.24),(.53,.37,.3)),ball('b3',(0,.02,.66),(.54,.42,.3)),
  tube('l1',[(-.34,0,.6),(-.42,0,.3),(-.45,-.0,.14)],[.28,.23,.235]),tube('l2',[(.34,0,.6),(.42,0,.3),(.45,-.0,.14)],[.28,.23,.235])],UND,voxel=.035)
armR=merge('armR',[tube('a1',[(-.44,0,1.27),(-.76,-.02,1.0),(-.9,-.08,.74),(-.9,-.14,.56)],[.2,.2,.2,.17])],UND,voxel=.03)
armL=merge('armL',[tube('a2',[(.44,0,1.27),(.8,-.02,1.08),(.94,-.14,.93)],[.2,.2,.2]),tube('a3',[(.94,-.14,.93),(.93,-.3,1.03),(.89,-.38,1.12)],[.2,.18,.15])],UND,voxel=.03)
# ---- hands and feet: one solid sculpted form each, then deep tapering creases carved in
def carve(o,curves,depth,width,front=lambda p:p[:,1]<9):
    """curves: polylines in the (x,z) front plane as (x,z,strength). Cuts a soft-lipped crease and swells the flesh beside it."""
    me=o.data; n=len(me.vertices); v=np.empty(n*3,'f'); me.vertices.foreach_get('co',v); v=v.reshape(-1,3); nn=np.empty(n*3,'f'); me.vertices.foreach_get('normal',nn); nn=nn.reshape(-1,3); M=np.array(o.matrix_world); w=v@M[:3,:3].T+M[:3,3]
    D=np.zeros(n)
    for c in curves:
        c=np.array(c,float); best=np.full(n,9.); st=np.zeros(n)
        for a,b in zip(c[:-1],c[1:]):
            u=b[:2]-a[:2]; h=np.clip(((w[:,[0,2]]-a[:2])@u)/(u@u),0,1); d=np.linalg.norm(w[:,[0,2]]-a[:2]-h[:,None]*u,axis=1); k=d<best; best[k]=d[k]; st[k]=(a[2]+(b[2]-a[2])*h)[k]
        D+=st*(np.exp(-(best/width)**2)-.22*np.exp(-((best-2.6*width)/(1.3*width))**2))
    D*=front(w); v-=nn*(D*depth)[:,None]; me.vertices.foreach_set('co',v.ravel()); me.update()
def smooth(o,it,f=.5):
    m=o.modifiers.new('sm','SMOOTH'); m.iterations=it; m.factor=f; n=o.name; q=to_mesh(o); return q
# relaxed fist on the left: broad back of the hand, three curled fingers, a fat thumb resting against them
hr=merge('handR',[ball('p',(-.915,-.19,.41),(.185,.14,.17)),ball('k',(-.92,-.235,.34),(.18,.125,.12)),
  tube('f1',[(-1.01,-.2,.38),(-1.045,-.27,.295),(-1.025,-.235,.235)],[.08,.082,.07]),tube('f2',[(-.915,-.21,.38),(-.926,-.295,.28),(-.913,-.25,.215)],[.086,.09,.078]),tube('f3',[(-.825,-.21,.38),(-.808,-.29,.295),(-.805,-.25,.235)],[.084,.086,.072]),
  tube('t',[(-.8,-.19,.47),(-.735,-.25,.42),(-.715,-.29,.345),(-.735,-.3,.3)],[.095,.094,.092,.076])],SK,voxel=.0105,smooth=7)
carve(hr,[[(-.985,.17,1),(-.982,.24,1),(-1.0,.33,.0)],[(-.868,.16,1),(-.868,.25,1),(-.893,.37,0)],[(-.765,.225,1),(-.772,.29,1),(-.805,.36,.75),(-.83,.43,0)]],.017,.012,lambda p:p[:,1]<-.17)
# thumbs up: a solid block of a fist, three thick fingers folded across it, thumb rising from behind
X,Y,Z=.88,-.45,1.2
hl=merge('handL',[ball('b',(X+.045,Y+.0,Z),(.13,.135,.215)),ball('b2',(X+.03,Y+.0,Z-.06),(.13,.13,.15)),ball('w',(X+.03,Y+.11,Z-.13),(.12,.12,.13))]+
  [tube('f',[(X+.1,Y-.045,Z+dz),(X-.0,Y-.095,Z+dz+.004),(X-.09+dx,Y-.07,Z+dz),(X-.075+dx,Y+.03,Z+dz)],[r,r*1.04,r,r*.9]) for dz,dx,r in((.112,0,.083),(-.002,-.012,.083),(-.114,.014,.08))]+
  [tube('t',[(X+.055,Y+.05,Z+.12),(X+.075,Y+.02,Z+.215),(X+.03,Y-.01,Z+.29),(X-.012,Y-.005,Z+.36)],[.105,.08,.104,.088])],SK,voxel=.0105,smooth=6)
carve(hl,[[(X-.2,Z+.054,1),(X-.08,Z+.056,1),(X+.0,Z+.06,.8),(X+.065,Z+.064,0)],[(X-.2,Z-.06,1),(X-.08,Z-.058,1),(X+.0,Z-.054,.8),(X+.065,Z-.05,0)]],.015,.011,lambda p:p[:,1]<Y+.02)
carve(hl,[[(X-.07,Z+.2,.7),(X+.03,Z+.205,1),(X+.12,Z+.17,.3)]],.010,.012,lambda p:p[:,1]<Y+.02)      # where the thumb tucks behind
carve(hl,[[(X-.02,Z+.3,0),(X+.02,Z+.297,.5),(X+.07,Z+.305,0)]],.008,.01,lambda p:p[:,1]<Y)          # faint thumb joint
# feet: a heavy dome with three toes, the inner one largest
def foot(s):
    cx=s*.45; o=merge('foot',[ball('d',(cx,-.12,.075),(.262,.32,.185)),ball('h',(cx,.02,.1),(.2,.2,.15)),
      ball('t1',(cx+s*.185,-.25,.075),(.105,.165,.13)),ball('t2',(cx+s*.022,-.31,.082),(.128,.17,.148)),ball('t3',(cx-s*.158,-.265,.082),(.138,.175,.143))],SK,voxel=.0115,smooth=9)
    f=lambda p:np.clip((-.02-p[:,1])/.12,0,1)
    carve(o,[[(cx+s*.125,-.06,1),(cx+s*.12,.08,1),(cx+s*.09,.17,.75),(cx+s*.05,.225,0)],[(cx-s*.075,-.06,1),(cx-s*.07,.09,1),(cx-s*.05,.18,.75),(cx-s*.015,.235,0)]],.03,.0115,f)
    me=o.data; v=np.empty(len(me.vertices)*3,'f'); me.vertices.foreach_get('co',v); v=v.reshape(-1,3); z=v[:,2]; v[:,2]=np.where(z<.02,.02+(z-.02)*.12,z); me.vertices.foreach_set('co',v.ravel()); me.update(); return o   # weight flattens the sole
feet=[foot(-1),foot(1)]
# ---- ears
for s in(-1,1): e=ball('ear',hp(s*.53,.0,-.03),(.075,.06,.115),SK)
# ---- face: eyes and smile laid on the head surface
def on(x,z,o=0.): return hp(x,-(.4+o)*math.sqrt(max(0,1-(x/.47)**2-(z/.42)**2)),z)
def feature(name,x,z,sx,sz):
    o=ball(name,on(x,z,-.004),(sx,.016,sz),DK); n=HR@Vector((x/.47**2,-math.sqrt(max(0,1-(x/.47)**2-(z/.42)**2))/.4,z/.42**2)); o.rotation_euler=(-n).to_track_quat('Y','Z').to_euler(); return o
ez=.0
for s in(-1,1):
    if FACE=='blink': tube('eye',[on(s*.15-.04,ez-.005,.004),on(s*.15,ez-.022,.004),on(s*.15+.04,ez-.005,.004)],[.009,.011,.009],DK)
    else:
        k=1.25 if FACE=='wide' else 1; dx=.03 if FACE=='glance' else 0
        feature('eye',s*.15+dx,ez,.036*k,.06*k); b=None if True else ball('gl',on(s*.15+dx-.011,ez+.024,.012),(.008*k,.006,.011*k),mat('w','#FFFFFF',sss=0))
sm=[on(x,-.055-.036*(1-(x/.092)**2),.004) for x in np.linspace(-.092,.092,7)]
tube('smile',sm,[.0075,.0085,.009,.009,.009,.0085,.0075],DK)
# ---- scarf: soft wrapped band + crossing fold + hanging end with fringe
def band(name,pts,wid,thick,sub=2):
    """ribbon through pts [(centre, up)] with rounded thickness"""
    vs=[];fs=[];n=len(pts);W=7
    for c,u in pts:
        c=np.array(c,float);u=np.array(u,float);u/=np.linalg.norm(u)
        for j in range(W): vs.append(tuple(c+u*wid*(j/(W-1)-.5)))
    closed=np.allclose(pts[0][0],pts[-1][0],atol=1e-3)
    for i in range(n-1):
        for j in range(W-1): fs.append((i*W+j,(i+1)*W+j,(i+1)*W+j+1,i*W+j+1))
    me=bpy.data.meshes.new(name);me.from_pydata(vs,[],fs);me.update();o=link(bpy.data.objects.new(name,me))
    if closed: w=o.modifiers.new('w','WELD');w.merge_threshold=.004
    s=o.modifiers.new('s','SOLIDIFY');s.thickness=thick;s.offset=0;b=o.modifiers.new('b','SUBSURF');b.levels=b.render_levels=sub
    t=bpy.data.textures.new(name,'CLOUDS');t.noise_scale=.16;d=o.modifiers.new('d','DISPLACE');d.texture=t;d.strength=.035;d.mid_level=.5
    o=to_mesh(o);o.data.materials.append(SC);return o
def ring(rx,ry,z,tilt,wob,ph=0,n=40): 
    r=[]
    for i in range(n+1):
        a=2*math.pi*i/n; x,y=rx*math.sin(a),-ry*math.cos(a); r.append(((x-.02,y-.03,z+tilt*x-.07*math.cos(a)+wob*math.sin(3*a+ph)),(x*-.35,y*-.35,1)))
    return r
s1=band('sc1',ring(.55,.49,1.46,.24,.014),.27,.13); s2=band('sc2',ring(.575,.52,1.38,-.13,.014,1.5),.23,.12)
tail=[((.2,-.54,1.36),(1,.1,.1)),((.225,-.62,1.25),(1,.12,.05)),((.24,-.625,1.1),(1,.14,.03)),((.25,-.61,.92),(1,.16,.0)),((.27,-.59,.72),(1,.18,.0))]
s3=band('sc3',tail,.42,.075)
for i in range(7):
    x=.265+(i-3)*.057; y=-.585+(i-3)*.0092
    tube('fr',[(x,y,.76),(x+.004,y-.006,.67),(x+.008*(i-3)*.4,y+.004,.56+.01*(i%2))],[.025,.024,.02],SC)
# ---- snow
if env('SNOW',1): sn=merge('snow',[ball('s',(0,-.02,-.02),(1.0,.62,.045)),ball('s',(-.5,-.2,-.02),(.5,.3,.04)),ball('s',(.55,.1,-.02),(.5,.35,.04))],mat('snow','#F6F4FA',rough=.7,sss=.3),voxel=.03,smooth=8)
# ---- fur
bpy.context.view_layer.update(); K=N/40000
WH=np.array([.115,-.07,.42])   # the whorl: hair fans out from a parting on his left
def comb_h(P,n):
    q=loc(P); d=q-WH; d[:,2]=d[:,2]*.7-.10; d[:,0]*=1.15; return d@HRn.T
def face_open(q):  # flat-bottomed dome, as in the reference
    top=np.sqrt(np.clip(1-(q[:,0]/.345)**2,0,1)); return (q[:,1]<0)&(np.abs(q[:,0])<.345)&(q[:,2]<.0+.215*top+.018*np.sin(q[:,0]*38+.6))&(q[:,2]>-.165+.008*np.sin(q[:,0]*42))
hm=lambda P:~face_open(loc(P))
def hl_len(P):
    q=loc(P); L=np.full(len(P),.2); f=q[:,1]<-.05
    L=np.where(f&(q[:,2]>.05)&(q[:,2]<.3),.095,L); L=np.where(f&(q[:,2]<=.05)&(np.abs(q[:,0])>.3),.12,L); L=np.where(f&(q[:,2]<-.12),.13,L); return L
G=dict(radius=.0034,tip=.12,clump=.88,clump_tip=2.4,noise=.045,gravity=.1)
groom('f_head',head,HM,count=int(36000*K),length=hl_len,comb=comb_h,lift=.12,clump_n=260,mask=hm,seed=1,**{**G,'gravity':.05})
def tufts(name,o,m,specs,dens=1.,seed=0,split=3,world=False,over=()):
    """Hero locks. spec: root (head space), direction, length, root half-width, bend. Strands start flat on the skin and gather into one clean point."""
    rng=np.random.default_rng(seed); mw=o.matrix_world; tree=lambda q:BVHTree.FromPolygons([q.matrix_world@v.co for v in q.data.vertices],[tuple(p.vertices) for p in q.data.polygons]); bv=tree(o); ov=[tree(q) for q in over]; t=np.linspace(0,1,10); XS=[]; CI=[]
    full=[]
    for r,d,L,w,bend in specs:   # every lock is a bundle: one leader and several shorter, slightly stray companions
        r,d=np.array(r,float),unit(np.array(d,float)); full.append((r,d,L,w*.8,bend)); sd=unit(np.cross(d,[0,-1,.25]))
        for q in range(split): u=(q+.5)/split*2-1; full.append((r+sd*u*w*.95+rng.normal(0,.012,3),d+sd*u*.17+rng.normal(0,.04,3),L*rng.uniform(.62,.86),w*rng.uniform(.5,.68),bend))
    for ci,(r,d,L,w,bend) in enumerate(full):
        r,d,bend=np.array(r,float),unit(np.array(d,float)),np.array(bend,float)
        if not world: r,d,bend=np.array(hp(*r)),HRn@d,HRn@bend
        k=int(620*dens*(w/.07)**1.2*(L/.3)**.5); side=unit(np.cross(d,[0,-1,.3])); up=np.cross(side,d)
        c=r+d*(L*t)[:,None]+bend*(L*t**2)[:,None]
        for _ in range(k):
            a,b=rng.normal(0,.5,2); g=np.hypot(a,b); 
            if g>1.25: a,b=a/g*1.25,b/g*1.25
            p0=Vector(r+side*a*w+d*b*w*.8); h=bv.find_nearest(p0); p0=np.array(h[0]); e=np.clip(1.04-abs(rng.normal(0,.10)),.6,1.05); pull=(t**1.35)[:,None]
            x=p0+(c-r)*e; x=x*(1-pull*.94)+(c[-1]*e+r*(1-e)-(c[-1]-c)*e)*pull*.94
            for q in range(1,10):
                h=bv.find_nearest(Vector(x[q])); s_=(Vector(x[q])-h[0]).dot(h[1])
                if s_<.012: x[q]=np.array(h[0]+h[1]*.014)
                for w_ in ov:
                    h=w_.find_nearest(Vector(x[q]),.3)
                    if h[0] is not None and (Vector(x[q])-h[0]).dot(h[1])<.02: x[q]=np.array(h[0]+h[1]*(.02+.006*rng.random()))
            XS.append(x); CI.append(ci)
    X=np.array(XS); k=len(X); c=bpy.data.hair_curves.new(name); c.add_curves([10]*k); c.attributes['position'].data.foreach_set('vector',X.astype('f').ravel()); ra=c.attributes.get('radius') or c.attributes.new('radius','FLOAT','POINT'); ra.data.foreach_set('value',np.tile(.0038*(1-.88*t**1.5),k).astype('f')); c.materials.append(m)
    h=link(bpy.data.objects.new(name,c)); GROOMS.append(dict(obj=h,X=X,clump=np.array(CI),src=o.name)); return h
import lib; GROOMS=lib.GROOMS
tufts('f_hero',head,HM,[
  # the crest: broad overlapping locks swept up and to his right, tallest one in front of the parting
  ((.02,-.04,.41),(-.82,-.10,.46),.30,.18,(.0,0,.12)), ((.08,.0,.42),(-.68,-.05,.58),.22,.17,(-.10,0,.05)), ((-.08,-.03,.39),(-.95,-.1,.30),.36,.17,(0,0,.06)),
  ((-.20,-.03,.33),(-1,-.10,.02),.31,.16,(0,0,-.04)), ((-.31,-.03,.22),(-.95,-.12,-.35),.28,.15,(-.05,0,-.04)), ((-.02,.10,.40),(-.85,.35,.28),.26,.17,(0,0,0)), ((-.18,.08,.34),(-1,.25,.1),.28,.16,(0,0,-.05)),
  # shorter answer on the other side of the parting
  ((.16,-.02,.39),(.70,-.05,.48),.17,.12,(.0,0,.14)), ((.22,-.02,.35),(.92,-.05,.22),.23,.13,(.04,0,-.02)), ((.31,-.03,.27),(.95,-.08,-.22),.25,.14,(.03,0,-.10)), ((.38,-.03,.14),(.80,-.1,-.60),.23,.13,(.04,0,-.04)),
  # fringe across the brow, dipping to a point beside the parting
  ((.05,-.2,.35),(-.80,-.42,-.30),.27,.15,(-.02,.10,-.24)), ((-.03,-.17,.37),(-.92,-.34,-.2),.29,.16,(-.03,.1,-.24)), ((.10,-.22,.34),(-.5,-.45,-.45),.19,.11,(0,.10,-.10)),
  ((.14,-.23,.33),(.22,-.45,-.55),.145,.08,(.05,.1,-.08)), ((.18,-.2,.34),(.72,-.4,-.40),.29,.13,(.05,.12,-.25)), ((.06,-.1,.41),(-.85,-.45,.05),.32,.18,(0,0,-.16)), ((.14,.08,.41),(.2,.8,-.1),.3,.2,(0,0,-.2))],dens=K*1.15,seed=2)
def bl(P): L=np.full(len(P),.24); L=np.where(P[:,2]<.62,.15,L); L=np.where(P[:,2]>1.3,.1,L); L=np.where(P[:,2]<.34,.19,L); return L
groom('f_body',body,HM,count=int(56000*K),length=bl,lift=.16,clump_n=430,seed=2,mask=lambda P:P[:,2]>.13,avoid=feet,**G)
groom('f_armR',armR,HM,count=int(19000*K),length=.22,comb=(-.25,-.05,-1),lift=.17,clump_n=170,seed=3,mask=lambda P:P[:,2]>.5,avoid=[hr],**G)
def ac(P,n): return np.stack([np.full(len(P),.25),np.zeros(len(P)),np.full(len(P),-1.)],-1)
groom('f_armL',armL,HM,count=int(19000*K),length=.22,comb=ac,lift=.17,clump_n=170,seed=6,mask=lambda P:(~((P[:,1]<-.36)&(P[:,2]>1.13)))&(np.linalg.norm(P-np.array([X+.03,Y+.06,Z-.08]),axis=1)>.2),**G)
def cuff(c,rx,ry,n,L,down=(0,0,-1),out=.35,seed=0):
    r=np.random.default_rng(seed); q=[]
    for i in range(n): a=2*math.pi*(i+.5*r.random())/n; o=np.array([math.sin(a),-math.cos(a),0]); q.append((np.array(c)+o*[rx,ry,0],o*out+np.array(down),L*r.uniform(.8,1.15),.075,(0,0,-.05)))
    return q
for s_ in (-1,1): tufts('f_ank',body,HM,cuff((s_*.44,-.02,.31),.24,.24,13,.2,out=.42,seed=3+s_),dens=K*.5,split=1,world=True,over=feet,seed=7)
tufts('f_wri',armR,HM,cuff((-.905,-.12,.63),.17,.17,11,.2,down=(-.05,-.25,-1),out=.3,seed=9),dens=K*.5,split=1,world=True,over=[hr],seed=8)
def stage():
    studio(target=(.05,0,1.06),size=env('SIZE',480),samples=env('SPP',28),threads=env('THREADS',4),yaw=env('YAW',-4.),height=1.5,lens=110,key=262)
    bpy.context.scene.cycles.max_bounces=14
    bpy.context.scene.world.node_tree.nodes['Background'].inputs[1].default_value=.5
if __name__=='__main__':
    stage()
    if 'TURN' in os.environ:
        a,b,n=map(int,os.environ['TURN'].split(',')); e=link(bpy.data.objects.new('orbit',None)); bpy.context.view_layer.update()
        for o in list(bpy.data.objects):
            if o.type in('CAMERA','LIGHT'): mw=o.matrix_world.copy(); o.parent=e; o.matrix_world=mw
        os.makedirs('turn',exist_ok=True)
        for f in range(a,b): e.rotation_euler=(0,0,2*math.pi*f/n); render(f'turn/{f:02d}.png',bg='#9AD4FF')
    else: render(env('OUT','p.png'),bg='#9AD4FF')
