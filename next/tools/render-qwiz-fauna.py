"""QWIZ fauna. Original modeled clay-mascot portraits.
Usage: blender -b -t 8 --python render-qwiz-fauna.py -- <output> <from=1> <to=50>
Convert PNGs to WebP with Pillow, method 6 / quality 88.
"""
import bpy, math, random, sys, os
from mathutils import Vector
from math import sin, cos, radians, pi
CATALOG="""fennec|Фенек|sand|fox
arctic-fox|Песец|ice|fox
wolf|Волк|slate|fox
red-panda|Малая панда|copper|redpanda
raccoon|Енот|silver|raccoon
giant-panda|Большая панда|ice|panda
polar-bear|Белый медведь|ice|bear
brown-bear|Бурый медведь|honey|bear
lion|Лев|gold|lion
tiger|Тигр|orange|tiger
snow-leopard|Снежный барс|silver|leopard
lynx|Рысь|sand|lynx
jaguar|Ягуар|gold|leopard
caracal|Каракал|copper|lynx
black-panther|Чёрная пантера|ink|cat
rabbit|Кролик|cream|rabbit
squirrel|Белка|copper|squirrel
chipmunk|Бурундук|sand|chipmunk
hamster|Хомяк|cream|hamster
hedgehog|Ёж|sand|hedgehog
capybara|Капибара|honey|capybara
beaver|Бобр|copper|beaver
otter|Выдра|honey|otter
koala|Коала|slate|koala
wombat|Вомбат|sand|wombat
kangaroo|Кенгуру|copper|kangaroo
llama|Лама|cream|llama
goat|Козлёнок|chalk|goat
ram|Баран|sand|ram
deer|Олень|honey|deer
giraffe|Жираф|gold|giraffe
zebra|Зебра|ice|zebra
elephant|Слон|lilac|elephant
rhino|Носорог|slate|rhino
hippo|Бегемот|lilac|hippo
wild-boar|Кабан|honey|boar
gorilla|Горилла|ink|gorilla
orangutan|Орангутан|orange|orangutan
lemur|Лемур|silver|lemur
sloth|Ленивец|sand|sloth
seal|Тюлень|slate|seal
walrus|Морж|honey|walrus
penguin|Пингвин|ink|penguin
owl|Сова|sand|owl
puffin|Тупик|ink|puffin
toucan|Тукан|ink|toucan
parrot|Ара|orange|parrot
flamingo|Фламинго|pink|flamingo
frog|Лягушка|jade|frog
axolotl|Аксолотль|pink|axolotl""".splitlines()
# base, pale cheek, dark marks; sweater, backdrop set below
P={
'fox':('df7832','fff1d9','302334'),'sand':('d79b5c','fff0d0','5a3739'),'ice':('f5f2eb','fffaf2','262639'),
'slate':('7c8eae','d9dee7','33354b'),'copper':('bd5933','ffe0ae','422731'),'silver':('a5a8b7','f6eae1','413846'),
'honey':('a77454','e8b988','4d2d31'),'gold':('e8ad43','ffedc9','6e3930'),'orange':('ec7430','fff0d1','46303a'),
'ink':('393145','bfa8bd','201a2a'),'cream':('e5c7ad','fff2d8','705255'),'chalk':('dfd4cb','fff9f0','69545a'),
'lilac':('8e85b2','d7bedc','4c4161'),'pink':('ed82a4','ffd0ce','882a59'),'jade':('5eb482','e7ed9f','285e62')}
BG=['e6dcff','d3f2f0','ffe8cb','f5dfeb','dfe8ff','f6e9ff','d8f2df','ffe3da','e5daf7','d2eafa']
SW=['6948bb','2e8794','3d62b3','b14969','698044','614bbb','b86b47','3d71aa','843f88','348566']
COL=('e5be45','b2cf45','9c783f','59b3bb','aa775a','5585c8')
def rgb(h):
 return tuple((int(h[i:i+2],16)/255)**2.1 for i in (0,2,4))
