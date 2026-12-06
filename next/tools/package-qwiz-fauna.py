"""Package the local avatar tiles and render the visual QA contact sheet.

Usage: python package-qwiz-fauna.py <raw PNG dir> <next/assets/fauna dir> <sheet.png>
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps
import re
import sys

src,out,sheet=[Path(x) for x in sys.argv[1:]]
out.mkdir(parents=True,exist_ok=True)
definition=Path(__file__).with_name("render-qwiz-fauna.py").read_text()
labels=[x.split("|")[1] for x in re.search('CATALOG="""([^"]+)',definition).group(1).splitlines()]
fontdir=Path('/usr/share/fonts/truetype/dejavu')
f=lambda size: ImageFont.truetype(str(fontdir/'DejaVuSans.ttf'),size)
fb=lambda size: ImageFont.truetype(str(fontdir/'DejaVuSans-Bold.ttf'),size)
canvas=Image.new("RGB",(1428,900),"#f6f1fc")
draw=ImageDraw.Draw(canvas)
draw.text((35,20),"QWIZ / ФАУНА",font=fb(29),fill='#322455')
draw.text((35,58),"50 разных персонажей • авторская 3D-серия",font=f(14),fill='#664d85')
draw.rounded_rectangle((1224,29,1392,66),radius=15,fill='#e8dfff')
draw.text((1253,39),"AVATARS · 01–50",font=fb(12),fill='#6641a4')
for i,label in enumerate(labels,1):
 key=f"fauna-{i:02d}"
 path=src/f"{key}.png"
 if not path.is_file(): continue
 original=Image.open(path).convert("RGB")
 if original.width!=original.height: raise ValueError(f"Non-square render {key}")
 tile=original.resize((144,144),Image.Resampling.LANCZOS)
 tile.save(out/f"{key}.webp","WEBP",quality=86,method=6)
 x=35+((i-1)%10)*136;y=91+((i-1)//10)*156
 draw.rounded_rectangle((x,y,x+125,y+145),radius=13,fill='#fff',outline='#e7dcf3',width=1)
 thumb=tile.resize((117,117),Image.Resampling.LANCZOS)
 mask=Image.new("L",thumb.size)
 ImageDraw.Draw(mask).rounded_rectangle((0,0,116,116),radius=10,fill=255)
 canvas.paste(thumb,(x+4,y+4),mask)
 draw.rounded_rectangle((x+7,y+8,x+29,y+23),radius=5,fill='#f6efff')
 draw.text((x+12,y+9),f'{i:02d}',font=fb(8),fill='#695485')
 draw.text((x+62,y+133),label,font=fb(10),fill='#3b2b51',anchor='mm')
canvas.save(sheet)
print(f"{len(list(out.glob('fauna-*.webp')))} portraits; {sum(p.stat().st_size for p in out.glob('fauna-*.webp'))} bytes")

