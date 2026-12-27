"""The snow golem, the yeti's rival: packed from snow, on a skeleton.
    OUT=x.png [POSE=rest|hero] [YAWS=-4,90] [STEP=.008] [CLAY=1] python golem.py        one still
    CLIP=grump|topple OUT=folder [FRAMES=0,10] python golem.py                    frames of a clip, framed like the yeti (rig.py)
Sculpting space: x = his left, y = towards the viewer, z = up. Only his left half is written down; the right half is its mirror.
Every form names the bone that moves it. The skin follows whichever forms are nearest, so nothing has to be weight-painted."""
import os; os.environ['WHO']='none'
from cast import *
from scipy import sparse
STEP=env('STEP',.008); CLAY=env('CLAY',0)
A=lambda *v:np.array(v,float)
# ------------------------------------------------------------------ sculpting: every form only touches the part of the grid it is in
class Form:
    def __init__(s,bone,k,lo,hi,d,cut=False): s.bone,s.k,s.lo,s.hi,s.d,s.cut=bone,k,lo,hi,d,cut
def belly(a,b,w,t,n,bone,k=.016,over=1.14,fat=0.,cut=False):
    """a full shape between two points: w half as wide, t half as thick towards n. fat moves the fullest place towards b"""
    a,b=A(*a),A(*b); L=np.linalg.norm(b-a)/2*over; u=(b-a)/np.linalg.norm(b-a); n=A(*n); n=n-u*(n@u); n/=np.linalg.norm(n); R=np.stack([u,np.cross(u,n),n]); r=A(L,w,t); c=(a+b)/2; e=np.sqrt(((R*r[:,None])**2).sum(0))
    def d(p):
        q=(p-c)@R.T
        if fat: q=q.copy(); x=q[...,0]/L; q[...,0]=L*(x-fat*(1-np.clip(x,-1,1)**2))
        k0=np.linalg.norm(q/r,axis=-1); k1=np.linalg.norm(q/r**2,axis=-1); return k0*(k0-1)/np.maximum(k1,1e-6)
    return Form(bone,k,c-e*1.15,c+e*1.15,d,cut)
def blob(c,r,bone,k=.02,cut=False): return belly(A(*c)-A(r[0],0,0),A(*c)+A(r[0],0,0),r[2],r[1],(0,1,0),bone,k,1.,0,cut)
def rod(pts,rs,bone,k=.02,cut=False):
    P_=np.array(pts,float); m=max(rs); return Form(bone,k,P_.min(0)-m,P_.max(0)+m,lambda p:limb(p,pts,rs,.02) if len(pts)>2 else cone(p,pts[0],pts[1],rs[0],rs[1]),cut)
def sculpt(forms,lo,hi,step,mirror=True):
    lo,hi=A(*lo),A(*hi); ax=[np.arange(l,h+step,step) for l,h in zip(lo,hi)]
    if mirror: ax[0]=np.arange(step/2,hi[0]+step,step)
    D=np.full([len(a) for a in ax],.3,'f')
    for f in forms:
        for sgn in((1,-1) if mirror and f.lo[0]<.05 else (1,)):   # near the middle the other half blends in too
            l,h=(f.lo,f.hi) if sgn>0 else (A(-f.hi[0],*f.lo[1:]),A(-f.lo[0],*f.hi[1:])); m=f.k*2+step*3; s=[slice(max(0,np.searchsorted(a,x-m)),np.searchsorted(a,y+m)) for a,x,y in zip(ax,l,h)]
            if any(q.stop<=q.start for q in s): continue
            G=np.stack(np.meshgrid(*[a[q] for a,q in zip(ax,s)],indexing='ij'),-1); G[...,0]*=sgn; d=f.d(G); D[tuple(s)]=cut(D[tuple(s)],d,f.k) if f.cut else join(D[tuple(s)],d,f.k)
    o=A(*[a[0] for a in ax])
    if mirror: D=np.concatenate([D[::-1],D],0); o[0]=-ax[0][-1]
    D[[0,-1]]=.3; D[:,[0,-1]]=.3; D[:,:,[0,-1]]=.3
    v,t,_,_=clay.measure.marching_cubes(D,0,spacing=(step,)*3); return v+o,t[:,::-1]
def neighbours(n,t): e=np.r_[t[:,[0,1]],t[:,[1,2]],t[:,[2,0]]]; W=sparse.coo_matrix((np.ones(len(e)*2),(np.r_[e[:,0],e[:,1]],np.r_[e[:,1],e[:,0]])),(n,n)).tocsr(); W.data[:]=1; return sparse.diags(1/np.maximum(np.asarray(W.sum(1)).ravel(),1))@W
def normals(v,t): f=np.cross(v[t[:,1]]-v[t[:,0]],v[t[:,2]]-v[t[:,0]]); n=np.zeros_like(v); [np.add.at(n,t[:,i],f) for i in range(3)]; return unit(n)
# ------------------------------------------------------------------ skeleton
SH,EL,WR=A(.63,-.03,1.735),A(.985,-.075,1.265),A(1.165,.10,.835); HIP,KN,AN=A(.235,-.01,.955),A(.355,.055,.555),A(.395,-.05,.165); HD=A(0,.255,1.985)
B={'root':((0,0,.0),(0,0,.12),None),'hips':((0,-.02,.95),(0,-.01,1.10),'root'),'spine':((0,-.01,1.10),(0,-.03,1.30),'hips'),'chest':((0,-.03,1.30),(0,-.02,1.74),'spine'),'neck':((0,-.02,1.74),(0,.12,1.88),'chest'),'head':((0,.12,1.88),(0,.20,2.20),'neck'),'jaw':((0,.20,1.93),(0,.45,1.81),'head'),
   'beard1':((0,.45,1.80),(0,.47,1.64),'jaw'),'beard2':((0,.47,1.64),(0,.47,1.44),'beard1'),
   'clav.L':((.07,.02,1.80),tuple(SH),'chest'),'uarm.L':(tuple(SH),tuple(EL),'clav.L'),'farm.L':(tuple(EL),tuple(WR),'uarm.L'),'hand.L':(tuple(WR),(1.225,.160,.60),'farm.L'),
   'thigh.L':(tuple(HIP),tuple(KN),'hips'),'shin.L':(tuple(KN),tuple(AN),'thigh.L'),'foot.L':(tuple(AN),(.44,.19,.06),'shin.L')}
FING={}   # three thick fingers and a thumb: the joints
for i,(y,l,r) in enumerate(((.325,1.02,.0790),(.165,1.10,.0830),(.005,.98,.0770))):
    b=A(1.235,y,.590); FING[f'f{i+1}']=([b,b+A(.012,.012*(1-i),-.128)*l,b+A(-.018,.016*(1-i),-.232)*l,b+A(-.070,.016*(1-i),-.312)*l],[r*1.04,r,r*.95,r*.80])
FING['th']=([A(1.150,.260,.750),A(1.125,.405,.665),A(1.085,.480,.550),A(1.040,.490,.445)],[.098,.088,.083,.064])
TOE={f't{i+1}':([A(*b),A(*m),A(*e)],[r*1.05,r,r*.86]) for i,(b,m,e,r) in enumerate((((.345,.150,.085),(.325,.265,.074),(.318,.345,.058),.073),((.452,.165,.082),(.462,.285,.070),(.466,.362,.055),.068),((.548,.125,.075),(.585,.225,.063),(.604,.295,.050),.060)))}
for f,(p,_) in FING.items():
    for q in range(3): B[f'{f}{"abc"[q]}.L']=(tuple(p[q]),tuple(p[q+1]),'hand.L' if q==0 else f'{f}{"abc"[q-1]}.L')
for f,(p,_) in TOE.items():
    for q in range(2): B[f'{f}{"ab"[q]}.L']=(tuple(p[q]),tuple(p[q+1]),'foot.L' if q==0 else f'{f}a.L')
