"""The other characters. WHO=penguin|golem|baby|yeti OUT=x.png python cast.py; YAW turns the camera, SIZE, SPP and N as for yeti.py."""
import os,sys; os.environ.setdefault('SNOW','0')
WHO=os.environ.get('WHO','penguin')
if WHO in('baby','yeti'): from yeti import *
else:
    from lib import *
    reset(); N=env('N',40000); DK=mat('dark','#171A2B',rough=.25,sss=0,coat=.4)
K=N/40000
def rot(x=0,y=0,z=0): return Matrix.Rotation(math.radians(z),4,'Z')@Matrix.Rotation(math.radians(y),4,'Y')@Matrix.Rotation(math.radians(x),4,'X')
def place(objs,M):
    """moves finished parts as one; objects made of hair too"""
    bpy.context.view_layer.update()
    for o in objs:
        for q in [o]+list(o.children): q.matrix_world=M@q.matrix_world
        bpy.context.view_layer.update()
    return objs
class Skin:
    """finds the surface of a mesh from the front, to lay a face, a strap or buttons on it"""
    def __init__(s,o): bpy.context.view_layer.update(); s.t=BVHTree.FromPolygons([o.matrix_world@v.co for v in o.data.vertices],[tuple(p.vertices) for p in o.data.polygons])
    def at(s,x,z,out=0.): p,n,_,_=s.t.ray_cast(Vector((x,-4,z)),Vector((0,1,0))); return p+n*out,n
def patch(s,name,x,z,sx,sz,m,thick=.016,out=0.,tilt=0.):
    p,n=s.at(x,z,out); o=ball(name,p,(sx,thick,sz),m); o.rotation_euler=((-n).to_track_quat('Y','Z').to_matrix().to_4x4()@rot(0,tilt,0)).to_euler(); return o
def box(name,size,at,m,bevel=.02,r=(0,0,0)):
    bpy.ops.mesh.primitive_cube_add(size=1,location=(0,0,0)); o=bpy.context.object; o.name=name; o.scale=size; bpy.ops.object.transform_apply(location=False,rotation=False,scale=True); b=o.modifiers.new('b','BEVEL'); b.width=bevel; b.segments=4; o=to_mesh(o); o.data.materials.append(m); o.matrix_world=Matrix.Translation(at)@rot(*r); return o
def disc(name,rad,h,at,m,bevel=.02,top=None):
    bpy.ops.mesh.primitive_cone_add(vertices=72,radius1=rad,radius2=top or rad,depth=h,location=at); o=bpy.context.object; o.name=name; b=o.modifiers.new('b','BEVEL'); b.width=bevel; b.segments=4; b.limit_method='ANGLE'; o=to_mesh(o); o.data.materials.append(m); return o
def fuzz(name,o,color,mask,length=.05,count=46000,comb=(0,0,-1),seed=1,**k):
    return groom(name,o,hair_mat(name,color,rough=.55,radial=.9,random=.05),count=int(count*K),length=length,comb=comb,mask=mask,seed=seed,**{**dict(lift=.35,gravity=.12,clump=.45,clump_n=1500,noise=.05,radius=.0032,tip=.2),**k})
def bumpy(m,scale,strength,dist=.02):
    nt=m.node_tree; n=nt.nodes; t=n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value=scale; t.inputs['Detail'].default_value=5; b=n.new('ShaderNodeBump'); b.inputs['Strength'].default_value=strength; b.inputs['Distance'].default_value=dist; c=n.new('ShaderNodeTexCoord'); nt.links.new(c.outputs['Object'],t.inputs['Vector']); nt.links.new(t.outputs[0],b.inputs['Height']); nt.links.new(b.outputs[0],n['Principled BSDF'].inputs['Normal']); return m
def eyes(s,x,z,sx=.036,sz=.058):
    w=mat('shine','#FFFFFF',sss=0,rough=.2)
    for q in(-1,1): patch(s,'eye',q*x,z,sx,sz,DK,out=.012); patch(s,'gl',q*x-.010,z+sz*.42,sx*.30,sz*.24,w,.006,out=.030)

import clay
from clay import P as V3, ell, cone, limb, join, cut, onto, crease
from scipy.ndimage import map_coordinates
from scipy.interpolate import CubicSpline
_G=[np.random.default_rng(q).normal(size=(24,24,24)) for q in range(6)]
def noise(p,scale,seed=0):
    """smooth lumps, about -1 to 1, repeating far away"""
    q=np.moveaxis(np.asarray(p,float)*scale+seed*3.7,-1,0); return map_coordinates(_G[seed%6],q,order=3 if q[0].size<4e5 else 1,mode='grid-wrap')*.8
def clayform(name,f,lo,hi,m,step=.012,it=2):
    """f in the space of clay.py: right, towards the viewer, up"""
    v,t=clay.mesh(f,lo,hi,step); w=np.stack([v[:,0],-v[:,1],v[:,2]],1); me=bpy.data.meshes.new(name); me.from_pydata(w.tolist(),[],t.tolist()); me.update(); me.validate()
    for p in me.polygons: p.use_smooth=True
    o=link(bpy.data.objects.new(name,me)); o.data.materials.append(m)
    if it: k=o.modifiers.new('s','SMOOTH'); k.iterations=it; k.factor=.5; o=to_mesh(o)
    return o
def bent(ps,rs,n=16):
    ps=np.array(ps,float); c=np.r_[0,np.cumsum(np.linalg.norm(np.diff(ps,axis=0),axis=1))]; t=np.linspace(0,c[-1],n); return [tuple(x) for x in CubicSpline(c,ps)(t)],list(np.interp(t,c,rs))
def turned(f,at,r):
    """a form with a pose of its own: moved to `at` and turned by r (degrees)"""
    R=np.array(rot(*r).to_3x3()); a=V3(*at); return lambda p:f((p-a)@R)
