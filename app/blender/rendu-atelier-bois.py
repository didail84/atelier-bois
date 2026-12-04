# Atelier Bois — rendu photoréaliste avec Blender (Cycles)
# Utilisation :
#   1) Dans Blender : onglet « Scripting » > Ouvrir ce fichier > Exécuter. Une fenêtre demande le fichier .glb
#      exporté par Atelier Bois (bouton « Exporter vers Blender / Twinmotion »).
#   2) En ligne de commande (c'est ce que fait l'application installée) :
#      blender -b --factory-startup -P rendu-atelier-bois.py -- scene.glb image.png 128 1920 1080
# Le script importe la maquette, règle le ciel physique, le soleil et la caméra d'Atelier Bois,
# choisit la carte graphique si possible, et calcule l'image avec débruitage.
import bpy, sys, os, math

def args():
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    return (a[0] if len(a) > 0 else None, a[1] if len(a) > 1 else None,
            int(a[2]) if len(a) > 2 else 128, int(a[3]) if len(a) > 3 else 1920, int(a[4]) if len(a) > 4 else 1080)

def gpu(sc):
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        for t in ('OPTIX', 'CUDA', 'HIP', 'METAL', 'ONEAPI'):
            try:
                prefs.compute_device_type = t
                prefs.get_devices()
                devs = [d for d in prefs.devices if d.type == t]
                if devs:
                    for d in prefs.devices:
                        d.use = True
                    sc.cycles.device = 'GPU'
                    print('Atelier Bois : calcul sur carte graphique', t)
                    return
            except Exception:
                pass
    except Exception:
        pass
    print('Atelier Bois : calcul sur le processeur')

def ciel(sc, sun):
    w = bpy.data.worlds.new('Ciel Atelier Bois'); sc.world = w; w.use_nodes = True
    nt = w.node_tree; bg = nt.nodes.get('Background') or nt.nodes.new('ShaderNodeBackground')
    sky = nt.nodes.new('ShaderNodeTexSky')
    for t in ('NISHITA', 'MULTIPLE_SCATTERING', 'SINGLE_SCATTERING', 'HOSEK_WILKIE'):
        try:
            sky.sky_type = t; break
        except Exception:
            continue
    if sun is not None:
        d = sun.matrix_world.to_quaternion() @ __import__('mathutils').Vector((0, 0, -1))
        elev = math.asin(max(-1, min(1, -d.z)))
        rot = math.atan2(-d.x, -d.y)
        for k, v in (('sun_elevation', max(elev, math.radians(3))), ('sun_rotation', rot)):
            try: setattr(sky, k, v)
            except Exception: pass
        try: sky.sun_disc = False
        except Exception: pass
    out = nt.nodes.get('World Output') or nt.nodes.new('ShaderNodeOutputWorld')
    nt.links.new(sky.outputs[0], bg.inputs['Color']); nt.links.new(bg.outputs[0], out.inputs['Surface'])
    bg.inputs['Strength'].default_value = 0.25 if getattr(sky, 'sky_type', '') in ('NISHITA', 'MULTIPLE_SCATTERING', 'SINGLE_SCATTERING') else 1.0

def main(glb=None, out=None, samples=128, W=1920, H=1080):
    if glb is None:
        print('Atelier Bois : indique le fichier .glb (voir en tête du script)'); return
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb)
    sc = bpy.context.scene
    cams = [o for o in sc.objects if o.type == 'CAMERA']
    if cams:
        sc.camera = cams[0]
    suns = [o for o in sc.objects if o.type == 'LIGHT' and o.data.type == 'SUN']
    for s in suns:
        s.data.energy = 4.0; s.data.angle = math.radians(1.2)
    ciel(sc, suns[0] if suns else None)
    sc.render.engine = 'CYCLES'; gpu(sc)
    sc.cycles.samples = samples
    try: sc.cycles.use_denoising = True
    except Exception: pass
    try: sc.cycles.use_adaptive_sampling = True
    except Exception: pass
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = W, H, 100
    for vt in ('AgX', 'Filmic', 'Standard'):
        try: sc.view_settings.view_transform = vt; break
        except Exception: continue
    sc.render.image_settings.file_format = 'PNG'
    sc.render.filepath = out or os.path.splitext(glb)[0] + '-rendu.png'
    bpy.ops.render.render(write_still=True)
    print('Atelier Bois : image enregistrée', sc.render.filepath)

if __name__ == '__main__':
    g, o, n, w, h = args()
    if g is None and not bpy.app.background:
        # Exécuté depuis l'interface de Blender : fenêtre de choix du fichier
        class ABImport(bpy.types.Operator):
            bl_idname = 'atelierbois.rendu'; bl_label = 'Rendu Atelier Bois (.glb)'
            filepath: bpy.props.StringProperty(subtype='FILE_PATH')
            def execute(self, ctx):
                main(self.filepath, None, n, w, h); return {'FINISHED'}
            def invoke(self, ctx, ev):
                ctx.window_manager.fileselect_add(self); return {'RUNNING_MODAL'}
        bpy.utils.register_class(ABImport)
        bpy.ops.atelierbois.rendu('INVOKE_DEFAULT')
    else:
        main(g, o, n, w, h)