TREE=A(.50,-.10,1.900); NT=6; TH=.60
for i in range(NT): B[f'tree{i+1}']=(tuple(TREE+A(.03*(i/NT)**2,0,TH*i/NT)),tuple(TREE+A(.03*((i+1)/NT)**2,0,TH*(i+1)/NT)),'clav.L' if i==0 else f'tree{i}')
B['robin']=(tuple(HD+A(-.045,-.02,.20)),tuple(HD+A(-.045,-.02,.32)),'head')
B['lid.L']=(tuple(HD+A(.090,.138,.008)),tuple(HD+A(.090,.138,.058)),'head')
for b in [b for b in B if b.endswith('.L')]: h,t,p=B[b]; m=lambda v:(-v[0],v[1],v[2]); B[b[:-1]+'R']=(m(h),m(t),p[:-1]+'R' if p.endswith('.L') else p)
NAMES=list(B)
# ------------------------------------------------------------------ the body: a few heavy masses that run into each other. No muscles.
def body():
    M,O,R=belly,blob,rod; F=[O((0,.045,1.130),(.500,.455,.345),'spine',.06),O((0,-.010,.960),(.410,.340,.210),'hips',.12),O((0,-.020,1.480),(.480,.350,.350),'chest',.12),O((0,-.110,1.770),(.430,.280,.215),'chest',.12),O((0,.080,1.850),(.190,.190,.190),'neck',.08),M((.080,.000,1.840),(.560,-.030,1.760),.170,.130,(0,0,1),'clav.L',.09)]
    F+=[O((.640,-.030,1.670),(.255,.250,.245),'uarm.L',.09),R([tuple(SH),tuple((SH+EL)/2),tuple(EL)],[.200,.200,.190],'uarm.L',.06),R([tuple(EL),tuple(EL*.55+WR*.45),tuple(WR)],[.195,.220,.170],'farm.L',.07)]
    # hand: one thick paddle, three fingers and a thumb
    F+=[M((1.180,.115,.840),(1.230,.165,.555),.205,.120,(1,-.1,.2),'hand.L',.06,1.2),M((1.135,.215,.810),(1.120,.370,.680),.090,.086,(-1,.4,0),'hand.L',.04)]
    for i in range(3): F.append(O(FING[f'f{i+1}'][0][0]+A(.022,0,.012),(.074,.080,.074),'hand.L',.03))
    for f,(p,r) in FING.items():
        for q in range(3): bn=f'{f}{"abc"[q]}.L'; F.append(R([tuple(p[q]),tuple(p[q]*.45+p[q+1]*.55),tuple(p[q+1])],[r[q]*.96,r[q]*1.02,r[q+1]*(.94 if q<2 else 1.)],bn,.018))
    F+=[R([tuple(HIP),tuple(KN)],[.235,.205],'thigh.L',.08),R([tuple(KN),tuple(AN)],[.205,.165],'shin.L',.07)]
    F+=[O((.400,-.120,.085),(.110,.110,.095),'foot.L',.05),M((.390,-.080,.105),(.455,.190,.090),.150,.095,(0,.35,1),'foot.L',.05)]
    for f,(p,r) in TOE.items():
        for q in range(2): F.append(R([tuple(p[q]),tuple(p[q+1])],[r[q],r[q+1]],f'{f}{"ab"[q]}.L',.016))
    F.append(Form('foot.L',.012,A(-.1,-.4,-.3),A(.8,.6,.012),lambda p:p[...,2]-.004,True)); return F
def drifts(v):
    """how thick the snow lies: a mantle over the shoulders, sleeves down to the wrists, trousers down to the ankles, all with a ragged lower edge"""
    x=np.abs(v[:,0]); step_=lambda d,w:(lambda k:k*k*(3-2*k))(np.clip(d/w+.5,0,1)); rag=lambda a,n,s_:(lambda c:.5*np.abs(np.sin(a*n+1.7*noise(c*1.3,1,s_)))+.42*noise(c*3.1,1,s_+1))(np.stack([np.cos(a),np.sin(a),np.sign(v[:,0])*.4],1))
    def edge(a,b,at,deep,seed): u=(b-a)/np.linalg.norm(b-a); q=np.stack([x,v[:,1],v[:,2]],1)-a; t=(q@u)/np.linalg.norm(b-a); p=q-(q@u)[:,None]*u; an=np.arctan2(p[:,1],p[:,0]); return t,at+deep*rag(an,3.5,seed)
    o=np.zeros(len(v)); low=1.440+.05*np.cos(np.clip(x,0,.8)*3.5)
    o+=.062*step_(v[:,2]-(low-.17*rag(np.arctan2(v[:,0],v[:,1]),6,1)),.034)*step_(.80-x,.30)
    t,e=edge(EL,WR,.84,.17,2); o+=.052*step_((e-t),.055)*step_(t-.10,.55)*step_(x-.86,.16)
    t,e=edge(KN,AN,.62,.20,4); o+=.042*step_((e-t),.07)*step_(t+.10,.5)*(x<.80)*step_(.80-v[:,2],.2); return o
def face():
    """a grump, not a monster: round forms, big eyes, a nose like a snowball"""
    M,O,R=belly,blob,rod; h=lambda x,y,z:tuple(HD+A(x,y,z)); hd='head'; jw='jaw'; F=[O(h(0,-.035,.040),(.225,.215,.180),hd),R([h(.05,-.12,-.08),h(.09,-.24,-.20)],[.15,.17],hd,.05),O(h(0,.060,-.060),(.215,.165,.130),hd,.06)]
    F+=[O(h(.150,.110,-.070),(.092,.088,.074),hd,.030),O(h(.092,.186,.010),(.066,.050,.058),hd,.022,True)]                                                            # cheeks, eyes
    F+=[R([h(.030,.186,.074),h(.095,.196,.092),h(.160,.150,.092),h(.205,.075,.070)],[.034,.043,.038,.022],hd,.020),O(h(0,.232,-.040),(.062,.056,.052),hd,.016),O(h(.040,.205,-.052),(.030,.030,.026),hd,.014)]
    F+=[O(h(0,.060,-.160),(.200,.160,.085),jw,.035),O(h(0,.185,-.185),(.095,.050,.052),jw,.03),M(h(-.105,.205,-.118),h(.105,.205,-.118),.027,.085,(0,1,0),jw,.012,1.,0,True),R([h(0,.226,-.156),h(.070,.206,-.149),h(.120,.158,-.122)],[.0200,.0190,.013],jw,.012)]
    for x,y,z,l,w in((.030,.120,.190,.085,.050),(.085,.075,.190,.080,.052),(.135,.010,.165,.075,.050),(.050,.020,.215,.080,.056),(.100,-.060,.190,.085,.054),(.030,-.100,.200,.080,.056),(.180,-.060,.110,.070,.046)): F.append(R([h(x*.8,y*.8,z-.055),h(x,y+.006,z),h(x*1.12+.010,y+.016,z+l*.80),h(x*1.22+.030,y+.055,z+l*1.25)],[w,w*.95,w*.62,.006],hd,.016))   # a mop of snow
    return F
# ------------------------------------------------------------------ meshes and weights
LEG=.64; DROP=(1-LEG)*(.955-.165)
def squat(v):
    v=np.array(v,float); z=v[...,2]; l=(np.abs(v[...,0])<.80)&(z<.955); v[...,2]=np.where(l,np.where(z<.165,z+DROP,.955-(.955-z)*LEG),z); return v
def flip(v): return np.stack([v[:,0],-v[:,1],v[:,2]],1)
def build(name,v,t,m):
    me=bpy.data.meshes.new(name); me.vertices.add(len(v)); me.vertices.foreach_set('co',flip(v).astype('f').ravel()); t=np.asarray(t,'i'); me.loops.add(t.size); me.loops.foreach_set('vertex_index',t.ravel()); me.polygons.add(len(t)); me.polygons.foreach_set('loop_start',np.arange(0,t.size,t.shape[1],dtype='i')); me.polygons.foreach_set('loop_total',np.full(len(t),t.shape[1],'i')); me.update(); me.polygons.foreach_set('use_smooth',np.ones(len(t),bool)); o=link(bpy.data.objects.new(name,me)); o.data.materials.append(m); return o
