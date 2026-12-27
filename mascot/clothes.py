"""What he wears. dress(name) builds the clothes on the resting body before the rig is made, and takes away the fur under them.
spring: a crown of flowers. summer: sunglasses and shorts. autumn: raincoat and wellies. beanie. helmet: a miner's, with a lamp. night: pyjamas and a cap."""
from treasure import *
from lib import GROOMS
from mathutils.bvhtree import BVHTree
WORN=('spring','summer','autumn','beanie','helmet')
def pattern(name,kind,a,b,scale,rough=.85,coat=0.):
    m=mat(name,a,rough=rough,sss=0,sheen=.3,coat=coat); nt=m.node_tree; n=nt.nodes; at=n.new('ShaderNodeAttribute'); at.attribute_name='rest'; t=n.new('ShaderNodeTex'+kind); t.inputs['Scale'].default_value=scale; r=n.new('ShaderNodeValToRGB'); r.color_ramp.interpolation='CONSTANT'; e=r.color_ramp.elements; e[0].color=lin(b if kind=='Voronoi' else a); e[1].color=lin(a if kind=='Voronoi' else b); e[1].position=.30 if kind=='Voronoi' else .72
    if kind=='Wave': t.bands_direction='X'
    nt.links.new(at.outputs['Vector'],t.inputs['Vector']); nt.links.new(t.outputs[0],r.inputs[0]); nt.links.new(r.outputs[0],n['Principled BSDF'].inputs['Base Color']); return m
def garment(name,src,out,edges,m,flare=.0,wrinkle=.010):
    """cloth over a part of the body. edges: planes (point, direction into the cloth); it ends exactly on them"""
    me=src.data; V=verts(src); N=np.empty(len(V)*3,'f'); me.vertices.foreach_get('normal',N); N=N.reshape(-1,3).astype(float); T_=[tuple(p.vertices) for p in me.polygons]
    E=np.array([(p[i],p[(i+1)%len(p)]) for p in T_ for i in range(len(p))]); deg=np.maximum(np.bincount(E[:,0],minlength=len(V)),1)[:,None]
    for _ in range(14): S_=np.zeros_like(N); np.add.at(S_,E[:,0],N[E[:,1]]); N=unit(.4*N+.6*S_/deg)
    P=V+N*out+N*(wrinkle*(np.sin(V[:,2]*23+4*np.sin(V[:,0]*7+V[:,1]*5))+.6*np.sin(V[:,0]*31+V[:,2]*13)))[:,None]
    for _ in range(4): S_=np.zeros_like(P); np.add.at(S_,E[:,0],P[E[:,1]]); P=.5*P+.5*S_/deg
    d=np.full(len(P),9.)
    for a,n,*far in edges:   # far: the plane only counts this close to its point
        n=unit(np.array(n,float)); q=(P-a)@n; q=np.where(np.linalg.norm(P-a,axis=1)<far[0],q,9.) if far else q; f=np.clip(1-q/.16,0,1)*(q>-.05); P=P+N*(flare*f)[:,None]; P0=P; P=np.where((q<0)[:,None]&(q>-.05)[:,None],P-q[:,None]*n,P); d=np.minimum(d,q)
    F=[f for f in T_ if min(d[i] for i in f)>-.05 and max(d[i] for i in f)>0]; use=sorted({i for f in F for i in f}); ix={i:k for k,i in enumerate(use)}
    q=bpy.data.meshes.new(name); q.from_pydata(P[use].tolist(),[],[tuple(ix[i] for i in f) for f in F]); q.update(); o=link(bpy.data.objects.new(name,q)); a_=q.attributes.new('rest','FLOAT_VECTOR','POINT'); a_.data.foreach_set('vector',P[use].astype('f').ravel()); s=o.modifiers.new('s','SOLIDIFY'); s.thickness=.028; s.offset=0; s=o.modifiers.new('u','SUBSURF'); s.levels=s.render_levels=1; o=to_mesh(o); o.data.materials.append(m); return o