mats={}
def material(h,r=.38,ss=.045):
 k=(h,r,ss)
 if k in mats:return mats[k]
 m=bpy.data.materials.new(h);m.diffuse_color=(*rgb(h),1);m.use_nodes=True
 p=m.node_tree.nodes.get('Principled BSDF')
 p.inputs['Base Color'].default_value=(*rgb(h),1)
 p.inputs['Roughness'].default_value=r
 p.inputs['Subsurface Weight'].default_value=ss
 m.diffuse_color=(*rgb(h),1);mats[k]=m;return m
def setmat(o,c,smooth=True):
 o.data.materials.append(c)
 if smooth and o.type=='MESH':
  for f in o.data.polygons:f.use_smooth=True
 return o
def ell(x,y,z,a,b,c,mat,tilt=0):
 bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=16,location=(x,y,z))
 o=bpy.context.object;o.scale=(a,b,c);o.rotation_euler.y=radians(tilt);return setmat(o,mat)
def tube(points,mat,sides=12,root=0):
 # smooth Catmull–Rom centerline + tapered profile, capped
 w=[(Vector(p[:3]),p[3]) for p in points]; samples=[]
 for i in range(len(w)-1):
  a,b,c,d=[w[k][0] for k in (max(0,i-1),i,i+1,min(len(w)-1,i+2))]
  for j in range(8):
   t=j/8; v=.5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t*t*t)
   r=w[i][1]*(1-t)+w[i+1][1]*t; samples.append((v,r))
 samples.append(w[-1]);verts=[];faces=[]
 for i,(v,r) in enumerate(samples):
  axis=(samples[min(i+1,len(samples)-1)][0]-samples[max(i-1,0)][0]).normalized()
  s=axis.cross(Vector((0,1,0))).normalized()
  if s.length<.01:s=axis.cross(Vector((0,0,1))).normalized()
  t=axis.cross(s)
  for j in range(sides):
   an=2*pi*j/sides;verts.append(v+r*(cos(an)*s+sin(an)*t))
  if i:
   off=i*sides
   for j in range(sides):
    k=(j+1)%sides;faces.append((off+j,off+k,off+k-sides,off+j-sides))
 faces+=[tuple(reversed(range(sides))),tuple(range(len(verts)-sides,len(verts)))]
 mesh=bpy.data.meshes.new('Soft mesh');mesh.from_pydata(verts,[],faces);mesh.update()
 o=bpy.data.objects.new('Hand-shaped detail',mesh);bpy.context.collection.objects.link(o);return setmat(o,mat)
def petal(x,y,z,w,l,tilt,c,inner=None):
 o=ell(x,y,z,w,.15,l,c,tilt)
 if inner:
  dx=sin(radians(tilt))*.13; dz=cos(radians(tilt))*.1
  ell(x+dx,y-.111,z+dz,w*.64,.075,l*.67,inner,tilt)
 return o
def pointed(x,y,z,w,l,s,c,inner):
 tube([(x,y,z-.07,w),(x+s*w*.1,y,z+l*.39,w*.8),(x+s*w*.45,y+.015,z+l*.76,w*.38),(x+s*w*.61,y+.035,z+l,.012)],c)
 if inner:tube([(x,y-.126,z+.035,w*.53),(x+s*w*.13,y-.117,z+l*.41,w*.44),(x+s*w*.46,y-.03,z+l*.77,.01)],inner)
def where(x,z,a=.82,b=.6,cz=1.60,cy=.07,c=.68):
 return cy-b*math.sqrt(max(.06,1-(x/a)**2-((z-cz)/c)**2))
def spot(x,z,w,h,c,a=.82,b=.6,cz=1.60,cy=.07,tilt=0):
 y=where(x,z,a,b,cz,cy)
 o=ell(x,y,z,w,.058,h,c,tilt)
 # rotate each disk so it follows curved forehead
 o.rotation_euler.z=-x*.66
 return o