def weights(forms,v,t,tau=.016,smooth=50):
    W=np.zeros((len(v),len(NAMES)),'f'); q=v.copy(); q[:,0]=np.abs(q[:,0]); L=v[:,0]>=0; E=np.full((len(v),len(NAMES)),9.,'f'); ix={b:i for i,b in enumerate(NAMES)}
    for f in forms:
        if f.cut: continue
        n=np.all((q>f.lo-.12)&(q<f.hi+.12),1); d=f.d(q[n]); a=ix[f.bone]; e=ix[f.bone[:-1]+'R'] if f.bone.endswith('.L') else a; w=np.where(n)[0]
        for side,c in((L[n],a),(~L[n],e)): E[w[side],c]=np.minimum(E[w[side],c],d[side])
    W=np.exp(-(E-E.min(1,keepdims=True))/tau); W[E>8]=0; W/=W.sum(1,keepdims=True); N_=neighbours(len(v),t)
    for _ in range(smooth): W=.5*W+.5*(N_@W)
    W[W<.01]=0; return W/W.sum(1,keepdims=True)
def bind(o,W,arm):
    """W: an array with a column for every bone, or one bone's name"""
    if isinstance(W,str): o.vertex_groups.new(name=W).add(range(len(o.data.vertices)),1.,'REPLACE')
    else:
        Q=np.rint(W*60).astype(int)
        for i in np.where(Q.any(0))[0]:
            g=o.vertex_groups.new(name=NAMES[i]); c=Q[:,i]; od=np.argsort(c); s=c[od]
            for l in range(1,61):
                a,b=np.searchsorted(s,l),np.searchsorted(s,l,'right')
                if b>a: g.add(od[a:b].tolist(),l/60,'REPLACE')
    m=o.modifiers.new('rig','ARMATURE'); m.object=arm; m.use_deform_preserve_volume=True; o.parent=arm; return o
def skeleton():
    a=bpy.data.armatures.new('golem'); o=link(bpy.data.objects.new('golem_rig',a)); bpy.context.view_layer.objects.active=o; bpy.ops.object.mode_set(mode='EDIT')
    for b,(h,t,p) in B.items(): h,t=squat(h),squat(t); e=a.edit_bones.new(b); e.head=(h[0],-h[1],h[2]); e.tail=(t[0],-t[1],t[2]); e.parent=a.edit_bones[p] if p else None
    bpy.ops.object.mode_set(mode='OBJECT'); [setattr(p,'rotation_mode','QUATERNION') for p in o.pose.bones];  o.location.z=-DROP; bpy.context.view_layer.update(); return o
# ------------------------------------------------------------------ snow and ice
def snow(crumb=False):
    """fresh and dull on top, packed in the open, old blue ice where the wind never comes"""
    m=mat('snow','#DCE6F3',rough=.8,sss=.22); nt=m.node_tree; n=nt.nodes; l=nt.links; b=n['Principled BSDF']; b.inputs['Subsurface Radius'].default_value=(.06,.11,.18); b.inputs['Subsurface Scale'].default_value=.22
    N_=lambda k,**v:(lambda q:([setattr(q,a,x) for a,x in v.items()],q)[1])(n.new('ShaderNode'+k)); 
    at=N_('Attribute',attribute_name='rest'); vec=at.outputs['Vector']   # grain stays on the skin when he moves
    if crumb: b.inputs['Base Color'].default_value=lin('#E6EDF7'); return m
    ao=N_('AmbientOcclusion',samples=6); ao.inputs['Distance'].default_value=.16; r1=N_('ValToRGB'); e=r1.color_ramp.elements; e[0].position,e[1].position=.30,.92; e[0].color=lin('#4F86C2'); e[1].color=lin('#DAE4F1'); q=e.new(.60); q.color=lin('#A3C0E2')
    big=N_('TexNoise'); big.inputs['Scale'].default_value=5.5; big.inputs['Detail'].default_value=7; big.inputs['Roughness'].default_value=.6; r2=N_('ValToRGB'); e=r2.color_ramp.elements; e[0].position,e[1].position=.36,.60; e[0].color=lin('#CADAEE'); e[1].color=(1,1,1,1); mx=N_('Mix',data_type='RGBA',blend_type='MULTIPLY'); mx.inputs[0].default_value=.75
    def tex(kind,scale,detail=4): t=N_(kind); t.inputs['Scale'].default_value=scale; ('Detail' in t.inputs) and setattr(t.inputs['Detail'],'default_value',detail); l.new(vec,t.inputs['Vector']); return t
    l.new(vec,big.inputs['Vector']); l.new(ao.outputs['AO'],r1.inputs[0]); l.new(big.outputs[0],r2.inputs[0]); l.new(r1.outputs[0],mx.inputs[6]); l.new(r2.outputs[0],mx.inputs[7]); l.new(mx.outputs[2],b.inputs['Base Color'])
    clods=tex('TexNoise',24,6); grain=tex('TexNoise',95,5); flakes=tex('TexVoronoi',210); prev=None
    for t,st,di in((clods,.55,.020),(grain,.60,.007),(flakes,.30,.003)):
        p=N_('Bump'); p.inputs['Strength'].default_value=st; p.inputs['Distance'].default_value=di; l.new(t.outputs[0],p.inputs['Height']); prev and l.new(prev.outputs[0],p.inputs['Normal']); prev=p
    l.new(prev.outputs[0],b.inputs['Normal'])
    wn=N_('TexWhiteNoise'); gt=N_('Math',operation='GREATER_THAN'); gt.inputs[1].default_value=.975; mr=N_('MapRange'); mr.inputs['To Min'].default_value=.80; mr.inputs['To Max'].default_value=.10; l.new(flakes.outputs['Position'],wn.inputs['Vector']); l.new(wn.outputs['Value'],gt.inputs[0]); l.new(gt.outputs[0],mr.inputs['Value']); l.new(mr.outputs[0],b.inputs['Roughness']); return m
def ice(name='ice',trans=.45):
    m=mat(name,None,rough=.10 if trans>.3 else .20,sss=.30,coat=.5 if trans>.3 else .25); b=m.node_tree.nodes['Principled BSDF']; b.inputs['Transmission Weight'].default_value=trans; b.inputs['IOR'].default_value=1.31; b.inputs['Subsurface Radius'].default_value=(.05,.12,.2); return bumpy(m,16,.30,.010)
def grade(o,fn,c0,c1):
    a,b=[np.array(lin(c)[:3]) for c in(c0,c1)]; paint(o,lambda x,y,z:(lambda k:a*(1-k)+b*k)(np.clip(fn(x,-y,z),0,1)[:,None]))
def keep_rest(o):
    n=len(o.data.vertices); v=np.empty(n*3,'f'); o.data.vertices.foreach_get('co',v); a=o.data.attributes.new('rest','FLOAT_VECTOR','POINT'); a.data.foreach_set('vector',v)
def crust(v,t,face=False):
    """real relief: wind-packed lumps, broken crust, and loose snow lying on everything that looks up"""
    n=normals(v,t); N_=neighbours(len(v),t)
    for _ in range(12): n=N_@n
    n=unit(n); k=.35 if face else 1.; lump=noise(v,4.5,0); cr=noise(v,15,1); fine=noise(v,42,2); d=k*(.0075*lump+.0036*cr+.0018*fine); lie=np.clip((n[:,2]-.45)/.4,0,1)*np.clip((v[:,2]-.55)/.4,0,1)*k; d+=lie*(.010+.007*np.clip(noise(v,9,3),-1,1.4)+.004*noise(v,55,4)); return v+n*d[:,None],n
