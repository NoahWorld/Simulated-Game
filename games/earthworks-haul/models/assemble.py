"""Build the complete native haul site from the EX220, expanded yard and H26 assemblies."""
import bpy
import math
from pathlib import Path
from mathutils import Vector

root = Path(bpy.data.filepath).resolve().parent.parent
scene = bpy.context.scene
scene.name = "岭口土场 · 双车运输"
yard_collection = bpy.data.collections.new("施工现场")
scene.collection.children.link(yard_collection)
with bpy.data.libraries.load(str(root / "models" / "yard.blend"), link=False) as (source, dest):
    dest.objects = source.objects
for obj in dest.objects:
    if obj and obj.type not in {'CAMERA', 'LIGHT'}:
        yard_collection.objects.link(obj)
truck_collection=bpy.data.collections.new("H26 六轮自卸车")
scene.collection.children.link(truck_collection)
with bpy.data.libraries.load(str(root/"models"/"haul-truck.blend"),link=False) as (source,dest):
    dest.objects=source.objects
for obj in dest.objects:
    if obj and obj.type not in {'CAMERA','LIGHT'}:
        truck_collection.objects.link(obj)
        if obj.name.startswith('TruckRoot'):
            obj.location=(5.86,3.4,0)
for name in ("BucketFill", "SoilClod"):
    proto = bpy.data.objects.get(name)
    if proto:
        proto.hide_viewport = True
        proto.hide_render = True
for part in ("Boom", "Stick", "Bucket"):
    for mesh_name, target_name in ((part+"Barrel", part+"HydB"), (part+"Rod", part+"HydA")):
        obj = bpy.data.objects.get(mesh_name)
        target = bpy.data.objects.get(target_name)
        if obj and target and not obj.constraints:
            c = obj.constraints.new('DAMPED_TRACK')
            c.name = "油缸追踪"; c.target = target; c.track_axis = 'TRACK_X'
world = bpy.data.worlds.new("工地日光")
scene.world=world
world.use_nodes=True
nodes=world.node_tree.nodes
sky=nodes.new('ShaderNodeTexEnvironment')
sky.image=bpy.data.images.load(str(root/'dist'/'assets'/'yard-light.hdr'))
sky.image.pack()
bg=nodes.get('Background')
bg.inputs['Strength'].default_value=.72
coords=nodes.new('ShaderNodeTexCoord')
mapping=nodes.new('ShaderNodeMapping')
mapping.inputs['Rotation'].default_value[2]=-.09
world.node_tree.links.new(coords.outputs['Generated'],mapping.inputs['Vector'])
world.node_tree.links.new(mapping.outputs['Vector'],sky.inputs['Vector'])
photo=nodes.new('ShaderNodeTexEnvironment')
photo.image=bpy.data.images.load(str(root/'dist'/'assets'/'yard-horizon.webp'))
photo.image.pack()
world.node_tree.links.new(mapping.outputs['Vector'],photo.inputs['Vector'])
visible=nodes.new('ShaderNodeBackground')
world.node_tree.links.new(photo.outputs['Color'],visible.inputs['Color'])
light_path=nodes.new('ShaderNodeLightPath')
mix=nodes.new('ShaderNodeMixShader')
world.node_tree.links.new(light_path.outputs['Is Camera Ray'],mix.inputs[0])
world.node_tree.links.new(bg.outputs[0],mix.inputs[1])
world.node_tree.links.new(visible.outputs[0],mix.inputs[2])
world.node_tree.links.new(mix.outputs[0],nodes.get('World Output').inputs['Surface'])
world.node_tree.links.new(sky.outputs['Color'], bg.inputs['Color'])
sun_data=bpy.data.lights.new("侧上方日光",'SUN')
sun_data.energy=2.8; sun_data.color=(1,.87,.72); sun_data.angle=math.radians(1.6)
sun=bpy.data.objects.new("工地日光",sun_data); scene.collection.objects.link(sun)
sun.location=(24.7,-14.65,19.45)
sun.rotation_euler=(Vector((1,0,0))-sun.location).to_track_quat('-Z','Y').to_euler()
camera_data=bpy.data.cameras.new("外部观察视角")
camera=bpy.data.objects.new("外部观察视角",camera_data); scene.collection.objects.link(camera)
camera.location=(-7.9,15.3,7.40); target=Vector((2.6,1.15,1.65))
camera.rotation_euler=(target-camera.location).to_track_quat('-Z','Y').to_euler()
camera_data.lens=36; camera_data.clip_end=320; scene.camera=camera
scene.render.engine='CYCLES'; scene.cycles.samples=24; scene.cycles.use_denoising=True
scene.render.resolution_x=1600; scene.render.resolution_y=1000; scene.render.resolution_percentage=100
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':
            view=area.spaces.active; view.region_3d.view_perspective='PERSP'
            view.region_3d.view_location=target; view.region_3d.view_rotation=camera.rotation_euler.to_quaternion()
            view.region_3d.view_distance=(camera.location-target).length
            view.lens=41; view.clip_end=320; view.overlay.show_overlays=False
            view.shading.type='MATERIAL'; view.shading.use_scene_lights=True; view.shading.use_scene_world=True
            view.shading.show_shadows=True; view.shading.show_cavity=True
bpy.context.preferences.filepaths.save_version=0
bpy.ops.file.pack_all()
output=root/'岭口土场.blend'
bpy.ops.wm.save_as_mainfile(filepath=str(output),compress=True)
result={"file":str(output),"objects":len(scene.objects),"packed_images":sum(bool(im.packed_file) for im in bpy.data.images)}
