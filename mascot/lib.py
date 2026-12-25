"""Shared Blender toolkit. Run scripts with: $BL script.py  (see README.md). Z is up, character faces -Y, stands on z=0, about 2.2 units tall."""
import bpy, math, os, sys, time, warnings, numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
warnings.filterwarnings('ignore')
def lin(h): return tuple((int(h[i:i+2],16)/255)**2.2 for i in (1,3,5))+(1.,)
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True); return bpy.context.scene
def link(o): bpy.context.scene.collection.objects.link(o); return o
def mat(name,color,rough=.45,sss=.12,coat=0.,sheen=0.,color_fn=None):
    """Soft vinyl/skin material. color '#hex'. Set coat=1, rough=.05, sss=0 for glossy eyes. Uses the mesh colour attribute 'Col' if color is None."""
    m=bpy.data.materials.new(name); m.use_nodes=True; nt=m.node_tree; b=nt.nodes['Principled BSDF']
    if color is None:
        a=nt.nodes.new('ShaderNodeVertexColor'); a.layer_name='Col'; nt.links.new(a.outputs[0],b.inputs['Base Color'])
    else: b.inputs['Base Color'].default_value=lin(color)
    b.inputs['Roughness'].default_value=rough; b.inputs['Subsurface Weight'].default_value=sss; b.inputs['Subsurface Radius'].default_value=(.25,.12,.09); b.inputs['Subsurface Scale'].default_value=.25
    b.inputs['Coat Weight'].default_value=coat; b.inputs['Coat Roughness'].default_value=.03; b.inputs['Sheen Weight'].default_value=sheen; return m
def hair_mat(name,color,rough=.35,radial=.55,random=.12,coat=0.):
    m=bpy.data.materials.new(name); m.use_nodes=True; nt=m.node_tree; nt.nodes.clear()
    b=nt.nodes.new('ShaderNodeBsdfHairPrincipled'); b.parametrization='COLOR'; b.inputs['Color'].default_value=lin(color)
    b.inputs['Roughness'].default_value=rough; b.inputs['Radial Roughness'].default_value=radial; [setattr(b.inputs[k],'default_value',v) for k,v in (('Random Color',random),('Random Roughness',.1),('Coat',coat)) if k in b.inputs]
    o=nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(b.outputs[0],o.inputs[0]); return m
def ball(name,loc,scale,m=None,rot=(0,0,0),seg=64):
    """UV-sphere ellipsoid. scale=(x,y,z) radii."""
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg,ring_count=seg//2,radius=1,location=loc,rotation=rot); o=bpy.context.object; o.name=name; o.scale=scale
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True); bpy.ops.object.shade_smooth()
    if m: o.data.materials.append(m)
    return o
def tube(name,pts,radii,m=None,res=24):
    """Smooth tapered tube along pts (horns, arms, fangs, sculpted locks, whiskers). Rounded ends."""
    c=bpy.data.curves.new(name,'CURVE'); c.dimensions='3D'; c.bevel_depth=1; c.bevel_resolution=8; c.use_fill_caps=True; c.resolution_u=res
    P=np.array(pts,float); s=c.splines.new('NURBS'); s.points.add(len(P)-1); s.order_u=min(4,len(P)); s.use_endpoint_u=True
    for q,p,r in zip(s.points,P,radii): q.co=(*p,1); q.radius=r
    o=link(bpy.data.objects.new(name,c)); o=to_mesh(o)
    if m: o.data.materials.append(m)
    ends=[(P[0],radii[0]),(P[-1],radii[-1])]
    for i,(p,r) in enumerate(ends):
        if r>.004: b=ball(f'{name}_cap{i}',tuple(p),(r,)*3,m,seg=32); b.parent=o
    return o
def to_mesh(o):
    bpy.context.view_layer.update(); dg=bpy.context.evaluated_depsgraph_get(); me=bpy.data.meshes.new_from_object(o.evaluated_get(dg)); n=o.name; mw=o.matrix_world.copy(); bpy.data.objects.remove(o)
    q=link(bpy.data.objects.new(n,me)); q.matrix_world=mw
    for p in me.polygons: p.use_smooth=True
    return q