def rubble(v,n,W,count,m,arm,seed=0):
    """crumbs of snow on his skin, most of them where it would lie"""
    r=np.random.default_rng(seed); p=.12+np.clip(n[:,2],0,1)**1.3+.25*(noise(v,6,3)>.5); i=r.choice(len(v),count,p=p/p.sum()); g=(1+5**.5)/2; I=unit(np.array([(-1,g,0),(1,g,0),(-1,-g,0),(1,-g,0),(0,-1,g),(0,1,g),(0,-1,-g),(0,1,-g),(g,0,-1),(g,0,1),(-g,0,-1),(-g,0,1)],float)); T_=np.array([(0,11,5),(0,5,1),(0,1,7),(0,7,10),(0,10,11),(1,5,9),(5,11,4),(11,10,2),(10,7,6),(7,1,8),(3,9,4),(3,4,2),(3,2,6),(3,6,8),(3,8,9),(4,9,5),(2,4,11),(6,2,10),(8,6,7),(9,8,1)])
    s=.0026+.0095*r.random(count)**4; V=v[i][:,None]+n[i][:,None]*(s*.25)[:,None,None]+I[None]*(s[:,None,None]*r.uniform(.65,1.25,(count,12,1))); o=build('crumbs',V.reshape(-1,3),(T_[None]+np.arange(count)[:,None,None]*12).reshape(-1,3),m); keep_rest(o); return bind(o,np.repeat(W[i],12,0),arm)
# ------------------------------------------------------------------ what grows on him
def beard(arm,m):
    """the melt of a hundred winters: a frozen mass under the jaw, breaking up into icicles of every length"""
    r=np.random.default_rng(5); h=lambda x,y,z:HD+A(x,y,z); F=[]
    jaw=lambda a:h(.205*math.sin(a),.035+.175*math.cos(a),-.205+.085*(1-math.cos(a)))
    F.append(rod([tuple(jaw(a)) for a in np.linspace(-1.55,1.55,11)],[.022,.026,.028,.030,.032,.033,.032,.030,.028,.026,.022],'jaw',.02))
    for ring,(cnt,out,ln,w) in enumerate(((11,-.030,.30,.0230),(13,.000,.350,.0225),(14,.024,.255,.0190),(15,.036,.150,.0145))):
        for q in range(cnt):
            a=(q/(cnt-1)-.5)*3.0+r.uniform(-.07,.07); c=max(0,math.cos(a)); L=ln*(.28+.80*c**1.6)*r.uniform(.72,1.15); p=jaw(a)+A(math.sin(a),math.cos(a),0)*out+A(0,0,-.012*ring); wx=r.uniform(-.012,.012); n=9; pts=[]; rs=[]
            for i in range(n): u=i/(n-1); pts.append(tuple(p+A(-math.sin(a)*.055*u*c+wx*math.sin(u*3.),.022*math.sin(u*2.2)-.010*u,-L*u))); rs.append(max(.0016,w*r.uniform(.92,1.10)*(1-u)**.72*(1+.13*math.sin(u*21+q*2.1))))
            F.append(rod(pts,rs,'beard1',.0065))
    for s_ in(-1,1):   # moustache: icicles that froze while the wind blew them aside
        for q,(z,l,w) in enumerate(((-.074,1.,.0175),(-.082,.80,.0150),(-.066,.74,.0150))): F.append(rod([tuple(h(s_*(x*l+.012),y,z-d*l)) for x,y,d in((0,.246,0),(.045,.248,.000),(.092,.226,.010),(.135,.196,.034),(.168,.165,.078),(.186,.150,.130))],[w*k for k in(.75,1.1,1.1,.9,.6,.12)],'head',.007))
    lo,hi=np.min([f.lo for f in F],0)-.03,np.max([f.hi for f in F],0)+.03; v,t=sculpt(F,lo,hi,.0042,False); n=normals(v,t); v=v+n*(.0016*noise(v,24,2))[:,None]; NB=neighbours(len(v),t); v=.4*v+.6*(NB@v); o=build('beard',v,t,m); grade(o,lambda x,y,z:(HD[2]-.14-z)/.20+.10*np.sin(x*70),'#EAF3FB','#4E9BD6')
    W=np.zeros((len(v),len(NAMES)),'f'); d=(HD[2]-.185-v[:,2])/.30; k=np.clip(d,0,1); k2=np.clip((k-.35)/.65,0,1); must=np.exp(-np.clip(np.min([np.where(True,f.d(v),9) for f in F[-6:]],0),0,1)/.006); W[:,NAMES.index('beard2')]=k2; k1=np.clip(k/.35,0,1)*(1-k2); W[:,NAMES.index('beard1')]=k1; W[:,NAMES.index('jaw')]=1-k1-k2; W*=(1-must)[:,None]; W[:,NAMES.index('head')]+=must; return bind(o,W,arm)
def teeth(arm):
    r=np.random.default_rng(2); T=mat('teeth',None,rough=.22,sss=.35,coat=.35); G=mat('gum','#2C4468',rough=.5,sss=.2); arc=lambda x:.226-3.0*x*x
    def tooth(x,z0,z1,w,up,bone,tusk=False):
        c=HD+A(x,arc(x)-(0 if up else .010),0); L=abs(z1-z0); tw=r.uniform(-7,7); sz=math.degrees(math.atan(6*x))*-1
        def f(p):
            q=p.copy(); u=np.clip((q[...,2]/L if up else -q[...,2]/L),0,1); wi=w*(1-.18*u) if not tusk else w*(1-.62*u**1.6); bx=0 if not tusk else np.sign(x)*.016*u*u; qx,qy=q[...,0]-bx,q[...,1]-(.022*u*u if tusk else .003*u); d=np.sqrt((qx/wi)**2+(qy/(wi*.72))**2)
            side=(d**1.0-1)*w*.7 if tusk else (((np.abs(qx/wi)**3+np.abs(qy/(wi*.70))**3)**(1/3))-1)*w*.7; cap_=np.abs(q[...,2]-(L/2 if up else -L/2))-L/2; m_=.006; h_=np.clip(.5+.5*(side-cap_)/m_,0,1); return cap_*(1-h_)+side*h_+m_*h_*(1-h_)+.0009*noise(p+x*9,55,3)
        g=turned(f,(c[0],c[1],HD[2]+z0),(r.uniform(-4,4),tw*.6,-sz)); m=max(L,w)+.035; o=clayform('tooth',g,(c[0]-m,c[1]-m,HD[2]+min(z0,z1)-.02),(c[0]+m,c[1]+m,HD[2]+max(z0,z1)+.02),T,.0030,1); base=HD[2]+z0; grade(o,lambda x_,y,z:np.abs(z-base)/L*1.5+.15*noise(np.stack([x_,y,z],1),40,2),'#8FAFC8','#F4F6F0'); bind(o,bone,arm)
    for x in(-.048,-.016,.016,.048): tooth(x,-.156,-.112+r.uniform(-.005,.003),.0160,True,'jaw')
    for s_ in(-1,1): tooth(s_*.082,-.158,-.062+.010*(s_<0),.0215,True,'jaw',True)
    for z,bn in((-.156,'jaw'),): bind(clayform('gums',lambda p,z=z:limb(p,[(x,arc(x)+HD[1]-.012,HD[2]+z) for x in np.linspace(-.09,.09,9)],[.014]*9,.01),tuple(HD+A(-.16,.10,z-.03)),tuple(HD+A(.16,.23,z+.03)),G,.005,1),bn,arm)