def shave(names,inside):
    """fur whose root is under cloth goes"""
    for g in GROOMS:
        if g['obj'].name.split('.')[0] in names: X=g['X']; k=inside(X[:,0]); X[k]=X[k][:,:1]-np.array([0,0,0]); g['X']=X
def cap_hair(M,keep=-.02,tip=.03):
    """a hat with its rim on the plane z=0 of M: no hair above it"""
    c=np.array(M.translation); up=np.array(M.to_3x3()@Vector((0,0,1)))
    for g in GROOMS:
        if g['src'].split('.')[0]!='head': continue
        X=g['X']; r=((X[:,0]-c)@up)>keep; X[r]=X[r][:,:1]*1.; t=((X-c)@up)>tip; X=np.where(t[...,None],X[:,:1],X); r=((X[:,0]-c)@up)>keep; X[r]=np.array(HC); g['X']=X
def cup(name,rx,ry,h,m,ribs=0,depth=.02,p=1.,thick=.05):
    vs,fs=[],[]; R=22; n=144
    for i in range(R):
        t=i/(R-1)*math.pi/2; c=math.cos(t)**p
        for q in np.linspace(0,2*math.pi,n+1)[:-1]: k=1+(depth*math.cos(q*ribs) if ribs else 0); vs.append((rx*c*k*math.sin(q),ry*c*k*math.cos(q),h*math.sin(t)))
    for i in range(R-1):
        for j in range(n): fs.append((i*n+j,i*n+(j+1)%n,(i+1)*n+(j+1)%n,(i+1)*n+j))
    me=bpy.data.meshes.new(name); me.from_pydata(vs,[],fs); me.update(); o=link(bpy.data.objects.new(name,me)); s=o.modifiers.new('s','SOLIDIFY'); s.thickness=thick; s.offset=1; o=to_mesh(o); o.data.materials.append(m); return o
def put(objs,M):
    bpy.context.view_layer.update()
    for o in objs:
        for q in [o]+list(o.children): q.matrix_world=M@q.matrix_world
        bpy.context.view_layer.update()
def wool(name,c): m=mat(name,c,rough=.95,sss=0,sheen=.5); nt=m.node_tree; n=nt.nodes; t=n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value=70; b=n.new('ShaderNodeBump'); b.inputs['Strength'].default_value=.5; b.inputs['Distance'].default_value=.01; k=n.new('ShaderNodeTexCoord'); nt.links.new(k.outputs['Object'],t.inputs['Vector']); nt.links.new(t.outputs[0],b.inputs['Height']); nt.links.new(b.outputs[0],n['Principled BSDF'].inputs['Normal']); return m
HAT=lambda z=.20,x=9,y=-9:Matrix.Translation((HC.x,HC.y+.05,HC.z+z))@Matrix.Rotation(math.radians(y),4,'Y')@Matrix.Rotation(math.radians(x),4,'X')
def part(n): return next(o for o in bpy.data.objects if o.type=='MESH' and o.name.split('.')[0]==n)
def ring_(rx,ry,r,m,name='brim',z=0.): a=np.linspace(0,2*math.pi,49); return tube(name,[(rx*math.sin(q),ry*math.cos(q),z) for q in a],[r]*49,m)
ARM=dict(R=((-.80,-.03,.95),(-.90,-.14,.56)),L=((.94,-.12,.95),(.90,-.36,1.08)))
def sleeves(m,out,t=.80,flare=.02):
    for s,o in(('R',part('armR')),('L',part('armL'))): a,b=[np.array(x) for x in ARM[s]]; at=a+(b-a)*t; R_=.27 if s=='L' else 9.; garment('gsl'+s,o,out,[(at,a-b,R_)],m,flare); shave(('f_arm'+s,)+(('f_wri',) if s=='R' else ()),lambda P,at=at,a=a,b=b,R_=R_:((P-at)@unit(a-b)>.03)|(np.linalg.norm(P-at,axis=1)>=R_))
def beanie(M,c1,c2,bob=False):
    A,B_=wool('bn1',c1),wool('bn2',c2); o=[cup('hatb',.525,.475,.40,A,28,.022),ring_(.535,.485,.078,B_)]; put(o,M); cap_hair(M); return o