def strands(name,tufts,color,radius=.0036,rough=.45,tip=.15,seed=0,points=14):
    """bundles of single hairs, feathers or blades of grass: (path, how many, spread at the root, spread at the tip, how unruly)"""
    r=np.random.default_rng(seed); XS=[]
    for path,n,a,b,wild in tufts:
        q=np.array(path,float); q[:,1]*=-1; c=np.r_[0,np.cumsum(np.linalg.norm(np.diff(q,axis=0),axis=1))]; cs=CubicSpline(c/c[-1],q); t=np.linspace(0,1,points)
        for _ in range(int(n*max(K,.35))):
            e=r.uniform(.72,1.04); x=cs(np.clip(t*e,0,1.05)); o=r.normal(size=3)*a; o2=r.normal(size=3)*b; w=r.normal(size=3)*wild; XS.append(x+o*(1-t[:,None])+o2*t[:,None]+w*(t[:,None]**2)+np.sin(t[:,None]*r.uniform(2,5)+r.uniform(0,6))*wild*.25*r.normal(size=3))
    X=np.array(XS); k=len(X); c=bpy.data.hair_curves.new(name); c.add_curves([points]*k); c.attributes['position'].data.foreach_set('vector',X.astype('f').ravel()); ra=c.attributes.get('radius') or c.attributes.new('radius','FLOAT','POINT'); ra.data.foreach_set('value',np.tile(radius*(1-(1-tip)*np.linspace(0,1,points)**1.5),k).astype('f')); c.materials.append(hair_mat(name,color,rough=rough,radial=.7,random=.18)); return link(bpy.data.objects.new(name,c))
def lathe(name,prof,m,bend=lambda x,y,z,a,k:(x,y,z),n=120,thick=.018,sub=1):
    """profile (radius, height) turned round, then bent out of shape by hand"""
    pr=np.array(prof,float); c=np.r_[0,np.cumsum(np.linalg.norm(np.diff(pr,axis=0),axis=1))]; t=np.linspace(0,1,64); R=np.interp(t,c/c[-1],pr[:,0]); Z=np.interp(t,c/c[-1],pr[:,1]); a=np.linspace(0,2*math.pi,n,endpoint=False); A,KK=np.meshgrid(a,t); x,y,z=bend(R[:,None]*np.sin(A),-R[:,None]*np.cos(A),np.repeat(Z[:,None],n,1),A,KK); vs=np.stack([x,y,z],-1).reshape(-1,3); fs=[(i*n+j,i*n+(j+1)%n,(i+1)*n+(j+1)%n,(i+1)*n+j) for i in range(63) for j in range(n)]
    me=bpy.data.meshes.new(name); me.from_pydata(vs.tolist(),[],fs); me.update(); o=link(bpy.data.objects.new(name,me)); q=o.modifiers.new('s','SOLIDIFY'); q.thickness=thick; q.offset=0; u=o.modifiers.new('u','SUBSURF'); u.levels=u.render_levels=sub; o=to_mesh(o); o.data.materials.append(m); return o
def ribbon(name,pts,ups,wid,thick,m):
    """a strap through pts; ups: which way is across it"""
    pts,ups=np.array(pts,float),np.array(ups,float); vs,fs=[],[]
    for q,u in zip(pts,ups):
        for e in(-.5,.5): vs.append(tuple(q+u/np.linalg.norm(u)*wid*e))
    for i in range(len(pts)-1): fs.append((2*i,2*i+1,2*i+3,2*i+2))
    me=bpy.data.meshes.new(name); me.from_pydata(vs,[],fs); me.update(); o=link(bpy.data.objects.new(name,me)); q=o.modifiers.new('s','SOLIDIFY'); q.thickness=thick; q.offset=1; b=o.modifiers.new('b','BEVEL'); b.width=thick*.35; b.segments=2; u=o.modifiers.new('u','SUBSURF'); u.levels=u.render_levels=2; o=to_mesh(o); o.data.materials.append(m); return o
def worn(name,color,edge,rough=.55,scale=7.,bump=.35,fine=70,sheen=0.,coat=0.):
    """leather, felt, bark: a colour with lighter wear and darker dirt in it, and a grain"""
    m=mat(name,color,rough=rough,sss=0,sheen=sheen,coat=coat); nt=m.node_tree; n=nt.nodes; b=n['Principled BSDF']; c=n.new('ShaderNodeTexCoord'); t=n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value=scale; t.inputs['Detail'].default_value=9; t.inputs['Roughness'].default_value=.62; r=n.new('ShaderNodeValToRGB'); e=r.color_ramp.elements; e[0].position,e[1].position=.36,.70; k=np.array(lin(color)); e[0].color=(*(k[:3]*.50),1); e[1].color=lin(edge); q=e.new(.52); q.color=tuple(k)
    g=n.new('ShaderNodeTexNoise'); g.inputs['Scale'].default_value=fine; g.inputs['Detail'].default_value=6; bp=n.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=bump; bp.inputs['Distance'].default_value=.008
    for x in(t,g): nt.links.new(c.outputs['Object'],x.inputs['Vector'])
    nt.links.new(t.outputs[0],r.inputs[0]); nt.links.new(r.outputs[0],b.inputs['Base Color']); nt.links.new(g.outputs[0],bp.inputs['Height']); nt.links.new(bp.outputs[0],b.inputs['Normal']); return m
def eyeball(at,rad,look,iris,pupil=.50):
    """a wet eye: pupil, a glowing iris with a dark rim, and a clear front"""
    o=ball('eyeball',at,(rad,)*3,mat('eyeball',None,rough=.22,sss=0,coat=.25)); l=unit(np.array(look,float)); c=np.array(at); i=np.array(lin(iris)[:3])
    def col(x,y,z):
        d=np.arccos(np.clip(unit(np.stack([x,y,z],1))@l,-1,1)); r=np.random.default_rng(1); ph=np.arctan2(x,z); st=.82+.18*np.sin(ph*23+np.sin(ph*7)*2); e=.95; k=np.clip((d-pupil)/(e-pupil),0,1)[:,None]; base=i*(.65+.75*k)*st[:,None]; out=np.where(d[:,None]<pupil,.004,base); return np.where(d[:,None]>e,np.array([.012,.010,.012]),np.where(d[:,None]>e-.10,out*.35,out))
    paint(o,col); return o