def crystals(arm,m):
    import bmesh; r=np.random.default_rng(4)
    def shard(at,d,l,w,bone):
        d=unit(np.array([d[0],-d[1],d[2]],float)); u=unit(np.cross(d,[.3,.9,.2])); v=np.cross(d,u); at=np.array([at[0],-at[1],at[2]],float)-d*.05; bm=bmesh.new(); k=[r.uniform(.72,1.25) for _ in range(6)]; ph=r.uniform(0,1)
        for t,c in((-.05,.80),(.50+r.uniform(-.06,.06),1.),(.78,.66)): [bm.verts.new(Vector(at+d*l*(t+(r.uniform(-.05,.05) if c<.7 else 0))+(u*math.cos(q*math.pi/3+ph)+v*math.sin(q*math.pi/3+ph))*w*c*k[q])) for q in range(6)]
        bm.verts.new(Vector(at+d*l+u*w*r.uniform(-.3,.3))); bmesh.ops.convex_hull(bm,input=bm.verts); me=bpy.data.meshes.new('shard'); bm.to_mesh(me); bm.free(); o=link(bpy.data.objects.new('shard',me)); z=o.modifiers.new('b','BEVEL'); z.width=w*.07; z.segments=2; z=o.modifiers.new('n','WEIGHTED_NORMAL'); z=o.modifiers.new('s','SUBSURF'); z.subdivision_type='SIMPLE'; z.levels=z.render_levels=2; o=to_mesh(o); o.data.materials.append(m); grade(o,lambda x,y,z_:((np.stack([x,-y,z_],1)-at)@d)/l*1.15,'#F2F8FD','#4A9BDA'); bind(o,bone,arm)
    for x,y,z,dx,dy,dz,l,w in((-.42,-.09,1.87,-.18,-.10,1,.47,.060),(-.35,-.15,1.88,.10,-.25,1,.33,.050),(-.50,-.13,1.85,-.45,-.15,1,.36,.050),(-.47,-.02,1.86,-.35,.22,1,.25,.040),(-.37,-.03,1.88,.02,.25,1,.20,.034),(-.56,-.09,1.83,-.75,-.05,1,.22,.036),(-.42,-.21,1.83,-.2,-.7,1,.27,.042),(-.30,-.10,1.90,.25,-.05,1,.20,.032)): shard((x,y,z),(dx,dy,dz),l,w,'clav.R')
    for s_ in(-1,1):   # out of the forearms, growing backwards like a cock's spur
        for x,y,z,dz,l,w in((1.170,-.180,1.17,.75,.27,.047),(1.225,-.130,1.09,.55,.21,.040),(1.255,-.070,1.01,.45,.155,.032)): shard((s_*x,y,z),(s_*.75,-.75,dz),l*r.uniform(.85,1.15),w,'farm.'+('L' if s_>0 else 'R'))
def nails(arm,m):
    for f,(p,r) in list(FING.items())+list(TOE.items()):
        a,b=p[-2],p[-1]; d=unit(b-a); foot=f in TOE; out=A(0,.25,1) if foot else (A(1,0,-.1) if f!='th' else A(.75,.65,0)); out=unit(out-d*(out@d)); R_=r[-1]; side=np.cross(d,out); c=b+out*R_*.62+d*R_*.35
        def g(q,c=c,d=d,out=out,side=side,R_=R_): q=q-c; u,v,w=q@d,q@side,q@out; w=w+.55*v*v/R_+.30*u*u/R_*(u>0); s_=((np.abs(u/(R_*.78))**2.6+np.abs(v/(R_*.68))**2.6)**(1/2.6)-1)*R_*.6; return np.maximum(s_,np.abs(w)-R_*.17)-.003
        v,t=clay.mesh(g,c-R_*1.35,c+R_*1.35,.0045)
        for s_,sd in((1,'L'),(-1,'R')): w=squat(v*A(s_,1,1)); o=build('nail',w,t if s_>0 else t[:,::-1],m); grade(o,lambda x,y,z:((np.stack([np.abs(x),y,z],1)-c)@d)/R_*.8+.45,'#DCEBF7','#5BA3DB'); bind(o,f'{f}{"b" if foot else "c"}.{sd}',arm)
def fir(arm,snowm):
    """a young fir, branch by branch; it bends on six bones"""
    r=np.random.default_rng(7); GR=mat('needles',None,rough=.55,sss=.1); BK=worn('bark','#4E3423','#86654A',rough=.9,scale=16,bump=.9,fine=40); V,T_,C,BR,SN=[],[],[],[],[]; axis=lambda k:TREE+A(.03*k*k,0,TH*k); c0,c1,c2=[np.array(lin(c)[:3]) for c in('#0F3324','#1F5A3A','#5C9A5A')]
    def needle(o,d,l,w,c):
        d=unit(d); u=unit(np.cross(d,A(.2,.3,.9))); v=np.cross(d,u); i=len(V); V.extend([o+u*w,o-u*w*.5+v*w*.86,o-u*w*.5-v*w*.86,o+d*l]); T_.extend([(i,i+1,i+3),(i+1,i+2,i+3),(i+2,i,i+3)]); C.extend([c]*4)
    levels=np.r_[np.linspace(.10,.91,15)]
    for li,k in enumerate(levels):
        n=int(round(9-4*k)); L0=.265*(1-k)**.80+.040
        for q in range(n):
            a=(q+r.uniform(-.18,.18))*2*math.pi/n+li*1.13; dv=A(math.cos(a),math.sin(a),0); o=axis(k); L=L0*r.uniform(.82,1.12); lift=.55*k-.10; path=lambda u,o=o,dv=dv,L=L,lift=lift:o+dv*L*u+A(0,0,L*(lift*u-.42*u*u+.26*u**4)); BR.append(([tuple(path(u)) for u in np.linspace(0,1,6)],.0062*(1-k*.6))); sd=np.cross(dv,A(0,0,1)); m=int(620*L/.25)+70
            for _ in range(m): u=r.random()**.75; o_=path(u); t=path(min(1,u+.03))-path(u-.03 if u>.03 else 0); t=unit(t); side=r.choice((-1,1)); w=t*.75+sd*side*r.uniform(.5,1.15)+A(0,0,1)*r.uniform(-.10,.55); needle(o_,w,.036*r.uniform(.7,1.2)*(1-.25*u),.0021,c0+(c1-c0)*r.random()+(c2-c1)*max(0,u-.55)*1.6*r.random())
            if r.random()<.74:
                for u in np.linspace(.35,.92,4): p=path(u); s_=.017*(1-.45*k)*r.uniform(.7,1.25); SN.append((p+A(0,0,.008),(s_*1.35,s_*1.35,s_*.62)))
    for k in np.linspace(.84,1.,60): needle(axis(k),A(r.normal(),r.normal(),1.3),.032*r.uniform(.6,1),.0016,c1)
    V=np.array(V); zk=lambda v:np.clip((v[:,2]-TREE[2])/TH,0,.9999)
    def W(v): w=np.zeros((len(v),len(NAMES)),'f'); k=zk(v)*NT-.5; i=np.floor(k).astype(int); f=k-i; ix=np.array([NAMES.index(f'tree{j+1}') for j in range(NT)]); a=np.arange(len(v)); w[a,ix[np.clip(i,0,NT-1)]]+=1-f; w[a,ix[np.clip(i+1,0,NT-1)]]+=f; return w
    o=build('needles',V,T_,GR); at=o.data.color_attributes.new('Col','FLOAT_COLOR','POINT'); at.data.foreach_set('color',np.c_[np.array(C),np.ones(len(C))].astype('f').ravel()); bind(o,W(V),arm)
    F=[rod([tuple(axis(k)) for k in np.r_[-.12,np.linspace(0,1,8)]],[.034,.026,.023,.020,.017,.014,.010,.006,.003],'x',.01)]+[rod(p,list(np.linspace(w,.0022,6)),'x',.006) for p,w in BR]; v,t=sculpt(F,V.min(0)-.05,V.max(0)+.05,.0045,False); bind(build('wood',v,t,BK),W(v),arm)
    F=[blob(c,s_,'x',.010) for c,s_ in SN]+[blob(TREE+A(0,0,.012),(.075,.070,.030),'x',.02)]; v,t=sculpt(F,V.min(0)-.05,V.max(0)+.05,.0046,False); v=v+normals(v,t)*(.0022*noise(v,48,2)+.0016*noise(v,90,3))[:,None]; o=build('lying',v,t,snowm); keep_rest(o); bind(o,W(v),arm)
