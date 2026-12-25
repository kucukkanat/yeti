import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
reset(); N=env('N',40000); FACE=os.environ.get('FACE','base')
SK=mat('skin','#667894',rough=.65,sss=.08); UND=mat('under','#FBF7FA',rough=.95,sss=0); DK=mat('dark','#171A2B',rough=.25,sss=0,coat=.4)
SC=mat('scarf','#B03A14',rough=.85,sss=0,sheen=.12); HM=hair_mat('fur','#F6EFEC',rough=.6,radial=.95,random=.03)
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
  tube('l1',[(-.34,0,.6),(-.41,0,.3),(-.44,-.01,.12)],[.28,.225,.24]),tube('l2',[(.34,0,.6),(.41,0,.3),(.44,-.01,.12)],[.28,.225,.24])],UND,voxel=.035)
armR=merge('armR',[tube('a1',[(-.44,0,1.27),(-.76,-.02,1.0),(-.9,-.08,.74),(-.9,-.14,.56)],[.2,.2,.2,.17])],UND,voxel=.03)
armL=merge('armL',[tube('a2',[(.44,0,1.27),(.8,-.02,1.08),(.94,-.14,.93)],[.2,.2,.2]),tube('a3',[(.94,-.14,.93),(.93,-.3,1.03),(.89,-.38,1.12)],[.2,.18,.15])],UND,voxel=.03)
# ---- hands
def grooves(o,cuts,w=.012,d=.022):
    me=o.data; 
    for v in me.vertices:
        p=o.matrix_world@v.co
        k=sum(max(0,1-abs(c(p))/w) for c in cuts); 
        if k: v.co-=v.normal*d*min(k,1)
hr=merge('handR',[ball('p',(-.9,-.2,.38),(.19,.145,.16))]+[ball('f',(-1.01+i*.088,-.27,.285-.012*(1-abs(i-1.2))),(.064,.085,.115)) for i in range(4)]+[tube('t',[(-.76,-.2,.46),(-.715,-.26,.38),(-.73,-.31,.31)],[.065,.058,.045])],SK,voxel=.014,smooth=5)
X,Y,Z=.88,-.45,1.2
hl=merge('handL',[ball('p',(X,Y+.02,Z),(.135,.12,.19)),ball('w',(X+.02,Y+.09,Z-.12),(.12,.12,.12))]+[tube('f',[(X+.1,Y-.05,Z+.115-i*.105),(X-.02,Y-.125,Z+.115-i*.105),(X-.125,Y-.06,Z+.115-i*.105)],[.056,.06,.056]) for i in range(3)]+[tube('t',[(X+.02,Y,Z+.14),(X+.035,Y-.02,Z+.24),(X+.03,Y-.01,Z+.34)],[.088,.08,.086])],SK,voxel=.014,smooth=4)
# ---- feet
for s in(-1,1): merge('foot',[ball('p',(s*.44,-.13,.1),(.28,.27,.135))]+[ball('t',(s*.44+(i-1.5)*.137,-.34+.022*abs(i-1.5),.085),(.086,.13,.098)) for i in range(4)],SK,voxel=.016,smooth=5)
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
        feature('eye',s*.15+dx,ez,.036*k,.06*k); b=ball('gl',on(s*.15+dx-.011,ez+.024,.012),(.008*k,.006,.011*k),mat('w','#FFFFFF',sss=0))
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
sn=merge('snow',[ball('s',(0,-.02,-.02),(1.0,.62,.045)),ball('s',(-.5,-.2,-.02),(.5,.3,.04)),ball('s',(.55,.1,-.02),(.5,.35,.04))],mat('snow','#F6F4FA',rough=.7,sss=.3),voxel=.03,smooth=8)
# ---- fur
bpy.context.view_layer.update(); K=N/40000
def comb_h(P,n):
    q=loc(P); d=np.stack([q[:,0]*1.1,q[:,1]*.5-.15*(q[:,1]<0),-np.ones(len(q))*.9],-1); return d@HRn.T
def face_open(q):  # flat-bottomed dome, as in the reference
    top=np.sqrt(np.clip(1-(q[:,0]/.345)**2,0,1)); return (q[:,1]<0)&(np.abs(q[:,0])<.345)&(q[:,2]<.0+.215*top+.018*np.sin(q[:,0]*38+.6))&(q[:,2]>-.165+.022*np.sin(q[:,0]*42)+.012*np.sin(q[:,0]*95+1))
hm=lambda P:~face_open(loc(P))
def hl_len(P):
    q=loc(P); L=np.full(len(P),.2); f=q[:,1]<-.05
    L=np.where(f&(q[:,2]>.05)&(q[:,2]<.3),.095,L); L=np.where(f&(q[:,2]<=.05)&(np.abs(q[:,0])>.3),.12,L); L=np.where(f&(q[:,2]<-.12),.13,L); return L
G=dict(radius=.0036,tip=.12,clump=.95,clump_tip=2.0,noise=.035,gravity=.1)
groom('f_head',head,HM,count=int(32000*K),length=hl_len,comb=comb_h,lift=.2,clump_n=380,mask=hm,seed=1,**G)
crown=lambda P:(loc(P)[:,2]>.34)&(loc(P)[:,1]<.12)
def crown_c(P,n): q=loc(P); return np.stack([-.8*np.ones(len(q)),-.35-1.2*(q[:,1]+.05),.9*np.ones(len(q))],-1)@HRn.T
groom('f_crown',head,HM,count=int(8000*K),length=.29,comb=crown_c,lift=.55,clump_n=20,mask=crown,seed=8,**{**G,'gravity':.02,'clump':.97,'clump_tip':.85})
def bl(P): L=np.full(len(P),.24); L=np.where(P[:,2]<.62,.15,L); L=np.where(P[:,2]>1.3,.1,L); L=np.where(P[:,2]<.3,np.clip(P[:,2]*.55,.05,.2),L); return L
groom('f_body',body,HM,count=int(56000*K),length=bl,lift=.16,clump_n=620,seed=2,mask=lambda P:P[:,2]>.06,**G)
groom('f_armR',armR,HM,count=int(19000*K),length=.22,comb=(-.25,-.05,-1),lift=.17,clump_n=230,seed=3,mask=lambda P:P[:,2]>.52,**G)
def ac(P,n): return np.stack([np.full(len(P),.25),np.zeros(len(P)),np.full(len(P),-1.)],-1)
groom('f_armL',armL,HM,count=int(19000*K),length=.22,comb=ac,lift=.17,clump_n=230,seed=6,mask=lambda P:~((P[:,1]<-.36)&(P[:,2]>1.1)),**G)
studio(target=(.05,0,1.06),size=env('SIZE',480),samples=env('SPP',28),threads=env('THREADS',4),yaw=env('YAW',-4.),height=1.5,lens=110,key=262)
bpy.context.scene.cycles.max_bounces=14
bpy.context.scene.world.node_tree.nodes['Background'].inputs[1].default_value=.5
if 'TURN' in os.environ:
    a,b,n=map(int,os.environ['TURN'].split(',')); e=link(bpy.data.objects.new('orbit',None)); bpy.context.view_layer.update()
    for o in list(bpy.data.objects):
        if o.type in('CAMERA','LIGHT'): mw=o.matrix_world.copy(); o.parent=e; o.matrix_world=mw
    os.makedirs('turn',exist_ok=True)
    for f in range(a,b): e.rotation_euler=(0,0,2*math.pi*f/n); render(f'turn/{f:02d}.png',bg='#9AD4FF')
else: render(env('OUT','p.png'),bg='#9AD4FF')
