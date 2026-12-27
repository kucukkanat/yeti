"""Renders a clip on the graphics chip of a Mac, with the Blender app instead of the bpy package. About 2 s a frame on an M3 Pro.
    CLIP=chest OUT=out/chest SIZE=440 SPP=14 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python gpu.py
SCRIPT=golem.py or penguin.py for the others.
The first frame ever takes minutes, while the chip is prepared. Needs scikit-image beside these files:
    /Applications/Blender.app/Contents/Resources/5.3/python/bin/python3.13 -m pip install --target site scikit-image"""
import os,sys,time
here=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,here); sys.path.append(os.path.join(here,'site'))
import bpy,lib
ready=[]
def render(path,bg=None):
    if not ready:   # after the scene was reset, which also forgets the preferences
        p=bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type='METAL'; p.get_devices()
        for d in p.devices: d.use=d.type=='METAL'
        bpy.context.scene.cycles.device='GPU'; ready.append(1)
    t=time.time(); bpy.context.scene.render.filepath=os.path.abspath(path); bpy.ops.render.render(write_still=True); print('rendered',path,round(time.time()-t,1),'s',flush=True)
lib.render=render
f=os.path.join(here,os.environ.get('SCRIPT','rig.py')); exec(compile(open(f).read(),f,'exec'),{'__name__':'__main__','__file__':f})