def robin(arm):
    R=HD+A(-.045,-.020,.305); BR=mat('robin',None,rough=.85,sss=.05); BK=mat('leg','#4A3323',rough=.7,sss=0); parts=[]
    rb=clayform('robin',lambda p:join(join(ell(p-R,(0,0,0),(.056,.068,.053)),ell(p-R,(.003,.030,.053),(.040,.040,.038)),.024),limb(p-R,[(0,-.048,.0),(-.008,-.112,.024),(-.010,-.152,.036)],[.024,.0145,.011],.016),.016),tuple(R-A(.10,.20,.09)),tuple(R+A(.10,.12,.12)),BR,.0045); parts.append(rb); c1,c2,c3=[np.array(lin(c)[:3]) for c in('#6B4A30','#E2581E','#F3EADB')]
    def rc(x,y,z): u=np.stack([x-R[0],-y-R[1],z-R[2]],1)/.8; red=((u[:,0]/.050)**2+((u[:,2]-.040)/.058)**2<1)&(u[:,1]>.03); wh=(u[:,2]<-.012)&(u[:,1]>-.03); return np.where(red[:,None],c2,np.where(wh[:,None],c3,c1))
    paint(rb,rc); reg=lambda k:(lambda Q:np.linalg.norm(rc(Q[:,0],Q[:,1],Q[:,2])-k,axis=1)<1e-6)
    for nm,c,h_ in(('r1',c1,'#6B4A30'),('r2',c2,'#EE6424'),('r3',c3,'#F3EADB')): parts.append(fuzz(nm,rb,h_,reg(c),.016,6000,comb=(0,.4,-1),lift=.25,clump=.35,clump_n=500,radius=.0013,seed=7))
    for q in(-1,1): parts+=[ball('reye',(R[0]+.003+q*.024,-(R[1]+.062),R[2]+.062),(.0085,)*3,DK),tube('leg',[(R[0]+q*.019,-R[1]-.008,R[2]-.04),(R[0]+q*.021,-R[1]-.016,R[2]-.105)],[.004,.004],BK)]
    parts.append(tube('rbeak',[(R[0]+.003,-(R[1]+.066),R[2]+.051),(R[0]+.003,-(R[1]+.095),R[2]+.048)],[.009,.0018],DK)); on_bone(parts,'robin',arm)
def on_bone(objs,bone,arm):
    bpy.context.view_layer.update()
    for o in objs: w=arm.matrix_world@o.matrix_world; o.parent=arm; o.parent_type='BONE'; o.parent_bone=bone; bpy.context.view_layer.update(); o.matrix_world=w
# ------------------------------------------------------------------ him
def golem():
    arm=skeleton(); SNOW=snow() if not CLAY else mat('clay','#9FB2CC',rough=.6,sss=0); ICE=ice(); CR=snow(True); F=body(); v,t=sculpt(F,(0,-.52,0),(1.72,.80,2.22),STEP); N_=neighbours(len(v),t)
    for _ in range(2): v=.5*v+.5*(N_@v)
    W=weights(F,v,t,.030,110); d=drifts(v); N_=neighbours(len(v),t); n=normals(v,t)
    for _ in range(10): n=N_@n
    v,n=crust(squat(v+unit(n)*d[:,None]),t); global arm_skin; ar=np.array([b[:4] in('uarm','farm','hand') or b[0]=='f' and b[1]in'123' or b[:2]=='th' and b[2]in'abc' for b in NAMES]); own=np.where(W[:,ar].sum(1)<.25)[0][::60]; arm_skin=(flip(v)[own],W[own]);   # what he stands or lies on: all but his arms
    o=build('body',v,t,SNOW); keep_rest(o); bind(o,W,arm); K_=1 if not CLAY else 0
    if K_: rubble(v,n,W,9000,CR,arm)
    G=face(); hv,ht=sculpt(G,(0,HD[1]-.42,HD[2]-.42),(.34,HD[1]+.32,HD[2]+.32),.0046); hv=hv*.5+.5*(neighbours(len(hv),ht)@hv); hW=weights(G,hv,ht,.010,14); hv,hn=crust(hv,ht,True); o=build('face',hv,ht,SNOW); keep_rest(o); bind(o,hW,arm)
    if K_: rubble(*(lambda u:(hv[u],hn[u],hW[u]))(hv[:,2]>HD[2]+.09),260,CR,arm,3)
    LID=snow(True)
    for s_ in(-1,1):   # wet dark eyes with ice in them, half under soft lids
        c=HD+A(s_*.090,.138,.008); e=eyeball((c[0],-c[1],c[2]),.056,(s_*.10,-1,.02),'#46B4EC',.60); sh=mat('shine','#FFFFFF',sss=0,rough=.1); b=sh.node_tree.nodes['Principled BSDF']; b.inputs['Emission Color'].default_value=(1,1,1,1); b.inputs['Emission Strength'].default_value=1.
        n=A(-s_*.05,-.12,1.); n/=np.linalg.norm(n); lid=clayform('lid',lambda p,c=c,n=n:np.maximum(np.abs(np.linalg.norm(p-c,axis=-1)-.0605)-.0065,.020-(p-c)@n)-.002,tuple(c-.085),tuple(c+.085),LID,.0040,3); keep_rest(lid)
        on_bone([lid],'lid.'+('L' if s_>0 else 'R'),arm); on_bone([e,ball('hl',(c[0]-.018,-c[1]-.0510,c[2]+.010),(.0110,.005,.0120),sh),ball('hl2',(c[0]+.016,-c[1]-.0525,c[2]-.018),(.0050,.003,.0050),sh)],'head',arm)
    beard(arm,ice('frozen',.0)); teeth(arm); crystals(arm,ICE); nails(arm,ICE); fir(arm,SNOW); robin(arm); return arm
# ------------------------------------------------------------------ posing: degrees about the axes of the room, on top of the parent. x+ = lean forward, y- = lift his left arm sideways
def turn(arm,b,x=0,y=0,z=0):
    p=arm.pose.bones[b]; R=p.bone.matrix_local.to_3x3(); p.rotation_quaternion=(R.inverted()@rot(x,y,z).to_3x3()@R).to_quaternion()
def both(arm,b,x=0,y=0,z=0): turn(arm,b+'.L',x,y,z); turn(arm,b+'.R',x,-y,-z)
def fist(arm,s,k):
    """k: 0 open .. 1 clenched; or one for each finger and the thumb"""
    q=1 if s=='L' else -1; ks=np.broadcast_to(np.atleast_1d(k),4); k=float(ks[3])
    for f,g in zip(('f1','f2','f3'),ks): [turn(arm,f'{f}{j}.{s}',0,q*a*float(g),0) for j,a in(('a',66),('b',80),('c',84))]
    T_=Matrix.Identity(3); path=[A(1.150,.270,.750),A(1.030,.395,.625),A(.965,.290,.520),A(.960,.150,.490)]   # the thumb lies across the fingers
    for j,(a0,a1,b0,b1) in enumerate(zip(FING['th'][0],FING['th'][0][1:],path,path[1:])):
        u,w=[Vector((v[0]*q,-v[1],v[2])).normalized() for v in(a1-a0,b1-b0)]; R=u.rotation_difference(w).to_matrix(); L_=T_.inverted()@R; T_=R; p=arm.pose.bones[f'th{"abc"[j]}.{s}']; M_=p.bone.matrix_local.to_3x3(); p.rotation_quaternion=Matrix.Identity(3).to_quaternion().slerp((M_.inverted()@L_@M_).to_quaternion(),k)
def hero(arm):
    turn(arm,'spine',5); turn(arm,'chest',6,0,0); turn(arm,'neck',-3); turn(arm,'head',-5,0,-4); both(arm,'clav',0,3,0); turn(arm,'uarm.L',-6,-2,0); turn(arm,'uarm.R',4,6,0); turn(arm,'farm.L',-16,6,0); turn(arm,'farm.R',-20,-6,0); fist(arm,'L',1.); fist(arm,'R',1.)
# ------------------------------------------------------------------ moving. A clip says for every frame how he stands and where he is; springs do the rest
FPS=24
STAND={'hips@':(0,0,0),'hips':(0,0,0),'spine':(5,0,0),'chest':(6,0,0),'neck':(-3,0,0),'head':(-5,0,-4),'jaw':(0,0,0),'clav':(0,3,0),'uarm.L':(-6,-2,0),'uarm.R':(4,6,0),'farm.L':(-16,6,0),'farm.R':(-20,-6,0),'hand':(0,0,0),'lid':(0,0,0),'fist.L':(1,)*4,'fist.R':(1,)*4}
def sides(p):
    """a pose for `uarm` counts for both arms, mirrored"""
    o={}
    for b,v in p.items():
        if b+'.L' in B: o.setdefault(b+'.L',v); o.setdefault(b+'.R',(v[0],-v[1],-v[2]))
        else: o[b]=v
    return o