def penguin():
    """The postman: a rockhopper. Takes himself very seriously; the cap was made for somebody bigger."""
    BEAK=worn('beak','#D2542A','#F08A4E',rough=.32,scale=9,bump=.10,fine=50,coat=.35); FOOT=worn('pfoot','#E08A6C','#F4B095',rough=.55,scale=8,bump=.55,fine=46); CLAW=mat('claw','#2A2430',rough=.35,sss=0,coat=.4); LID=mat('lid','#3B4568',rough=.7,sss=.1); CLOTH=worn('cloth','#A83A1B','#C9573A',rough=.92,scale=5,bump=.5,fine=130,sheen=.5); BAND=worn('capband','#1D2440','#2E3860',rough=.7,scale=8,bump=.3,fine=120); VISOR=mat('visor','#14151F',rough=.22,sss=0,coat=.8); BRASS=worn('brass','#D99A2B','#F3C660',rough=.28,scale=12,bump=.12,fine=60); BRASS.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value=.85
    BAG=worn('satchel','#8A5128','#B87B45',rough=.5,scale=6,bump=.45,fine=55,coat=.12); STRAP=worn('strap','#5B321A','#85532E',rough=.5,scale=9,bump=.4,fine=60); PAPER=worn('paper','#F6EEDD','#FFFBF2',rough=.9,scale=4,bump=.12,fine=60); SEAL=mat('seal','#B3261E',rough=.3,sss=.1,coat=.5); THREAD=mat('thread','#E3C79A',rough=.9,sss=0); TONGUE=mat('tongue','#C9605A',rough=.4,sss=.2)
    HT=(.045,.135,1.225)   # the head sits forward, chin up
    def torso(p):
        d=join(ell(p,(0,.02,.47),(.445,.41,.44)),ell(p,(0,.075,.83),(.365,.335,.36)),.16); d=join(d,ell(p,(.02,.10,1.05),(.265,.255,.24)),.12)
        for q in(-1,1): d=join(d,ell(p,(q*.20,.10,.20),(.205,.215,.19)),.09); d=join(d,ell(p,(q*.31,-.02,.95),(.12,.15,.15)),.10)
        d=join(d,cone(p,(0,-.30,.22),(0,-.60,.05),.16,.05),.12); return d
    def head(p):
        q=p-V3(*HT); d=ell(q,(0,0,0),(.285,.290,.262))
        for s_ in(-1,1):
            d=join(d,ell(q,(s_*.155,.150,-.085),(.125,.120,.100)),.08)                                  # cheeks
            d=join(d,limb(q,[(s_*.050,.262,.082),(s_*.140,.238,.128),(s_*.215,.165,.105)],[.036,.042,.030],.04),.05)   # brows, one higher than the other
            d=cut(d,ell(q,(s_*.128,.275,.030),(.076,.078,.070)),.035)
        d=join(d,ell(q,(0,.245,-.045),(.095,.10,.075)),.07); return d
    f=lambda p:join(torso(p),head(p),.10)
    SK=mat('pskin',None,rough=.85,sss=.05); b=clayform('body',f,(-.62,-.75,.0),(.62,.62,1.62),SK,.0145)
    def front(Q):   # 1 where he is white: from the throat down, with a soft edge
        x,y,z=Q[:,0],Q[:,1],Q[:,2]; w=.300*np.sqrt(np.clip(1-((z-.50)/.56)**2,0,1))+.03*np.sin(z*9); side=np.clip((w-np.abs(x)+.012*noise(Q,9))/.045+.5,0,1); return side*(y<.05)*(z<1.075+.02*np.cos(x*14))
    N1,N2,W1=[np.array(lin(c)[:3]) for c in('#1B2340','#51608C','#EFE8DA')]; paint(b,lambda x,y,z:(lambda k:W1*k+N1*.8*(1-k))(front(np.stack([x,y,z],1))[:,None]))
    # feathers: short and dense, laid like tiles, dark ones with a lighter one here and there
    lay=lambda Q,n:np.stack([Q[:,0]*.25,.15+0*Q[:,1],-np.ones(len(Q))],1)
    bare=lambda Q:~((np.abs(np.abs(Q[:,0]-HT[0])-.128)<.078)&(np.abs(Q[:,2]-HT[2]-.030)<.074)&(Q[:,1]<-.25))&~((np.abs(Q[:,0]-HT[0])<.075)&(np.abs(Q[:,2]-HT[2]+.050)<.060)&(Q[:,1]<-.33))
    kw=dict(comb=lay,lift=.10,gravity=.05,clump=.80,clump_n=int(5200*max(K,.4)),noise=.03,radius=.0036,clump_tip=1.2); ln=lambda Q:np.where(Q[:,2]>1.0,.040,.058)
    fuzz('f1',b,'#202A4C',lambda Q:bare(Q)*(1-front(Q))*.80,ln,52000,seed=1,**kw); fuzz('f2',b,'#6F80B0',lambda Q:bare(Q)*(1-front(Q))*.28,ln,15000,seed=2,**kw); fuzz('f3',b,'#F3EDE1',lambda Q:front(Q)>np.random.default_rng(3).random(len(Q)),.052,40000,seed=3,**kw); fuzz('f4',b,'#F3D9A6',lambda Q:(front(Q)>.4)*np.clip((Q[:,2]-.78)/.4,0,.55),.050,9000,seed=4,**kw)
    # eyes: wet, amber, under heavy lids. The right one is not convinced.
    for s_,lid,tl in((-1,.052,-6),(1,.034,9)):
        c=(HT[0]+s_*.126,-(HT[1]+.222),HT[2]+.028); eyeball(c,.080,(s_*.10-.03,-1,-.02),'#C9771B',.56)
        h=ball('hl',(c[0]-.024,c[1]-.071,c[2]+.030),(.016,.007,.018),mat('shine','#FFFFFF',sss=0,rough=.1)); e=h.data.materials[0].node_tree.nodes['Principled BSDF']; e.inputs['Emission Color'].default_value=(1,1,1,1); e.inputs['Emission Strength'].default_value=1.
        A=V3(c[0],-c[1],c[2]); n=V3(math.sin(math.radians(tl)),0,math.cos(math.radians(tl)))
        up=lambda p:np.maximum(np.abs(np.linalg.norm(p-A,axis=-1)-.0850)-.0075,-((p-A)@n-lid)); lo=lambda p:np.maximum(np.abs(np.linalg.norm(p-A,axis=-1)-.0845)-.0065,((p-A)@V3(0,0,1)+.056))
        rim=lambda p:join(up(p),lo(p),.006); clayform('lids',rim,tuple(A-.11),tuple(A+.11),LID,.0042,3)
    # beak: hooked, a little open, letter clamped in it
    bk=lambda p:p-V3(HT[0],HT[1],HT[2]); sq=lambda p:bk(p)*V3(1.0,1,1)
    top_=lambda p:join(limb(sq(p),[(0,.235,-.012),(0,.345,-.022),(0,.435,-.052),(0,.468,-.100)],[.066,.054,.033,.009],.03),limb(sq(p),[(0,.25,.030),(0,.36,.018),(0,.44,-.025)],[.030,.024,.012],.03),.03)
    tp=crease(top_,[((HT[0]+.055,HT[1]+.33,HT[2]-.012),(1,.3,.4)),((HT[0]+.050,HT[1]+.36,HT[2]-.018),(1,.3,.4))],.010,sink=.004,lip=.008); tp=crease(tp,[((HT[0]-.055,HT[1]+.33,HT[2]-.012),(-1,.3,.4)),((HT[0]-.050,HT[1]+.36,HT[2]-.018),(-1,.3,.4))],.010,sink=.004,lip=.008)
    lo_=(HT[0]-.16,HT[1]+.10,HT[2]-.20); hi_=(HT[0]+.16,HT[1]+.52,HT[2]+.10); clayform('beak1',tp,lo_,hi_,BEAK,.0058); clayform('beak2',lambda p:limb(sq(p),[(0,.225,-.070),(0,.330,-.096),(0,.405,-.112)],[.050,.036,.013],.03),lo_,hi_,BEAK,.0058)
    # crest: the eyebrows he is known for
    Y=[]; YB=[]
    for s_,up_ in((-1,.0),(1,.035)):
        X=HT[0]
        for a in range(7):
            u=a/6; r0=(X+s_*(.055+.13*u),HT[1]+.285-.085*u,HT[2]+.112+.02*u+up_*.5); Y.append(([r0,(r0[0]+s_*.09,r0[1]+.005-.04*u,r0[2]+.050+up_),(r0[0]+s_*(.21+.05*u),r0[1]-.10-.05*u,r0[2]+.055+.05*(1-u)+up_),(r0[0]+s_*(.34+.06*u),r0[1]-.20-.04*u,r0[2]-.015+.10*(1-u)-.06*u+up_)],85,.0085,.020,.022))
        for a in range(4): u=a/3; r0=(X+s_*(.10+.10*u),HT[1]+.24-.07*u,HT[2]+.135); YB.append(([r0,(r0[0]+s_*.10,r0[1]-.03,r0[2]+.03),(r0[0]+s_*.22,r0[1]-.14,r0[2]-.02)],60,.012,.022,.025))
    strands('crest',Y,'#F58A12',.0042,seed=2); strands('crest2',YB,'#20284A',.0040,seed=5)
    # feet
    for s_ in(-1,1):
        def foot(p,s_=s_):
            d=join(ell(p,(0,.0,.055),(.115,.14,.060)),limb(p,[(0,-.06,.05),(0,-.05,.16)],[.075,.080],.05),.05)
            for a,l in((-27,.255),(0,.300),(27,.250)): t=math.radians(a); e=(math.sin(t)*l,math.cos(t)*l,.030); m_=(math.sin(t)*l*.55,math.cos(t)*l*.55,.062); d=join(d,limb(p,[(0,.02,.055),m_,e],[.055,.044,.034],.03),.045); d=join(d,ell(p,(math.sin(t)*l*.62,math.cos(t)*l*.62,.072),(.036,.030,.026)),.02)
            web=np.maximum(np.maximum(np.abs(p[...,2]-.030)-.012,np.linalg.norm(p[...,:2],axis=-1)-.235),np.abs(np.degrees(np.arctan2(p[...,0],p[...,1])))*.004-.108); return cut(join(d,web,.03),p[...,2]-.004,.01)
        at=(s_*.185,.135+(.05 if s_<0 else 0),0); clayform('foot',turned(foot,at,(0,0,-s_*14)),(at[0]-.36,at[1]-.25,0),(at[0]+.36,at[1]+.40,.26),FOOT,.0085)
        for a,l in((-27,.255),(0,.300),(27,.250)): t=math.radians(a+s_*14); d=(math.sin(t),math.cos(t)); clayform('claw',lambda p,d=d,l=l:limb(p,[(at[0]+d[0]*(l+.012),at[1]+d[1]*(l+.012),.040),(at[0]+d[0]*(l+.050),at[1]+d[1]*(l+.050),.034),(at[0]+d[0]*(l+.075),at[1]+d[1]*(l+.075),.012)],[.021,.015,.004],.01),(at[0]+d[0]*l-.06,at[1]+d[1]*l-.04,-.01),(at[0]+d[0]*l+.08,at[1]+d[1]*l+.13,.09),CLAW,.0055,1)
    # flippers: thin and bent. One salutes, one keeps the bag shut.
    def wing(name,pts,rs,flat,seed):
        c0=pts[1]; pts,rs=bent(pts,rs,10); F=np.array(flat,float); F/=np.linalg.norm(F); c=V3(*c0)
        def w(p): q=p-c; k=(q@F)[...,None]; return limb(c+q+F*k*1.25,pts,rs,.08)/1.5
        a=np.array(pts); o=clayform(name,w,tuple(a.min(0)-.17),tuple(a.max(0)+.17),SK,.011); paint(o,lambda x,y,z:np.tile(N1*.8,(len(x),1))); d=np.array(pts[-1])-np.array(pts[0]); cb=(d[0],-d[1],d[2]); fuzz(name+'a',o,'#202A4C',None,.034,17000,seed=seed,**{**kw,'comb':cb,'clump_n':1300}); fuzz(name+'b',o,'#64749F',lambda Q:np.full(len(Q),.5),.034,4500,seed=seed+1,**{**kw,'comb':cb,'clump_n':700})
    wing('wR',[(-.34,.02,.98),(-.56,.10,1.03),(-.535,.24,1.24),(-.335,.33,1.415)],[.105,.125,.110,.040],(.55,-.75,-.25),20)
    wing('wL',[(.355,.00,.97),(.500,.06,.80),(.520,.18,.62),(.430,.335,.520)],[.105,.130,.115,.050],(.90,-.42,.0),30)
    # cap: soft, slumped to one side, over one eyebrow
    H=Matrix.Translation((HT[0]+.012,-HT[1]+.030,HT[2]+.200))@rot(-17,10,-7)
    def slump(x,y,z,A,k): s_=np.clip((z-.09)/.12,0,1); return x+.055*s_+.012*np.sin(3*A+1)*s_,y+.025*s_+.010*np.sin(5*A)*s_,z-.055*s_*np.clip(np.sin(A)*.9+.2,0,1)+.008*np.sin(4*A+k*6)*s_-.030*np.exp(-((x+.05)**2+(y-.02)**2)/.02)*(z>.15)
    cap=[lathe('capcrown',[(.285,.080),(.300,.092),(.365,.130),(.392,.165),(.375,.196),(.300,.222),(.180,.236),(.060,.240),(.002,.240)],CLOTH,slump,thick=.016),lathe('capband',[(.281,.000),(.286,.012),(.288,.050),(.288,.088),(.283,.100)],BAND,thick=.022)]
    pipe=[tube('piping',[(.394*math.sin(a)+.022,-.394*math.cos(a)+.012,.163-.022*max(0,math.sin(a)*.9+.2)) for a in np.linspace(0,2*math.pi,49)],[.0085]*49,CLOTH,res=3)]
    vis=[]; vr=[]; n=26; mR=9
    for i in range(mR):
        for j in range(n): t=(j/(n-1)-.5)*math.radians(148); u=i/(mR-1); R=.284+u*.155*math.cos(t*.80)**.8; vis.append((R*math.sin(t),-R*math.cos(t),.012-.085*u**1.4*math.cos(t)-.03*u*abs(math.sin(t))))
    vr=[(i*n+j,i*n+j+1,(i+1)*n+j+1,(i+1)*n+j) for i in range(mR-1) for j in range(n-1)]; me=bpy.data.meshes.new('visor'); me.from_pydata(vis,[],vr); me.update(); vo=link(bpy.data.objects.new('visor',me)); q=vo.modifiers.new('s','SOLIDIFY'); q.thickness=.014; u=vo.modifiers.new('u','SUBSURF'); u.levels=u.render_levels=2; vo=to_mesh(vo); vo.data.materials.append(VISOR)
    bd=clayform('badge',lambda p:join(cut(ell(p,(0,0,0),(.056,.022,.056)),-p[...,1]-.004,.004),limb(p,[(-.026,.018,-.010),(.000,.022,.018),(.026,.018,-.010)],[.007,.007,.007],.004),.003),(-.08,-.04,-.08),(.08,.05,.08),BRASS,.004,1); bd.matrix_world=Matrix.Translation((0,-.302,.052))
    place(cap+pipe+[vo,bd],H); fuzz('capfuzz',cap[0],'#B9482A',None,.012,14000,comb=(0,0,1),lift=.6,clump=.1,clump_n=400,seed=9,radius=.0016)
    # satchel on a strap that follows his chest
    s=Skin(b); pts,ups=[],[]
    for k in np.linspace(0,1,22): x,z=-.300+.640*k,.985-.50*k-.03*math.sin(k*math.pi); q,nn=s.at(x,z,.046); pts.append(tuple(q)); ups.append(tuple(nn.cross(Vector((.64,0,-.50)).normalized())))
    ribbon('strap',pts,ups,.062,.014,STRAP)
    sag=lambda p:clay.box(p*V3(1,1,1)-np.stack([0*p[...,0],0*p[...,0],-.018*np.cos(p[...,0]*9)],-1),(0,0,0),(.185,.078,.135),.045)+.006*noise(p,7,2)
    flap=lambda p:np.maximum(np.abs(sag(p)-.010)-.0085,-(p[...,2]-(-.045+.055*(np.abs(p[...,0])/.19)**2)))
    bag=[clayform('bag',sag,(-.24,-.13,-.20),(.24,.13,.20),BAG,.0085),clayform('flap',flap,(-.24,-.13,-.20),(.24,.13,.20),STRAP,.0065)]
    bag.append(clayform('tab',lambda p:clay.box(p,(0,.102,-.060),(.024,.010,.060),.009),(-.05,.07,-.14),(.05,.13,.02),BAG,.005,1)); bag.append(clayform('buckle',lambda p:np.maximum(clay.box(p,(0,.112,-.055),(.036,.008,.028),.006),-clay.box(p,(0,.112,-.055),(.022,.02,.015),.004)),(-.06,.08,-.11),(.06,.14,.0),BRASS,.004,1))
    for x in np.linspace(-.150,.150,13): bag.append(tube('st',[(x-.007,-.103-.0*x,-.020+.055*(abs(x)/.19)**2),(x+.007,-.103,-.020+.055*(abs(x)/.19)**2)],[.0030]*2,THREAD,res=2))
    def letter(at,r,w): e=box('env',(w,.010,w*.66),at,PAPER,.004,r); return [e]
    bag+=letter((-.075,.012,.135),(4,-12,3),.21)+letter((.045,-.010,.140),(-5,9,-3),.19)+letter((.0,.03,.150),(2,-2,0),.20); place(bag,Matrix.Translation((.355,-.405,.455))@rot(8,-10,30))
    # the letter in his beak: bent a little by the bite
    L=np.zeros((13,9,3)); 
    for i,u in enumerate(np.linspace(-.5,.5,13)):
        for j,w in enumerate(np.linspace(-.5,.5,9)): L[i,j]=(u*.34,-.045*math.cos(u*2.6)+.02*w,w*.225)
    vs=L.reshape(-1,3).tolist(); fs=[(i*9+j,(i+1)*9+j,(i+1)*9+j+1,i*9+j+1) for i in range(12) for j in range(8)]; me=bpy.data.meshes.new('mail'); me.from_pydata(vs,[],fs); me.update(); ml=link(bpy.data.objects.new('mail',me)); q=ml.modifiers.new('s','SOLIDIFY'); q.thickness=.011; u=ml.modifiers.new('u','SUBSURF'); u.levels=u.render_levels=1; ml=to_mesh(ml); ml.data.materials.append(PAPER)
    yy=lambda x,z:-.045*math.cos(x/.34*2.6)+.02*z/.225-.0085; FD=mat('fold','#CDBB98',rough=.9,sss=0); parts=[ml,tube('fold',[(-.162,yy(-.162,.105),.105),(-.08,yy(-.08,.04),.042),(0,yy(0,0),-.014),(.08,yy(.08,.04),.042),(.162,yy(.162,.105),.105)],[.0030]*5,FD,res=6)]
    wax=clayform('wax',lambda p:ell(p,(0,0,0),(.036,.012,.034))+.004*noise(p,30,1),(-.06,-.03,-.06),(.06,.03,.06),SEAL,.004,1); wax.matrix_world=Matrix.Translation((0,yy(0,-.01)-.004,-.016)); parts.append(wax)
    place(parts,Matrix.Translation((HT[0]+.010,-(HT[1]+.415),HT[2]-.225))@rot(16,9,4))