def dress(w):
    if w=='spring':
        r=np.random.default_rng(3); M=HAT(.27,10,-8); LF=mat('leaf','#4E9A4A',rough=.6,sss=.1); C=[mat('pt%d'%i,c,rough=.7,sss=.25) for i,c in enumerate(('#FF9EC4','#FFFFFF','#FFD24D','#B79BF2','#FF7E6B'))]; Y_=mat('pc','#F2A41E',rough=.8,sss=0); os_=[ring_(.545,.515,.020,LF)]
        for i in range(19):
            a=2*math.pi*i/19; big=.068 if i%2 else .054; at=Matrix.Translation((.565*math.sin(a),-.535*math.cos(a),r.uniform(-.02,.03)))@Matrix.Rotation(a,4,'Z')@Matrix.Rotation(math.radians(62+r.uniform(-14,14)),4,'X')@Matrix.Rotation(r.uniform(0,6),4,'Z'); c=C[(i*2+i//5)%5]; f=[ball('petal',(big*math.cos(q),big*math.sin(q),0),(big*.74,big*.56,.020),c,rot=(0,-.35,q),seg=20) for q in np.linspace(0,2*math.pi,6)[:-1]]+[ball('petal',(0,0,.014),(big*.40,big*.40,.026),Y_,seg=16)]
            for s in(-1,1): f.append(ball('petal',(s*big*1.3,-big*.5,-.022),(big*.9,big*.36,.010),LF,rot=(0,0,s*.5),seg=16))
            put(f,at); os_+=f
        put(os_,M)
    if w=='summer':
        FR=mat('shade','#15151C',rough=.12,sss=0,coat=1.); sm=lambda s,x,z:hp(s*.158+x,-.455+.32*max(0,abs(s*.158+x)-.12),z)
        for s in(-1,1): o=ball('glasses',hp(s*.165,-.485,-.005),(.150,.040,.118),FR); o.rotation_euler=(HR@Matrix.Rotation(math.radians(s*15),3,'Z')).to_euler(); tube('glasses',[hp(s*.272,-.40,.035),hp(s*.41,-.28,.045),hp(s*.50,-.08,.05)],[.016]*3,FR,res=6)
        tube('glasses',[hp(-.05,-.468,.03),hp(0,-.482,.05),hp(.05,-.468,.03)],[.018]*3,FR,res=6)
        b=part('body'); garment('gbody',b,.075,[((0,0,.76),(0,0,-1)),((0,0,.31),(0,0,1))],pattern('trunks','Voronoi','#17A3A8','#FFF3DA',6.5),.025); shave(('f_body','f_ank'),lambda P:(P[:,2]<.76)&(P[:,2]>.35)); CO=mat('cord','#FFF3DA',rough=.9,sss=0); bv=BVHTree.FromPolygons([tuple(x) for x in verts(part('gbody'))],[tuple(p.vertices) for p in part('gbody').data.polygons]); f=lambda x,z:tuple(np.array(bv.ray_cast(Vector((x,-3,z)),Vector((0,1,0)))[0])+[0,-.012,0]); [tube('gbody',[f(0,.705),f(s*.05,.73),f(s*.075,.695),f(s*.02,.695),f(s*.055,.60)],[.012]*5,CO,res=6) for s in(-1,1)]
    if w in('autumn','night'):
        b=part('body')
        if w=='autumn':
            m=mat('rain','#F6B91E',rough=.32,sss=.05,coat=.5); garment('gbody',b,.095,[((0,0,.47),(0,0,1))],m,.06); sleeves(m,.085); shave(('f_body',),lambda P:P[:,2]>.50); BT=mat('btn','#7A4A22',rough=.5,sss=0,coat=.3); B2=mat('boot','#2B59C3',rough=.22,sss=0,coat=.7); SO=mat('sole','#F4E7CF',rough=.7,sss=0)
            for o in [o for o in bpy.data.objects if o.type=='MESH' and o.name.startswith('foot')]: bpy.data.objects.remove(o)
            for s in(-1,1): x=s*.44; o=merge('footboot',[ball('b',(x,-.13,.13),(.275,.345,.155)),ball('b',(x,.02,.22),(.262,.262,.20)),ball('b',(x,.02,.37),(.275,.275,.10))],B2,voxel=.02,smooth=6); so=merge('footsole',[ball('b',(x,-.13,.045),(.292,.362,.05))],SO,voxel=.02,smooth=2); [setattr(q,'co',Vector((q.co.x,q.co.y,max(q.co.z,.004)))) for q in so.data.vertices]
            shave(('f_ank','f_body'),lambda P:P[:,2]<.40)
        else:
            m=pattern('pyjama','Wave','#8FB4EA','#FBF6EC',5.2); garment('gbody',b,.080,[((0,0,.20),(0,0,1))],m,.03); sleeves(m,.075,.78,.03); shave(('f_body','f_ank'),lambda P:P[:,2]>.22); BT=mat('btn','#FBF6EC',rough=.4,sss=0,coat=.3)
        g=part('gbody'); bv=BVHTree.FromPolygons([tuple(x) for x in verts(g)],[tuple(p.vertices) for p in g.data.polygons])
        for z in(1.10,.88,.66):
            h=bv.ray_cast(Vector((-.02,-3,z)),Vector((0,1,0))); o=ball('gbody',tuple(np.array(h[0])+[0,-.006,0]),(.040,.018,.040),BT,seg=24)
    if w=='beanie': beanie(HAT(.17,10,-10),'#2B59C3','#F4E7CF')
    if w=='helmet':
        M=HAT(.17,7,-6); Y=mat('hard','#F4A81D',rough=.25,sss=0,coat=.7); GR=mat('lampcase','#3A4150',rough=.35,sss=0,coat=.4); LN=glowing('lens','#FFF1B8',3.); ST=mat('band','#5E3A1E',rough=.6,sss=0); o=[cup('hatb',.545,.505,.40,Y,p=.8,thick=.03),ring_(.565,.525,.030,Y)]
        pk=ball('hatb',(0,-.50,-.005),(.36,.20,.028),Y); pk.rotation_euler=(math.radians(9),0,0); o.append(pk)
        for x in(-.17,0,.17): o.append(tube('hatb',[(x*(.9),.505*math.cos(a)*(1-abs(x)*.25),.40*math.sin(a)*(1-abs(x)*.42)+.022) for a in np.linspace(.35,math.pi-.35,11)],[.030]*11,Y,res=6))
        lamp=[]
        for r_,d,z,m in((.115,.11,0,GR),(.092,.05,-.05,LN)): bpy.ops.mesh.primitive_cylinder_add(vertices=48,radius=r_,depth=d,location=(0,0,0),rotation=(math.pi/2,0,0)); q=bpy.context.object; bpy.ops.object.transform_apply(rotation=True); q.name='lamp'; q.location=(0,-.535+z,.17); v=q.modifiers.new('b','BEVEL'); v.width=.012; v.segments=3; v.limit_method='ANGLE'; q=to_mesh(q); q.data.materials.append(m); lamp.append(q)
        put(o+lamp,M); cap_hair(M)
    if w=='night':
        M=HAT(.17,10,-12); m=pattern('cap','Wave','#8FB4EA','#FBF6EC',3.2); W_=wool('fluff','#FBF6EC'); o=cup('hatb',.525,.475,.36,m); n=o.data.attributes.new('rest','FLOAT_VECTOR','POINT'); n.data.foreach_set('vector',verts(o).astype('f').ravel())
        t=tube('hatb',[(0,.0,.18),(.10,.02,.42),(.34,.02,.52),(.58,-.02,.40),(.68,-.06,.18)],[.36,.30,.20,.12,.05],m); a=t.data.attributes.new('rest','FLOAT_VECTOR','POINT'); a.data.foreach_set('vector',verts(t).astype('f').ravel()); put([o,t,ring_(.535,.485,.070,W_),ball('hatb',(.69,-.07,.09),(.105,)*3,W_)],M); cap_hair(M)