def merge(name,objs,m=None,voxel=.03,smooth=12):
    """Fuse overlapping parts into one smooth sculpted skin (voxel remesh + smoothing). Children of objs (tube caps) are included."""
    allo=[]; 
    for o in objs: allo+= [o]+list(o.children)
    bpy.ops.object.select_all(action='DESELECT')
    for o in allo: mw=o.matrix_world.copy(); o.parent=None; o.matrix_world=mw; o.select_set(True)
    bpy.context.view_layer.objects.active=allo[0]
    if len(allo)>1: bpy.ops.object.join()
    o=bpy.context.object; o.name=name; bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    r=o.modifiers.new('r','REMESH'); r.mode='VOXEL'; r.voxel_size=voxel; r.use_smooth_shade=True
    s=o.modifiers.new('s','CORRECTIVE_SMOOTH' if False else 'SMOOTH'); s.iterations=smooth; s.factor=.5
    u=o.modifiers.new('u','SUBSURF'); u.levels=u.render_levels=1
    o=to_mesh(o); o.data.materials.clear()
    if m: o.data.materials.append(m)
    return o
def paint(o,fn):
    """Vertex colours: fn(x,y,z arrays)->(N,3) linear rgb. Use with mat(name,None)."""
    n=len(o.data.vertices); v=np.empty(n*3,'f'); o.data.vertices.foreach_get('co',v); v=v.reshape(-1,3); rgb=np.asarray(fn(v[:,0],v[:,1],v[:,2]),'f')
    a=o.data.color_attributes.new('Col','FLOAT_COLOR','POINT'); a.data.foreach_set('color',np.c_[rgb,np.ones(n)].astype('f').ravel())
def unit(v): return v/np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1e-9)
GROOMS=[]  # every groom, so the rig can move the strands
def groom(name,o,m,count=60000,length=.3,comb=(0,0,-1),lift=.45,gravity=.25,clump=.7,clump_n=900,mask=None,noise=.05,radius=.0035,tip=.15,points=9,seed=0,avoid=None,clump_tip=1.6):
    """Real hair curves on mesh o (world space). length: number or fn(P)->(N,). comb: vector or fn(P,N)->(N,3) desired lay direction (projected to the surface).
    lift 0..1: how much roots stand out from the skin. gravity bends towards -Z. clump 0..1 pulls tips to lock centres; clump_n = number of locks. mask fn(P)->bool or 0..1 density keep.
    noise: strand wobble. radius: root radius (keep .002-.006). avoid: list of mesh objects hair must not enter. Returns the hair object."""
    rng=np.random.default_rng(seed); me=o.data; me.calc_loop_triangles(); nv=len(me.vertices); V=np.empty(nv*3,'f'); me.vertices.foreach_get('co',V); V=V.reshape(-1,3); N=np.empty(nv*3,'f'); me.vertices.foreach_get('normal',N); N=N.reshape(-1,3)
    M=np.array(o.matrix_world); V=V@M[:3,:3].T+M[:3,3]; N=unit(N@np.linalg.inv(M[:3,:3])); T=np.empty(len(me.loop_triangles)*3,'i'); me.loop_triangles.foreach_get('vertices',T); T=T.reshape(-1,3)
    A=np.linalg.norm(np.cross(V[T[:,1]]-V[T[:,0]],V[T[:,2]]-V[T[:,0]]),axis=1)
    def sample(k):
        i=rng.choice(len(T),k,p=A/A.sum()); a,b=rng.random((2,k)); f=a+b>1; a[f],b[f]=1-a[f],1-b[f]; w=np.c_[1-a-b,a,b][:,:,None]; P=(V[T[i]]*w).sum(1); n=unit((N[T[i]]*w).sum(1))
        if mask is not None: keep=np.asarray(mask(P),float)>rng.random(k); P,n=P[keep],n[keep]
        return P,n
    def want(k):
        Ps,ns,got=[],[],0
        for _ in range(60):
            p,n=sample(max(k,4000)); Ps.append(p);ns.append(n);got+=len(p)
            if got>=k: break
        return np.concatenate(Ps)[:k],np.concatenate(ns)[:k]
    def guide(P,n):
        c=np.asarray(comb(P,n) if callable(comb) else np.tile(np.array(comb,float),(len(P),1)),float); c=unit(c-n*(c*n).sum(1,keepdims=True)); return unit(c*(1-lift)+n*lift)
    P,n=want(count); k=len(P); L=(np.asarray(length(P),float) if callable(length) else np.full(k,float(length)))*rng.uniform(.8,1.08,k)
    CP,Cn=want(clump_n); CL=np.asarray(length(CP),float) if callable(length) else np.full(len(CP),float(length)); CL=CL*rng.uniform(.8,1.2,len(CP))
    from mathutils.kdtree import KDTree
    kd=KDTree(len(CP)); [kd.insert(p,i) for i,p in enumerate(CP)]; kd.balance(); ci=np.array([kd.find(p)[1] for p in P])
    t=np.linspace(0,1,points)
    def shape(P,n,L): d=guide(P,n); return P[:,None]+d[:,None]*(L[:,None]*t)[:,:,None]+np.array([0,0,-1.])*(gravity*L[:,None]*t**2)[:,:,None]
    X=shape(P,n,L); G=shape(CP,Cn,CL)[ci]; w=(clump*t**clump_tip)[None,:,None]; X=X*(1-w)+G*w
    ph=rng.random((k,3))*6.28; fr=rng.uniform(3,7,(k,1)); X+=noise*L[:,None,None]*np.stack([np.sin(fr*t+ph[:,[j]])-np.sin(ph[:,[j]]) for j in range(3)],-1)*t[None,:,None]
    dg=bpy.context.evaluated_depsgraph_get()
    for q in [o]+list(avoid or []):
        qm=q.matrix_world; vs=[qm@v.co for v in q.data.vertices]; bv=BVHTree.FromPolygons(vs,[tuple(p.vertices) for p in q.data.polygons])
        F=X[:,1:].reshape(-1,3)
        for i,x in enumerate(F):
            h=bv.find_nearest(x,.5)
            if h[0] is not None:
                d=(Vector(x)-h[0]).dot(h[1])
                if d<.008: F[i]=np.array(h[0]+h[1]*.01)
        X[:,1:]=F.reshape(k,points-1,3)
    c=bpy.data.hair_curves.new(name); c.add_curves([points]*k); c.attributes['position'].data.foreach_set('vector',X.astype('f').ravel()); r=c.attributes.get('radius') or c.attributes.new('radius','FLOAT','POINT'); r.data.foreach_set('value',np.tile(radius*(1-(1-tip)*t**1.5),k).astype('f')); c.materials.append(m)
    h=link(bpy.data.objects.new(name,c)); GROOMS.append(dict(obj=h,X=X.copy(),clump=ci,src=o.name)); return h