def golem():
    """The rival: the mountain itself, got up. Older than the yeti, slower than the yeti, and tired of the noise."""
    SN=mat('snow','#E0E8F4',rough=.75,sss=.3); nt=SN.node_tree; n=nt.nodes; B=n['Principled BSDF']; B.inputs['Subsurface Radius'].default_value=(.08,.13,.20); B.inputs['Subsurface Scale'].default_value=.3
    tc=n.new('ShaderNodeTexCoord'); a=n.new('ShaderNodeTexNoise'); a.inputs['Scale'].default_value=30; a.inputs['Detail'].default_value=9; a.inputs['Roughness'].default_value=.68; bp=n.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.85; bp.inputs['Distance'].default_value=.022; nt.links.new(tc.outputs['Object'],a.inputs['Vector']); nt.links.new(a.outputs[0],bp.inputs['Height']); nt.links.new(bp.outputs[0],B.inputs['Normal'])
    ge=n.new('ShaderNodeNewGeometry'); rp=n.new('ShaderNodeValToRGB'); e=rp.color_ramp.elements; e[0].position,e[1].position=.36,.475; e[0].color=lin('#5E93C8'); e[1].color=lin('#E4EBF6'); nt.links.new(ge.outputs['Pointiness'],rp.inputs[0]); nt.links.new(rp.outputs[0],B.inputs['Base Color'])   # old ice shows in the seams
    ICE=mat('ice','#8CCBF0',rough=.12,sss=.25,coat=.6); q=ICE.node_tree.nodes['Principled BSDF']; q.inputs['Transmission Weight'].default_value=.45; q.inputs['IOR'].default_value=1.31; bumpy(ICE,7,.25,.02)
    BARK=worn('bark','#5A3B26','#8D6A4B',rough=.9,scale=14,bump=.9,fine=38)
    GLOW=mat('glow','#BDF1FF',rough=.3,sss=0); g=GLOW.node_tree.nodes['Principled BSDF']; g.inputs['Emission Color'].default_value=lin('#4FD2FF'); g.inputs['Emission Strength'].default_value=2.6
    H=V3(.03,.44,1.500)
    def body(p):
        d=join(ell(p,(0,.0,1.13),(.60,.45,.45)),ell(p,(0,.07,.70),(.44,.39,.34)),.07); d=join(d,ell(p,(0,-.16,1.50),(.52,.32,.28)),.09)
        for s_,h in((-1,.0),(1,.07)):
            d=join(d,ell(p,(s_*.69,.0,1.41+h),(.36,.36,.33)),.035); d=join(d,ell(p,(s_*.89,.05,1.04+h*.6),(.225,.235,.27)),.035)          # shoulder, upper arm
            d=join(d,ell(p,(s_*.31,.02,.33),(.255,.28,.30)),.045); d=join(d,ell(p,(s_*.34,.13,.09),(.275,.35,.15)),.04)                 # stumps for legs
            for t in(-1,0,1): d=join(d,ell(p,(s_*.34+t*.155,.41-.03*abs(t),.07),(.090,.10,.085)),.03)
        # right: knuckles on the ground. left: scratching the ground beside him, palm half open
        for s_,fx,fz in((-1,-.97,.0),(1,1.00,.0)):
            d=join(d,ell(p,(fx,.15,.64),(.295,.295,.35)),.035); d=join(d,ell(p,(fx,.27,.245),(.265,.275,.215)),.04)
            for t in range(4): x=fx+(t-1.5)*.135; d=join(d,limb(p,[(x,.42,.31),(x,.530,.22),(x,.485,.085)],[.078,.082,.070],.03),.018)
            d=join(d,limb(p,[(fx-s_*.235,.27,.31),(fx-s_*.285,.41,.23),(fx-s_*.23,.52,.18)],[.085,.080,.066],.03),.02)
        return cut(d,p[...,2]-.0,.02)
    def skull(p):
        q=p-H; d=join(ell(q,(0,0,.02),(.300,.285,.270)),ell(q,(0,.09,-.165),(.265,.235,.135)),.05)                                        # long heavy jaw, pushed forward
        d=join(d,limb(q,[(-.265,.165,.130),(-.13,.275,.085),(0,.300,.060),(.13,.275,.100),(.265,.165,.155)],[.062,.082,.070,.082,.062],.05),.035)   # one brow over both eyes
        for s_ in(-1,1): d=cut(d,ell(q,(s_*.120,.300,-.005),(.082,.085,.058)),.02); d=join(d,ell(q,(s_*.205,.185,-.085),(.095,.10,.075)),.04)
        d=join(d,ell(q,(0,.300,-.045),(.070,.075,.062)),.03); return d
    pre=lambda p:join(body(p),skull(p),.03)
    mouth=[onto(pre,H+V3(x,.6,z),(0,1,0),.7)-V3(0,.004,0) for x,z in((-.170,-.165),(-.085,-.128),(0,-.120),(.085,-.128),(.165,-.150),(.195,-.175))]
    def f(p): near=np.exp(-(((p-H-V3(0,.30,0))**2).sum(-1))/.05); return cut(pre(p)+(.036*noise(p,2.6,0)+.012*noise(p,6,1)+.008*np.abs(noise(p,15,2))+.004*noise(p,34,3))*(1-.72*near),limb(p,mouth,[.010,.016,.019,.019,.015,.008],.01),.014)
    b=clayform('golem',f,(-1.40,-.62,.0),(1.40,1.0,2.02),SN,.0170,2); s=Skin(b); r=np.random.default_rng(3)
    clayform('dark',lambda p:limb(p,[m-V3(0,.016,0) for m in mouth],[.007,.012,.015,.015,.011,.005],.01),tuple(H+V3(-.25,.05,-.28)),tuple(H+V3(.28,.55,-.05)),mat('gap','#27405F',rough=.9,sss=0),.005,1)
    for s_ in(-1,1):   # eyes: a cold light far inside
        c=H+V3(s_*.120,.232,-.002); ball('hole',(c[0],-c[1]+.012,c[2]),(.074,.030,.050),mat('hole','#16283F',rough=.9,sss=0)); o=ball('eye',(c[0]-s_*.004,-c[1]-.016,c[2]-.002),(.040,.020,.031),GLOW); o.rotation_euler=(0,math.radians(s_*10),0)
    def shard(at,d,l,w,m=ICE):   # a crystal: six sides, not quite even
        import bmesh
        d=unit(np.array(d,float)); u=unit(np.cross(d,[.3,.9,.2])); v=np.cross(d,u); at=np.array(at,float); bm=bmesh.new(); k=[r.uniform(.8,1.2) for _ in range(6)]; ring=lambda t,c:[bm.verts.new(Vector(at+d*l*(t+r.uniform(-.03,.03)*(c<1))+(u*math.cos(q_*math.pi/3)+v*math.sin(q_*math.pi/3))*w*c*k[q_])) for q_ in range(6)]; ring(-.15,.85); ring(.55,1.); ring(.74,.72); bm.verts.new(Vector(at+d*l)); bmesh.ops.convex_hull(bm,input=bm.verts); me=bpy.data.meshes.new('shard'); bm.to_mesh(me); bm.free(); o=link(bpy.data.objects.new('shard',me)); z=o.modifiers.new('b','BEVEL'); z.width=w*.10; z.segments=2; o=to_mesh(o); o.data.materials.append(m); return o
    for x,y,z,dx,dy,dz,l,w in((-.80,.06,1.66,-.45,.05,1,.40,.075),(-.66,.10,1.70,-.10,.0,1,.52,.090),(-.52,.14,1.70,.12,.1,1,.32,.065),(-.92,.02,1.55,-.9,-.05,.8,.27,.058),(-.70,-.10,1.68,-.25,-.3,1,.26,.055),(-.30,.28,1.72,-.1,.2,1,.30,.062),(1.02,.08,1.55,1,0,.55,.24,.055),(-1.22,-.10,.78,-1,-.1,.55,.25,.055),(-1.20,-.05,.62,-1,-.15,.25,.19,.046),(1.23,-.10,.74,1,-.1,.5,.22,.050)): shard((x,y,z),(dx,dy,dz),l,w)
    def icicle(x,z,l,w):
        try: g_,_=s.at(x,z,-.012)
        except TypeError: return
        t=np.linspace(0,1,9); tube('icicle',[(g_.x+.004*math.sin(k*7+x*50),g_.y-.004,g_.z-k*l) for k in t],[w*(1-k)**.75*(1+.10*math.sin(k*17+x*90))+.0015 for k in t],ICE,res=12)
    for x,l in((-.215,.16),(-.165,.23),(-.110,.20),(-.055,.31),(.005,.37),(.062,.27),(.115,.32),(.165,.19),(.215,.14)): icicle(H[0]+x,H[2]-.235+.10*abs(x),l,.027)   # beard
    for x,l in((-.235,.075),(-.19,.05),(.185,.055),(.235,.085)): icicle(H[0]+x,H[2]+.075,l,.014)
    for x,z,l in((-.80,1.20,.12),(-.70,1.16,.17),(-.62,1.18,.10),(.74,1.24,.15),(.83,1.24,.10),(-.20,.47,.09),(.12,.45,.12),(.20,.46,.07)): icicle(x,z,l,.020)
    for q_ in(-1,1): p0=mouth[1 if q_<0 else 4]; tube('tusk',[(p0[0],-p0[1]+.015,p0[2]-.018),(p0[0]+q_*.004,-p0[1]-.018,p0[2]+.020),(p0[0]+q_*.012,-p0[1]-.024,p0[2]+.062)],[.024,.019,.004],ICE,res=12)   # underbite
    # a little fir that took root on his shoulder
    T0=V3(.72,.04,1.76); top=T0+V3(.05,.0,.52); clayform('trunk',lambda p:limb(p,[tuple(T0-V3(0,0,.08)),tuple(T0+V3(.0,0,.2)),tuple(top)],[.026,.019,.004],.02)+.002*noise(p,40,1),tuple(T0-.12),tuple(top+.10),BARK,.006,0); tw,sn=[],[]
    for k in np.linspace(.10,.97,13):
        o=T0+(top-T0)*k; L=.235*(1-k)+.03
        for q_ in range(7): an=q_*2*math.pi/7+k*19; dv=V3(math.cos(an),math.sin(an),0); e_=o+dv*L+V3(0,0,-.10*(1-k)*.8+.02); tw.append(([tuple(o),tuple(o+dv*L*.5+V3(0,0,.012)),tuple(e_)],38,.006,.013,.022)); sn.append(([tuple(o+dv*L*.35+V3(0,0,.022)),tuple(o+dv*L*.6+V3(0,0,.018)),tuple(e_+V3(0,0,.012))],9,.006,.010,.008))
    strands('fir',tw,'#23563B',.0042,seed=4,points=7); strands('frost',sn,'#F4F8FF',.0046,seed=5,points=6)
    # the robin, who lives here
    R=V3(H[0]-.085,H[1]-.02,0); R[2]=1.835; BR=mat('robin',None,rough=.85,sss=.05); rb=clayform('robin',lambda p:join(join(ell(p-R,(0,0,0),(.070,.085,.066)),ell(p-R,(.004,.038,.066),(.050,.050,.047)),.03),limb(p-R,[(0,-.06,.0),(-.01,-.14,.030),(-.012,-.19,.045)],[.030,.018,.014],.02),.02),tuple(R-V3(.12,.24,.11)),tuple(R+V3(.12,.15,.15)),BR,.0055)
    c1,c2,c3=[np.array(lin(c)[:3]) for c in('#6B4A30','#E2581E','#F3EADB')]
    def rc(x,y,z): u=np.stack([x-R[0],-y-R[1],z-R[2]],1); red=((u[:,0]/.050)**2+((u[:,2]-.040)/.058)**2<1)&(u[:,1]>.03); wh=(u[:,2]<-.012)&(u[:,1]>-.03); return np.where(red[:,None],c2,np.where(wh[:,None],c3,c1))
    paint(rb,rc); region=lambda k:(lambda Q:np.linalg.norm(rc(Q[:,0],Q[:,1],Q[:,2])-k,axis=1)<1e-6)
    for nm,c,h_ in(('r1',c1,'#6B4A30'),('r2',c2,'#EE6424'),('r3',c3,'#F3EADB')): fuzz(nm,rb,h_,region(c),.020,7000,comb=(0,.4,-1),lift=.25,clump=.35,clump_n=500,radius=.0016,seed=7)
    for q_ in(-1,1): ball('reye',(R[0]+.004+q_*.030,-(R[1]+.078),R[2]+.078),(.0105,)*3,DK); tube('leg',[(R[0]+q_*.024,-R[1]-.01,R[2]-.05),(R[0]+q_*.026,-R[1]-.02,R[2]-.115)],[.0050,.0050],BARK)
    tube('rbeak',[(R[0]+.004,-(R[1]+.082),R[2]+.064),(R[0]+.004,-(R[1]+.118),R[2]+.060)],[.011,.002],DK)