def tracks(*keys):
    """poses with their frame; each adds to the one before"""
    from scipy.interpolate import PchipInterpolator as C; now={}; K_=[]
    for f,p in keys: now={**now,**sides(p)}; K_.append((f,now))
    t=[f for f,_ in K_]; c={b:C(t,np.array([p.get(b,K_[0][1].get(b,np.zeros(len(v)))) for _,p in K_],float)) for b,v in now.items()}; return lambda f:{b:q(np.clip(f,t[0],t[-1])) for b,q in c.items()}
def bump(t,at,w): return max(0.,1-abs(t-at)/w)
def ss(x,a,b): k=min(1,max(0,(x-a)/(b-a))); return k*k*(3-2*k)
def grump():
    """he breathes, and it is your fault"""
    n=48; base=sides(STAND); w=lambda t,ph=0,k=1:math.sin(2*math.pi*(k*t/n-ph)); tap=lambda t,i:max(0,math.sin(2*math.pi*((t-i*2.2)/8)))**2*ss(t,4,8)*(1-ss(t,26,30)); squeeze=lambda t:ss(t,30,35)*(1-ss(t,42,48))
    def f(t):
        a=w(t,.05); p={b:np.array(v,float) for b,v in base.items()}; add=lambda b,x=0,y=0,z=0:p.__setitem__(b,p[b]+A(x,y,z))
        p['hips@']=A(0,0,.012*a); add('spine',-1.6*a); add('chest',-3.0*a); add('neck',1.2*w(t,.10)); add('head',2.6*w(t,.14)+3.*squeeze(t),1.6*w(t,.3),3.*w(t,.22)); add('jaw',2.6*max(0,-w(t,.02)))
        for s_,q in(('L',1),('R',-1)): add('clav.'+s_,0,-q*4.5*w(t,.08)); add('uarm.'+s_,-2.*w(t,.12),-q*3.*w(t,.10)); add('farm.'+s_,3.*w(t,.18)-7*squeeze(t)*(s_=='R'))
        p['fist.L']=A(*[.80-.42*tap(t,i) for i in range(3)],.75); p['fist.R']=np.full(4,.72+.28*squeeze(t)); blink=max(bump(t,15,2.6),.0); p['lid.L']=p['lid.R']=A(64*blink+5*squeeze(t),0,0); return p
    hop_=lambda t:max(0.,1.45*(t-20)/FPS-4.9*((t-20)/FPS)**2)*(t>20)
    return dict(n=n,loop=True,pose=f,where=lambda t:(0,0,0,0,0),robin=lambda t:((0,0,hop_(t)),30*ss(t,20,26)-30*ss(t,40,47)),scale=.84,at=(-.10,0))
def topple():
    """shoved in the chest from the left: he turns to see who, rows with his arms, loses the argument with his feet"""
    n=64; hit=12; FL={'fist.L':(.15,)*4,'fist.R':(.15,)*4}
    p=tracks((0,STAND),(3,{}),(6,{'hips@':(0,.05,-.02),'spine':(-10,0,0),'chest':(-12,0,-6),'neck':(12,0,0),'head':(16,0,8),'jaw':(10,0,0),'lid':(-8,0,0),'uarm.L':(-46,-34,0),'uarm.R':(-50,34,0),'farm.L':(-34,0,0),'farm.R':(-34,0,0),**FL}),
      (10,{'hips@':(0,0,-.05),'spine':(8,0,0),'chest':(10,0,4),'neck':(0,0,0),'head':(-4,0,0),'uarm.L':(-130,-46,0),'uarm.R':(-40,48,0),'thigh.R':(-34,0,0),'shin.R':(38,0,0)}),(14,{'spine':(12,0,0),'chest':(14,0,-4),'uarm.L':(-215,-46,0),'uarm.R':(-135,48,0),'thigh.R':(-6,0,0),'shin.R':(8,0,0),'thigh.L':(0,0,0),'shin.L':(0,0,0)}),
      (18,{'spine':(4,0,0),'chest':(4,0,4),'head':(10,0,0),'uarm.L':(-300,-46,0),'uarm.R':(-225,46,0),'thigh.L':(-30,0,0),'shin.L':(30,0,0)}),(23,{'hips':(0,0,0),'spine':(-6,0,0),'chest':(-8,0,0),'neck':(16,0,0),'head':(20,0,0),'jaw':(16,0,0),'uarm.L':(-400,-58,0),'uarm.R':(-320,58,0),'farm':(-22,0,0),'thigh.L':(-52,0,0),'thigh.R':(-40,0,0),'shin.L':(34,0,0),'shin.R':(20,0,0)}),
      (28,{'spine':(6,0,0),'chest':(8,0,0),'neck':(12,0,0),'head':(10,0,0),'uarm.L':(-398,-62,0),'uarm.R':(-322,62,0),'farm':(-14,0,0),'thigh.L':(-78,0,0),'thigh.R':(-70,0,0),'shin.L':(52,0,0),'shin.R':(40,0,0),'lid':(60,0,0)}),(33,{'spine':(0,0,0),'chest':(0,0,0),'neck':(2,0,0),'head':(-2,0,0),'uarm.L':(-368,-44,0),'uarm.R':(-352,44,0),'thigh.L':(-46,0,0),'thigh.R':(-58,0,0),'shin.L':(64,0,0),'shin.R':(34,0,0),'jaw':(6,0,0)}),
      (40,{'thigh.L':(-30,0,0),'thigh.R':(-20,0,0),'shin.L':(44,0,0),'shin.R':(24,0,0),'head':(16,0,40),'neck':(12,0,16),'uarm.L':(-366,-38,0),'uarm.R':(-356,38,0),'farm':(-26,0,0),'lid':(18,0,0),'fist.L':(.45,)*4,'fist.R':(.35,)*4}),(46,{'head':(20,0,46),'thigh.L':(-34,0,0),'shin.L':(50,0,0),'lid':(26,0,0)}),(52,{}))
    from scipy.interpolate import PchipInterpolator as C; T_=lambda *k:C([a for a,_ in k],[b for _,b in k])
    x=T_((0,-.42),(3,-.42),(6,-.36),(10,-.26),(14,-.16),(18,-.12),(22,-.16),(28,-.40),(33,-.31),(40,-.26),(52,-.25)); yaw=T_((0,0),(3,0),(8,-26),(14,-44),(20,-56),(28,-62),(40,-58),(52,-58)); tip=T_((0,0),(3,0),(6,8),(10,11),(14,3),(18,9),(21,24),(24,50),(28,90),(31,84),(34,90),(37,88),(40,90),(52,90)); roll=T_((0,0),(28,0),(33,-7),(39,5),(45,-1.5),(50,0),(52,0))
    bird=lambda t:((0,0,0),0) if t<5 else (lambda u:((-.35*u-.5*u*u,.10*u,1.5*u+.55*u*u+.05*math.sin(u*40)),-70*min(1,u*3)))((t-5)/FPS)
    def f(t):   # until frame 15 he only breathes and wonders
        q=p(t-hit); a=math.sin(t*.26)*(1-ss(t,13,17)); q['chest']=q['chest']-A(2.4*a,0,0); q['head']=q['head']+A(1.6*a,0,9*ss(t,5,11)*(1-ss(t,14,18))); q['lid.L']=q['lid.L']+A(64*bump(t,6,2.6),0,0); q['lid.R']=q['lid.R']+A(64*bump(t,6,2.6),0,0); return q
    return dict(n=n,loop=False,pose=f,where=lambda t:(*(float(c(max(0,t-hit))) for c in(x,yaw,tip,roll)),1.),robin=lambda t:bird(t-hit),scale=.66,at=(0,0))