def studio(target=(0,0,1.08),dist=9.5,yaw=-14,height=2.0,lens=98,size=500,samples=40,key=360,threads=2):
    """Camera, soft key from upper left, cool fill, rim, sky, shadow catcher. yaw in degrees turns the camera around the character."""
    sc=bpy.context.scene; T=Vector(target); a=math.radians(yaw); f=Matrix.Rotation(a,3,'Z')
    def area(n,loc,e,s,col=(1,1,1)):
        l=bpy.data.lights.new(n,'AREA'); l.energy=e; l.size=s; l.color=col; o=link(bpy.data.objects.new(n,l)); o.location=f@Vector(loc); o.rotation_euler=(T-o.location).to_track_quat('-Z','Y').to_euler(); return o
    area('key',(-3.2,-4.2,5),key,2.6,(1,.965,.92)); area('fill',(4.5,-3.5,2),key*.22,4,(.82,.9,1)); area('rim',(2.5,4,4.2),key*.75,2.2,(.9,.95,1)); area('rim2',(-3.5,3.5,3),key*.35,2.2)
    w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; b=w.node_tree.nodes['Background']; b.inputs[0].default_value=(.82,.89,1,1); b.inputs[1].default_value=.5
    bpy.ops.mesh.primitive_plane_add(size=40); p=bpy.context.object; p.is_shadow_catcher=True
    cd=bpy.data.cameras.new('cam'); cd.lens=lens; co=link(bpy.data.objects.new('cam',cd)); co.location=f@Vector((0,-dist,height)); co.rotation_euler=(T-co.location).to_track_quat('-Z','Y').to_euler(); sc.camera=co
    r=sc.render; r.engine='CYCLES'; sc.cycles.device='CPU'; sc.cycles.samples=samples; sc.cycles.use_denoising=True; sc.cycles.use_adaptive_sampling=True; sc.cycles.adaptive_threshold=.03; sc.cycles.max_bounces=8; sc.cycles.transparent_max_bounces=8; r.film_transparent=True; r.resolution_x=r.resolution_y=size; r.threads_mode='FIXED'; r.threads=threads; sc.view_settings.view_transform='Standard'
def render(path,bg='#FF9F7D'):
    """Writes path (transparent PNG) and path_bg.png (on a flat colour, for looking at)."""
    t=time.time(); bpy.context.scene.render.filepath=os.path.abspath(path); bpy.ops.render.render(write_still=True)
    from PIL import Image
    a=Image.open(path).convert('RGBA'); b=Image.new('RGBA',a.size,bg); b.alpha_composite(a); b.convert('RGB').save(path.replace('.png','_bg.png')); print('rendered',path,round(time.time()-t,1),'s')
def env(k,d): return type(d)(os.environ.get(k,d))