def spotrow(seq,c,a=.82,b=.6,cz=1.6,cy=.07):
 for x,z,w,h,tilt in seq:spot(x,z,w,h,c,a,b,cz,cy,tilt)
def eye(x,y,z,r,iris,tilt=0):
 black=material('231827',.26,0);cream=material('fff8e8',.33,0)
 ell(x,y+.017,z,r*1.19,.12,r*1.22,black,tilt)
 ell(x,y-.054,z-.008,r*1.03,.095,r*1.06,cream,tilt)
 ell(x+.011,y-.119,z+.007,r*.83,.077,r*.91,iris,tilt)
 ell(x+.017,y-.175,z+.013,r*.66,.045,r*.73,black,tilt)
 ell(x-.042,y-.208,z+.07,r*.29,.026,r*.29,cream)
 ell(x+.057,y-.211,z-.052,r*.12,.012,r*.12,cream)
def nose(x,y,z,w,h,c):
 ell(x,y,z,w,.115,h,c)
 ell(x-w*.21,y-.101,z+h*.42,w*.35,.024,h*.19,material('d4ad9b',.25,.02))
def mouth(z,y,w=.21):
 brown=material('442737',.61)
 tube([(-w,y+.026,z+.036,.010),(-w*.50,y,z-.028,.018),(0,y-.017,z-.046,.020),(w*.50,y,z-.024,.017),(w,y+.031,z+.045,.009)],brown)
def pair(fn):
 for s in (-1,1):fn(s)
def ring(xs,ys,zs,rad,thick,mat):
 return tube([(xs+cos(i*pi/12)*rad,ys+sin(i*pi/12)*rad*.68,zs,thick) for i in range(25)],mat)
def getscene():
 s=bpy.context.scene
 s.render.engine=os.environ.get('QWIZ_ENGINE','CYCLES')
 s.render.resolution_x=s.render.resolution_y=int(os.environ.get('QWIZ_RES','216'))
 s.render.resolution_percentage=100
 s.render.image_settings.file_format='PNG';s.render.image_settings.color_mode='RGB'
 if s.render.engine=='CYCLES':
  s.cycles.samples=int(os.environ.get('QWIZ_SAMPLES','96'));s.cycles.use_denoising=False
  s.cycles.adaptive_threshold=.027
  s.cycles.max_bounces=5
 s.world.use_nodes=True
 s.world.node_tree.nodes.get('Background').inputs[0].default_value=(.40,.44,.6,1)
 s.world.node_tree.nodes.get('Background').inputs[1].default_value=.33
 s.view_settings.view_transform='AgX'
 s.view_settings.look='AgX - Medium High Contrast'
 return s
def aim(o,pos):
 o.rotation_euler=(Vector(pos)-o.location).to_track_quat('-Z','Y').to_euler()
def area(pos,watts,size,c,target):
 bpy.ops.object.light_add(type='AREA',location=pos);o=bpy.context.object
 o.data.energy=watts;o.data.shape='DISK';o.data.size=size;o.data.color=rgb(c);aim(o,target)
def setup(bg,n):
 bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
 s=bpy.context.scene
 bpy.ops.object.camera_add(location=(1.13,-9.6,2.35));cam=bpy.context.object
 cam.data.type='ORTHO';cam.data.ortho_scale=2.69
 tall=n in (16,26,27,29,30,31,34,48)
 if tall:cam.data.ortho_scale=3.0
 if n in (33,50):cam.data.ortho_scale=2.90
 aim(cam,(0,0,1.55 if tall else 1.48));s.camera=cam
 bpy.ops.mesh.primitive_plane_add(size=200,location=(0,2.55,1.50),rotation=(pi/2,0,0))
 setmat(bpy.context.object,material(bg,.85,0),False)
 area((-3.4,-4.1,5.5),510,4.5,'fff0dd',(0,0,1.27))
 area((2.8,-3.15,3.0),215,4.2,'e7edff',(0,0,1.24))
 area((.65,1.53,4.0),520,2.0,'ffe7e4',(0,.0,1.53))