CLIPS={'grump':grump,'topple':topple}
def plant(arm):
    """feet that stay where they are, whatever the hips do"""
    for s_ in'LR':
        p=arm.pose.bones; f=p['foot.'+s_]; e=link(bpy.data.objects.new('sole.'+s_,None)); e.matrix_world=arm.matrix_world@f.bone.matrix_local; c=p['shin.'+s_].constraints.new('IK'); c.target=e; c.chain_count=2; c=f.constraints.new('COPY_ROTATION'); c.target=e
def strike(arm,p):
    for b,v in p.items():
        if b[:4]=='fist': fist(arm,b[-1],v)
        elif b=='hips@': q=arm.pose.bones['hips']; q.location=q.bone.matrix_local.to_3x3().inverted()@Vector(v)
        else: turn(arm,b,*v)
def aim(arm,chain,pts):
    """turns a chain of bones so that it runs through pts (rest space)"""
    T_=Matrix.Identity(3)
    for b,a,c in zip(chain,pts,pts[1:]): p=arm.pose.bones[b]; M_=p.bone.matrix_local.to_3x3(); u=(p.bone.tail_local-p.bone.head_local).normalized(); R=u.rotation_difference(Vector(c-a).normalized()).to_matrix(); L_=T_.inverted()@R; T_=R; p.rotation_quaternion=(M_.inverted()@L_@M_).to_quaternion()
def spring(mats,parent,chain,arm,hz,damp,most,sub=12):
    """what every joint of a chain does when its parent is thrown about: a mass on a spring for each, softer towards the tip"""
    J=[np.array(arm.pose.bones[chain[0]].bone.head_local)]+[np.array(arm.pose.bones[b].bone.tail_local) for b in chain]; Q=np.linalg.inv(np.array(arm.pose.bones[parent].bone.matrix_local)); n=len(mats); t=np.arange(n)/FPS; RM=[m@Q for m in mats]; out=[[J[0].copy()] for _ in range(n)]
    for i,j in enumerate(J[1:],1):
        k=i/len(chain); w=2*math.pi*(hz[0]+(hz[1]-hz[0])*k); acc=CubicSpline(t,np.array([(m@np.r_[j,1])[:3] for m in RM]),bc_type='clamped')
        o=np.zeros(3); v=np.zeros(3); dt=1/FPS/sub; lim=most*k**1.25
        for f in range(n):
            x=o/ max(lim,1e-6); l=np.linalg.norm(x); y=o*(math.tanh(l)/l if l>1e-6 else 1); out[f].append(j+np.linalg.inv(RM[f][:3,:3])@y)
            for q in range(sub): a=-w*w*o-2*damp*w*v-acc(min(t[-1],t[f]+q*dt),2)*k**.6*.65; v=v+a*dt; o=o+v*dt
    return out
def put(arm,c,t):
    """where he is: x, turned, tipped onto his back, rolled; then down until he touches the snow"""
    x,yaw,tip,roll,lie=c['where'](t); k=c['scale']; M=Matrix.Translation((c['at'][0]+x,c['at'][1],0))@rot(z=yaw)@rot(x=-tip)@rot(z=roll)@Matrix.Scale(k,4)@Matrix.Translation((0,0,-DROP)); arm.matrix_world=M
    if lie:
        bpy.context.view_layer.update(); V,W=arm_skin; R_=[np.array(p.matrix@p.bone.matrix_local.inverted()) for p in (arm.pose.bones[b] for b in NAMES)]; q=np.einsum('nb,bij,nj->ni',W,np.array(R_)[:,:3,:4],np.c_[V,np.ones(len(V))]); z=(q@np.array(M)[:3,:3].T+np.array(M)[:3,3]); arm.matrix_world=Matrix.Translation((0,0,-z[:,2].min()-.012))@M
    bpy.context.view_layer.update()
def lifted(arm,parent,pts):
    """nothing that hangs on him goes into the ground"""
    b=arm.pose.bones[parent]; M=np.array(arm.matrix_world@b.matrix@b.bone.matrix_local.inverted()); I=np.linalg.inv(M); o=[pts[0]]
    for i,p in enumerate(pts[1:],1): q=M@np.r_[p,1]; q[2]=max(q[2],.17-.02*i); o.append((I@q)[:3])
    return o
def film(arm,name,out):
    c=CLIPS[name](); n=c['n']; ms=[m for o in bpy.data.objects for m in o.modifiers if m.type=='ARMATURE']; quiet=lambda v:[setattr(m,'show_viewport',v) for m in ms]; quiet(False)
    arm.matrix_world=Matrix.Translation((*c['at'],0))@Matrix.Scale(c['scale'],4)@Matrix.Translation((0,0,-DROP)); bpy.context.view_layer.update(); c['loop'] and plant(arm); P1=[]
    for f in range(n+1): strike(arm,c['pose'](f)); put(arm,c,f); P1.append({b:np.array(arm.matrix_world@arm.pose.bones[b].matrix) for b in('clav.L','jaw')})
    m0=0
    if c['loop']: P1=P1[:n]*3+P1[:1]; m0=2*n   # the springs are at home in the loop by the third time round
    tree=[f'tree{i+1}' for i in range(NT)]; S1=spring([p['clav.L'] for p in P1],'clav.L',tree,arm,(3.4,2.1),.12,.36); S2=spring([p['jaw'] for p in P1],'jaw',['beard1','beard2'],arm,(5.0,3.2),.20,.09); os.makedirs(out,exist_ok=True)
    for f in ([int(x) for x in os.environ['FRAMES'].split(',')] if 'FRAMES' in os.environ else range(n)):
        if os.path.exists(f'{out}/{f:03d}.png'): continue
        quiet(False); strike(arm,c['pose'](f)); put(arm,c,f); aim(arm,tree,lifted(arm,'clav.L',S1[m0+f])); aim(arm,['beard1','beard2'],S2[m0+f]); v,z=c['robin'](f); p=arm.pose.bones['robin']; turn(arm,'robin',0,0,z); I=(arm.matrix_world@arm.pose.bones['head'].matrix@arm.pose.bones['head'].bone.matrix_local.inverted()).to_3x3().inverted(); p.location=p.bone.matrix_local.to_3x3().inverted()@(I@Vector(v)); quiet(True); bpy.context.view_layer.update(); render(f'{out}/{f:03d}.png',bg='#9AD4FF')
def look(y): o=cam.location; a=math.radians(y); d=math.hypot(o.x,o.y); cam.location=(math.sin(a)*d,-math.cos(a)*d,o.z); cam.rotation_euler=(T0-cam.location).to_track_quat('-Z','Y').to_euler()
if __name__=='__main__':
    arm=golem(); P0=env('POSE','hero'); P0=='hero' and hero(arm); bpy.context.view_layer.update()
    key=bpy.data.objects['key'].data; key.energy*=1.12; bpy.data.objects['fill'].data.energy*=.55; sc.world.node_tree.nodes['Background'].inputs[1].default_value=.34; T0=Vector((env('AIMX',0.),-env('AIMY',0.),T0.z)); cam.location.z=env('CAMZ',1.5)
    cam.data.clip_start=env('CLIPN',.1)
    if 'CLIP' in os.environ: cam.data.lens=97; T0=Vector((.02,0,1.47)); look(-4.); film(arm,os.environ['CLIP'],env('OUT','out')); sys.exit()
    if 'SAVE' in os.environ: bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(os.environ['SAVE'])); sys.exit()
    for y in str(env('YAWS','-4')).split(','):   # several sides in one go
        look(float(y)); a=math.radians(float(y))
        for l in bpy.data.objects:
            if l.type=='LIGHT': q=l.location; r_=math.hypot(q.x,q.y); b0=l.get('b0',math.atan2(q.x,-q.y)-math.radians(-4)); l['b0']=b0; l.location=(math.sin(b0+a)*r_,-math.cos(b0+a)*r_,q.z); l.rotation_euler=(Vector((0,0,1))-l.location).to_track_quat('-Z','Y').to_euler()
        render(env('OUT','golem.png').replace('.png',f'{y}.png'),bg='#9AD4FF')