def baby():
    """The little one: mostly head. Wears the scarf he will grow into, and a hat someone knitted."""
    def f(P):   # shrinks what is under the chin, keeps the head
        z=P[:,2]; k=np.clip((z-1.18)/.34,0,1); k=k*k*(3-2*k); zz=np.where(z<1.30,z*.52,.676+(z-1.30)*.98); xy=.70+.28*k; q=P.copy(); q[:,0]*=xy; q[:,1]*=xy; q[:,2]=zz; return q
    for o in list(bpy.data.objects):
        if o.type=='MESH':
            n=len(o.data.vertices); v=np.empty(n*3,'f'); o.data.vertices.foreach_get('co',v); M=np.array(o.matrix_world); w=v.reshape(-1,3).astype(float)@M[:3,:3].T+M[:3,3]
            if o.name.startswith('eye'): c=w.mean(0); w=c+(w-c)*np.array([1.42,1,1.36])+[np.sign(c[0]+.07)*.012,-.004,-.015]
            if o.name.startswith('handL'): at=np.array([.91,-.36,1.06]); w2=f(at[None])[0]+(w-at)*.70
            else: w2=f(w)
            if o.name.startswith(('sc','fr')): w2[:,2]-=.075
            o.parent=None; o.matrix_world=Matrix.Identity(4); o.data.vertices.foreach_set('co',(w2).astype('f').ravel()); o.data.update()
    for g in GROOMS:
        X=g['X']; s_=X.shape; Y=f(X.reshape(-1,3)).reshape(s_); r_=Y[:,:1]; k=1.0 if g['src']=='head' else 1.25; Y=r_+(Y-r_)*k; g['obj'].data.attributes['position'].data.foreach_set('vector',Y.astype('f').ravel()); g['obj'].data.update_tag()
    hz=.676+(HC.z-1.30)*.98; fx=lambda x,z,o=0.:tuple(f(np.array([on(x,z,o)]))[0])
    CK=mat('cheek','#8E86A8',rough=.9,sss=.3); WH=mat('tooth','#FFFFFF',rough=.25,sss=.1,coat=.4)
    for q in(-1,1): c=ball('cheek',fx(q*.235,-.085,.004),(.050,.012,.032),CK); c.rotation_euler=(0,0,math.radians(q*30))
    p=fx(.022,-.100,.012); box('tooth',(.038,.018,.040),p,WH,.010)
    # hat: ribbed, with ear flaps and a bobble
    WOOL=bumpy(mat('wool','#F2B233',rough=.95,sss=0,sheen=.5),70,.5,.01); WOOL2=bumpy(mat('wool2','#FFF3DA',rough=.95,sss=0,sheen=.5),70,.5,.01)
    a=np.linspace(0,2*math.pi,49); H=Matrix.Translation((HC.x*.98,HC.y*.98+.05,hz+.235))@rot(9,-9,0)
    vs,fs=[],[]; R=22
    for i in range(R):
        t=i/(R-1)*math.pi/2; 
        for q in np.linspace(0,2*math.pi,97)[:-1]: rib=1+.022*math.cos(q*24); vs.append((.505*math.cos(t)*rib*math.sin(q),.455*math.cos(t)*rib*math.cos(q),.345*math.sin(t)))
    for i in range(R-1):
        for j in range(96): fs.append((i*96+j,i*96+(j+1)%96,(i+1)*96+(j+1)%96,(i+1)*96+j))
    me=bpy.data.meshes.new('hat'); me.from_pydata(vs,[],fs); me.update(); o=link(bpy.data.objects.new('hat',me)); so=o.modifiers.new('s','SOLIDIFY'); so.thickness=.05; so.offset=1; o=to_mesh(o); o.data.materials.append(WOOL)
    brim=tube('hbrim',[(.515*math.sin(q),.465*math.cos(q),.0) for q in a],[.062]*49,WOOL2); hat=[o,brim]
    for q in(-1,1): fl=ball('flap',(q*.505,.03,-.15),(.050,.135,.19),WOOL); hat.append(fl); hat.append(tube('string',[(q*.515,.0,-.31),(q*.53,-.03,-.42),(q*.50,-.05,-.53)],[.017,.015,.013],WOOL2)); hat.append(ball('end',(q*.50,-.05,-.56),(.040,.040,.045),WOOL2))
    place(hat,H); bob=ball('bob',tuple((H@Matrix.Translation((0,.0,.44))).translation),(.10,.10,.10),WOOL2); bpy.context.view_layer.update(); fuzz('bobf',bob,'#FFF3DA',None,.10,9000,comb=lambda P,n:n,seed=8,lift=.95,gravity=.05,clump=.3,clump_n=120,radius=.005)
    # the crest would stick through the wool
    c=np.array((H@Matrix.Translation((0,0,0))).translation); up=np.array(H.to_3x3()@Vector((0,0,1)))
    for g in GROOMS:
        if g['src']!='head' or g['obj'].name.startswith('bob'): continue
        d=g['obj'].data; n=len(d.points); v=np.empty(n*3,'f'); d.attributes['position'].data.foreach_get('vector',v); k=g['X'].shape[1]; X=v.reshape(-1,k,3); root=((X[:,0]-c)@up)>-.02; X[root]=X[root][:,:1]; tip=((X-c)@up)>.03; X=np.where(tip[...,None],X[:,:1],X); d.attributes['position'].data.foreach_set('vector',X.astype('f').ravel()); d.update_tag()
{'penguin':penguin,'golem':golem,'baby':baby,'yeti':lambda:None}[WHO]()
studio(target=(.0,0,1.0),size=env('SIZE',480),samples=env('SPP',28),threads=env('THREADS',4),yaw=env('YAW',-4.),height=1.5,lens=env('LENS',100),key=262); sc=bpy.context.scene; sc.cycles.max_bounces=14; sc.world.node_tree.nodes['Background'].inputs[1].default_value=.5
cam=sc.camera; T0=Vector((0,0,env('AIMZ',1.05))); cam.rotation_euler=(T0-cam.location).to_track_quat('-Z','Y').to_euler()
if __name__=='__main__': render(env('OUT','cast.png'),bg='#9AD4FF')