def jacket(coat,white,dark,n):
 # Rounded shoulders, hood, soft cuffs; 12 different complementary studio colors.
 ell(0,.16,.49,1.05,.53,.47,coat)
 ell(0,.20,.786,.72,.45,.38,coat)
 ell(0,-.001,.731,.717,.478,.241,coat)
 ring(0,.05,.868,.64,.071,coat)
 if n%3!=1:
  cord=material('e9ccec' if n%2 else 'fff1de',.58)
  for s in (-1,1):
   tube([(s*.28,-.46,.741,.019),(s*.29,-.48,.60,.020),(s*.24,-.50,.49,.020),(s*.24,-.50,.45,.019)],cord)
  ell(.48,-.39,.51,.097,.029,.099,material('f3cf74',.38),-18)
def fur_tuft(typ,c,dark):
 if typ in {'bear','capybara','hippo','rhino','frog','elephant','seal','walrus','orca','axolotl','penguin','puffin'}:return
 for dx,h in [(-.16,.22),(.035,.30),(.20,.21)]:
  tube([(dx,.08,2.19,.10),(dx-.04,.054,2.19+h*.52,.074),(dx+.055,.04,2.18+h,.008)],dark if typ=='lynx' and dx<0 else c)
def limb_horn(x,y,z,tip,basis,horn):
 tube([(x,y,z,basis),(x+tip*.43,y+.02,z+.23,.075),(x+tip,y+.058,z+.44,.018)],horn)
