"""Default avatars: the yeti's head and scarf in many colour combinations. One is picked from each account's public key.
    OUT=out/flock .venv/bin/python flock.py"""
import os; os.environ.setdefault('SNOW','0')
from yeti import *
#        fur        skin       scarf
FLOCK=[('#F6EFEC','#667894','#B03A14'),('#F2C9D6','#8A4B74','#2F6FE0'),('#BFE3CF','#2F7A69','#F0A21E'),('#C9BDF2','#5B4BA8','#F28C5C'),('#F4DDA6','#8C5A3C','#1F8A86'),('#BBD9F5','#33589C','#D6336C'),
 ('#4B4F63','#A9B4CC','#E8C547'),('#F3B79B','#7A3B34','#3B57D9'),('#DCE6A8','#5E7336','#8A3FC0'),('#F6EFEC','#C98A74','#1E8A63'),('#A7DDDB','#1F5E70','#E4572E'),('#E9A3B4','#5A2F4E','#F1E3C8'),
 ('#D9CBB8','#6E5440','#C2143C'),('#8F9BD6','#2B2F66','#F7B733'),('#F6EFEC','#4F8A7B','#7D4FD1'),('#6B4A3A','#D7A98C','#4FA3E0'),('#F5D0A9','#4A5A8C','#D9438A'),('#B7C4C9','#3E5561','#EE6C4D'),
 ('#F2E27C','#9A5B1E','#2447E8'),('#D3A7E8','#6E2F8A','#2FB58A'),('#9FD3A6','#7A4B2E','#D63A3A'),('#F6EFEC','#8B6FC0','#E3A008'),('#E6B8A2','#4B7A8C','#5B2A86'),('#5C7A74','#CFE3DA','#F28BB0')]
def recolor(fur,skin,scarf):
    n=HM.node_tree.nodes; c=np.array(lin(fur)); [x for x in n if x.type=='BSDF_HAIR_PRINCIPLED'][0].inputs['Color'].default_value=tuple(c)
    [x for x in n if x.type=='BSDF_DIFFUSE'][0].inputs[0].default_value=tuple(c*[.95,.94,.95,1]); [x for x in n if x.type=='EMISSION'][0].inputs[0].default_value=tuple(c)
    UND.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=tuple(c)
    r=[x for x in SK.node_tree.nodes if x.type=='VALTORGB'][0].color_ramp.elements; k=np.array(lin(skin)); lum=k[:3]@[.21,.72,.07]; g=max(0,.30-lum)*1.5; k[:3]=k[:3]*(1+1.6*g)+g*.42   # dark faces swallow the eyes at 40 px
    r[0].color=(*(k[:3]*[.22,.24,.34]),1); r[1].color=tuple(k); r[2].color=(*np.minimum(k[:3]*1.12,1),1)
    m=[x for x in SC.node_tree.nodes if x.type=='MIX'][0]; w=np.array(lin(scarf)); m.inputs[6].default_value=(*(w[:3]*.5),1); m.inputs[7].default_value=(*np.minimum(w[:3]*1.15,1),1)
stage(); cam=bpy.context.scene.camera; cam.data.lens=250; at=Vector((-.035,0,1.83)); cam.rotation_euler=(at-cam.location).to_track_quat('-Z','Y').to_euler()
for o in list(bpy.data.objects):   # only the bust
    if o.name.startswith(('hand','foot','sc3','fr','Plane','f_ank','f_wri')): o.hide_render=True
out=env('OUT','out/flock'); os.makedirs(out,exist_ok=True); only=os.environ.get('ONLY')
for i,v in enumerate(FLOCK):
    p=f'{out}/{i:02d}.png'
    if os.path.exists(p) or (only and str(i) not in only.split(',')): continue
    recolor(*v); render(p,bg='#EEF2FA')