def create(n,line):
 code,name,palette,t=line.split('|'); base,cream,ink=P[palette]
 body=material(base);trim=material(cream,.50);dark=material(ink,.49)
 pink=material('e79491' if palette!='pink' else 'dc5e99',.40)
 creamM=material('fff0dc',.50)
 horn=material('d9b297',.52)
 noseM=material('31222d',.29,0)
 iris=material(COL[(n*5)%6],.23)
 coat=material(SW[(n-1)%10],.46)
 if t in {'redpanda','raccoon','lemur','panda','owl','puffin','penguin','toucan'}:
  dark=material('302938',.46)
 setup(BG[(n-1)%10],n)
 jacket(coat,trim,dark,n)
 # Family-specific shape proportions give distinct profiles at 36–144 px.
 a,b,c,cz=.815,.60,.68,1.59
 if t in {'rabbit','llama','giraffe','deer','kangaroo'}:a,b,c,cz=.66,.53,.73,1.58
 if t in {'hippo','frog','wombat','koala','seal','walrus'}:a,b,c,cz=.91,.59,.60,1.56
 if t in {'elephant','rhino','gorilla'}:a,b,c=.88,.63,.72
 if t in {'flamingo','parrot','toucan','puffin','penguin','owl'}:a,b,c,cz=.76,.61,.67,1.62
 if t=='axolotl':a,b,c=.89,.51,.58
 earx=a*.73
 # Distinct ears, antlers, gills, crest, mane, or facial outline.
 if t in {'fox','redpanda','cat','tiger','leopard','lynx','squirrel','chipmunk'}:
  er={'fox':.47,'redpanda':.29,'cat':.43,'tiger':.26,'leopard':.26,'lynx':.50,'squirrel':.35,'chipmunk':.24}[t]
  if code=='fennec':er=.62
  if code=='arctic-fox':er=.27
  if t in {'tiger','leopard','redpanda'}:pair(lambda s:petal(s*earx,.04,2.08,.23,er+.03,s*29,dark,pink if t=='tiger' else trim))
  else:pair(lambda s:pointed(s*earx,.055,2.045,.242,er,s,body,trim if t in {'fox','lynx'} else pink))
  if t=='lynx':pair(lambda s:tube([(s*(earx+.09),.068,2.39,.085),(s*(earx+.17),.08,2.57,.049),(s*(earx+.24),.10,2.76,.005)],dark))
 elif t in {'bear','panda','raccoon','lion','wombat','lemur','hamster','hedgehog','beaver','otter','capybara','gorilla','orangutan','hippo','rhino','boar','sloth','koala'}:
  if t=='koala':
   pair(lambda s:petal(s*.78,.043,1.94,.418,.41,s*23,body,trim))
   pair(lambda s:petal(s*.84,-.10,1.95,.30,.31,s*27,trim,pink))
  elif t=='boar':pair(lambda s:pointed(s*.55,.03,2.07,.29,.49,s,body,pink))
  elif t in {'rhino','hippo','capybara'}:
   pair(lambda s:petal(s*.68,.01,2.08,.135,.235,s*32,body,pink))
  else:
   rr=.235 if t in {'bear','panda','raccoon','lion'} else .18
   pair(lambda s:petal(s*earx,.05,2.08,rr,rr*1.18,s*28,dark if t in {'panda','gorilla','raccoon'} else body,pink if t in {'hamster','gorilla','lion','lemur'} else trim))
 if t in {'rabbit','kangaroo','llama','deer','goat','ram','giraffe','zebra'}:
  er={'rabbit':.69,'kangaroo':.54,'llama':.48,'deer':.38,'goat':.29,'ram':.24,'giraffe':.26,'zebra':.43}[t]
  angle={'rabbit':16,'kangaroo':27,'llama':27,'deer':50,'goat':72,'ram':57,'giraffe':61,'zebra':36}[t]
  pair(lambda s:petal(s*(earx+.05),.075,2.18+er*.26,.18 if t in {'rabbit','llama','giraffe'} else .25,er,s*angle,body,pink))
 if t in {'deer','giraffe','goat','ram','zebra'}:
  for s in (-1,1):
   if t=='deer':
    tube([(s*.38,.23,2.10,.106),(s*.53,.24,2.38,.079),(s*.66,.24,2.66,.056),(s*.65,.27,2.97,.014)],horn)
    tube([(s*.56,.24,2.45,.065),(s*.68,.22,2.57,.055),(s*.89,.25,2.7,.016)],horn)
    tube([(s*.63,.245,2.62,.05),(s*.56,.19,2.73,.04),(s*.48,.14,2.83,.011)],horn)
   if t=='giraffe':
    tube([(s*.29,.085,2.10,.105),(s*.32,.067,2.41,.076),(s*.36,.055,2.64,.067)],body);ell(s*.36,.05,2.65,.137,.126,.126,dark)
   if t=='goat':limb_horn(s*.30,.14,2.15,s*.33,.129,horn)
   if t=='ram':
    tube([(s*.39,.16,2.20,.18),(s*.71,.22,2.27,.173),(s*.94,.16,1.99,.142),(s*.89,-.015,1.68,.127),(s*.70,-.072,1.63,.082),(s*.60,-.1,1.8,.014)],horn)
    for z0,x0,rad in [(2.13,.88,.145),(2.01,.93,.134),(1.89,.93,.125),(1.76,.88,.113)]:
     ell(s*x0,.105,z0,rad,.165,.025,trim)
  if t=='zebra':
   for k in range(7):petal((k-3)*.078,.24,2.28-.006*k,.086,.29-k*.012,-12,dark)
 if t=='elephant':
  for s in (-1,1):
   ell(s*.90,.17,1.63,.50,.18,.68,body,s*19);ell(s*.99,.045,1.64,.33,.13,.51,pink,s*26)
 if t=='hedgehog':
  for k in range(16):
   angle=-.65+k*2*pi/16
   x,y,z=.76*sin(angle),.24,1.61+.64*cos(angle)
   tube([(x,y,z,.16),(x*1.27,y+.05,1.61+(z-1.61)*1.25,.111),(x*1.43,y+.10,1.61+(z-1.61)*1.34,.007)],dark)
 if t in {'lion','orangutan'}:
  for j in range(13):
   an=j*2*pi/13;ell(.73*sin(an),.13,1.60+.64*cos(an),.30,.31,.38,dark if t=='lion' else body,math.degrees(an))
 if t=='axolotl':
  for s in (-1,1):
   for i in range(3):
    z=1.53+i*.23
    tube([(s*.68,.005,z,.12),(s*1.02,.04,z+.06,.087),(s*1.24,.08,z+.21,.019)],pink)
    for j in range(3):
     ell(s*(.98+j*.12),.045,z+.11+j*.049,.15,.10,.061,body,s*(-35+j*10))
 if t in {'flamingo','parrot','owl'}:
  for j in range(4):
   petal((j-1.65)*.17,.065,2.22,.14,.24+j*.02,-18+j*18,body if j%2 else dark)
 if t=='flamingo':
  tube([(0,.09,.47,.31),(-.12,.08,.87,.28),(-.29,.04,1.10,.28),(0,.06,1.49,.34)],body)
 if t=='squirrel':
  tube([(.55,.39,.45,.32),(.99,.50,.81,.36),(1.06,.62,1.37,.39),(.77,.63,1.78,.35),(.53,.59,1.87,.042)],body)
 if t=='beaver':petal(.84,.38,.95,.36,.61,35,dark)
 if t=='lemur':
  for j in range(7):ell(.91+.03*j,.49,.63+.145*j,.23,.19,.137,dark if j%2 else trim,18)
 ell(0,.072,cz,a,b,c,body)
 # Sculpted cheek lobes and layered color masks.
 if t in {'fox','redpanda','raccoon','cat','tiger','leopard','lynx','lion','bear','squirrel','chipmunk','otter','hedgehog','beaver','hamster','kangaroo','rabbit','capybara','zebra','deer','llama','goat','ram','giraffe'}:
  for s in (-1,1):
   wx=.355 if t in {'fox','tiger','lynx','redpanda'} else .284
   ell(s*a*.38,-.404,1.335,wx,.258,.209,trim,s*-12)
   if t in {'fox','redpanda','lynx'}:ell(s*.55,-.279,1.42,.26,.207,.167,trim,s*-25)
 if t in {'raccoon','panda','lemur','sloth'}:
  for s in (-1,1):ell(s*a*.426,-.448,1.72,.267,.129,.255,dark,s*-21)
 if t in {'redpanda','puffin','penguin','toucan','parrot','owl'}:
  for s in (-1,1):
   elx=a*(.38 if t in {'owl','parrot'} else .37)
   ell(s*elx,-.429,1.68,.31,.192,.35 if t in {'penguin','puffin','owl'} else .25,trim,s*(-15 if t=='penguin' else 14))
  if t=='redpanda':spot(0,1.93,.17,.24,body,a,b,cz,.072)
 if t in {'tiger','zebra','chipmunk','leopard','giraffe','deer'}:
  if t in {'tiger','zebra','chipmunk'}:
   for s in (-1,1):
    for xx,zz,dx,dz in [(.26,2.12,.11,.11),(.48,2.01,.15,.069),(.67,1.91,.12,.059),(.70,1.56,.13,.045)]:
     if t=='chipmunk' and xx>.48:continue
     z0=zz if t!='zebra' else zz+.027
     tube([(s*(xx-dx),where(s*(xx-dx),z0+.005,a,b,cz)+.005,z0+.005,.011),(s*xx,where(s*xx,z0,a,b,cz)+.01,z0,.047),(s*(xx+dx*.63),where(s*(xx+dx*.63),z0+dz,a,b,cz)+.011,z0+dz,.017)],dark)
   if t in {'tiger','zebra'}:spot(0,2.13,.078,.116,dark,a,b,cz,.072)
  else:
   for s in (-1,1):
    for x,z,r,turn in [(.16,1.99,.037,-28),(.40,2.04,.057,21),(.56,1.93,.047,-25),(.65,1.81,.040,22),(.62,1.45,.052,15),(.56,1.35,.035,-12),(.28,2.13,.04,11)]:
     m=trim if t=='deer' else dark
     if t=='giraffe':r*=1.72
     spot(s*x,z,r,r*.83,m,a,b,cz,.072,s*turn)
 if t in {'hippo','boar','gorilla','orangutan','walrus','seal','frog'}:
  for s in (-1,1):
   if t in {'hippo','boar','walrus','seal'}:
    ell(s*.29,-.454,1.29,.41,.27,.238,trim if t in {'walrus','seal'} else body)
   if t in {'gorilla','orangutan'}:
    ell(s*.265,-.417,1.49,.38,.26,.34,trim if t=='orangutan' else dark)
   if t=='frog':ell(s*.46,-.026,1.97,.325,.40,.327,body)
 if t in {'beaver','rabbit','hamster','hippo'}:
  for s in (-1,1):ell(s*.075,-.647,1.191,.080,.095,.155 if t in {'beaver','hippo'} else .100,creamM,s*4)
 if t in {'boar','elephant','walrus'}:
  for s in (-1,1):
   if t=='boar':pts=[(s*.50,-.57,1.22,.094),(s*.65,-.64,1.30,.083),(s*.69,-.64,1.48,.010)]
   if t=='elephant':pts=[(s*.40,-.52,1.41,.097),(s*.52,-.72,1.28,.079),(s*.52,-.82,1.35,.010)]
   if t=='walrus':pts=[(s*.35,-.61,1.36,.108),(s*.42,-.70,1.10,.089),(s*.45,-.695,.88,.016)]
   tube(pts,creamM)
 if t=='rhino':
  tube([(0,-.44,1.42,.217),(0,-.61,1.54,.18),(0,-.67,1.79,.108),(0,-.61,1.94,.012)],creamM)
  tube([(0,-.44,1.78,.12),(0,-.49,1.94,.082),(0,-.47,2.05,.009)],horn)
 if t=='elephant':
  tube([(0,-.42,1.58,.238),(0,-.59,1.43,.217),(-.04,-.72,1.17,.177),(.04,-.88,1.02,.148),(.18,-.96,1.14,.136),(.21,-1.02,1.24,.126)],body)
  ell(.21,-1.099,1.23,.082,.037,.062,dark)
 elif t in {'owl','puffin','penguin','toucan','parrot','flamingo'}:
  yellow=material('f5ab39' if t!='flamingo' else 'f2a2a3',.34)
  if t=='toucan':
   tube([(0,-.39,1.57,.24),(.065,-.69,1.54,.255),(.18,-.93,1.47,.19),(.35,-1.08,1.41,.106)],yellow)
   ell(.38,-1.06,1.394,.127,.109,.135,dark,-28)
  elif t=='puffin':
   tube([(0,-.43,1.54,.225),(.006,-.70,1.51,.222),(.10,-.87,1.39,.10)],yellow)
   ell(.023,-.63,1.46,.19,.054,.15,material('d75845',.42),-12)
  elif t=='flamingo':
   tube([(0,-.42,1.54,.222),(.08,-.68,1.51,.186),(.19,-.91,1.42,.17),(.20,-.87,1.22,.047)],yellow)
   tube([(.14,-.86,1.43,.145),(.20,-.91,1.34,.119),(.19,-.87,1.20,.024)],dark)
  else:
   tube([(0,-.44,1.53,.17 if t!='parrot' else .25),(.00,-.68,1.50,.129 if t!='parrot' else .225),(.04,-.78,1.36,.027 if t!='parrot' else .066)],yellow if t!='parrot' else dark)
  if t=='penguin':
   spotrow([(-.40,1.49,.121,.056,0),(.40,1.49,.121,.056,0)],material('f29361'),a,b,cz)
  if t=='parrot':
   for s in (-1,1):
    petal(s*.54,.107,1.32,.237,.49,s*32,material('2b9caa'),None)
    petal(s*.64,.088,1.25,.128,.34,s*35,material('526dd2'),None)
 elif t not in {'frog','axolotl'}:
  if t=='boar':
   ell(0,-.675,1.41,.36,.155,.204,pink);pair(lambda s:ell(s*.116,-.812,1.44,.057,.027,.069,dark))
  elif t=='hippo':
   pair(lambda s:ell(s*.20,-.675,1.45,.052,.029,.045,dark))
  elif t=='koala':
   ell(0,-.566,1.52,.19,.15,.25,noseM);ell(-.04,-.692,1.61,.058,.028,.093,material('a18391'),-17)
  elif t!='rhino':
   if t in {'gorilla','orangutan'}:ell(0,-.602,1.49,.205,.097,.114,dark)
   else:nose(0,-.638,1.44,.141 if t not in {'capybara','deer','giraffe'} else .169,.077,noseM)
 if t not in {'toucan','flamingo','puffin','penguin','owl','parrot','elephant','boar','walrus'}:
  mouth(1.21 if t not in {'frog','axolotl'} else 1.40,-.623 if t not in {'frog','axolotl'} else -.471,.244 if t in {'frog','axolotl','hippo'} else .178)
 if t in {'frog','axolotl','seal','hamster','otter','sloth','rabbit','fox','capybara','deer','lemur'}:
  for s in (-1,1):
   xx=a*.61; z=1.44 if t not in {'frog','axolotl'} else 1.5
   spot(s*xx,z,.108,.058,pink,a,b,cz,.04,s*12)
 if t in {'seal','walrus','otter','redpanda','cat','tiger','rabbit','beaver','leopard'}:
  for s in (-1,1):
   for k in range(3):
    x=s*(.24+k*.083); ell(x,-.65+k*.025,1.39-(k%2)*.041,.022,.015,.022,dark)
 if t in {'capybara','hamster','wombat','bear','otter','seal','sloth','gorilla','orangutan','hippo','walrus','beaver'}:
  fur_tuft(t,body,dark)
 elif t not in {'goat','ram','deer','giraffe','zebra','rhino','llama','elephant','frog','axolotl','puffin','toucan','penguin','parrot','flamingo'}:
  fur_tuft(t,body,dark)
 sx=a*(.48 if t in {'giraffe','deer','kangaroo','llama','rabbit'} else .43)
 ez=1.78 if t not in {'frog','hippo','rhino'} else (2.00 if t=='frog' else 1.72)
 er=.163 if t not in {'owl','frog','capybara','hippo','walrus','elephant','toucan','parrot'} else {'owl':.195,'frog':.207,'capybara':.127,'hippo':.139,'walrus':.132,'elephant':.148,'toucan':.146,'parrot':.146}[t]
 ey=-.549
 if t in {'panda','redpanda','penguin','puffin','raccoon','owl','lemur','sloth','parrot'}:ey=-.605
 if t=='axolotl':ey=-.473;ez=1.69
 if t=='frog':sx=.46;ey=-.44
 for s in (-1,1):
  eye(s*sx,ey,ez,er,iris,s*6)
  if t in {'cat','tiger','lion','orangutan','wolf','fox','raccoon','capybara','wombat','sloth','axolotl'} and t not in {'panda'}:
   tube([(s*(sx-.09),ey+.044,ez+er*1.25,.012),(s*sx,ey+.029,ez+er*1.39,.027),(s*(sx+.106),ey+.069,ez+er*1.33,.012)],dark)
 random.seed(n)

if __name__=='__main__':
 args=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
 out=args[0] if args else '/tmp/qwiz-fauna/png'; first=int(args[1]) if len(args)>1 else 1; end=int(args[2]) if len(args)>2 else len(CATALOG)
 os.makedirs(out,exist_ok=True);scene=getscene()
 for n in range(first,end+1):
  path=os.path.join(out,f'fauna-{n:02d}.png')
  if os.path.isfile(path):continue
  create(n,CATALOG[n-1]);scene.render.filepath=path;bpy.ops.render.render(write_still=True)
  print('FAUNA_COMPLETE',n,CATALOG[n-1],flush=True)

