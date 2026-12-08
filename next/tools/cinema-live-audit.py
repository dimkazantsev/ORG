"""Read-only check of production media URLs, no Supabase credentials required."""
import concurrent.futures, json, pathlib, re, subprocess, urllib.parse, urllib.request
rows=json.loads(pathlib.Path("next/tools/cinema-live-audit-manifest.json").read_text())
def get(url,limit=16000000):
    req=urllib.request.Request(url,headers={"User-Agent":"Mozilla/5.0","Accept":"*/*"})
    with urllib.request.urlopen(req,timeout=15) as r:
        return r.read(limit),r.headers.get("Content-Type","")
def frame(url):
    try:
        data,mime=get(url)
        if not mime.startswith("image/") or not data.startswith(b"\xff\xd8"): raise ValueError("not a JPEG")
        p=subprocess.run(["ffmpeg","-nostdin","-v","error","-f","image2pipe","-i","pipe:0","-frames:v","1","-f","null","-"],input=data,capture_output=True,timeout=10)
        if p.returncode: raise ValueError("JPEG decode failed")
        return "ok"
    except Exception as e: return type(e).__name__+": "+str(e)[:140]
def video(url):
    try:
        u=urllib.parse.urlparse(url)
        if u.hostname=="rutube.ru" and re.fullmatch(r"/play/embed/[0-9a-f]{32}",u.path):
            data,_=get("https://rutube.ru/api/play/options/"+u.path.rsplit("/",1)[1]+"/?format=json")
            stream=(json.loads(data).get("video_balancer") or {}).get("m3u8")
            if not stream or not stream.startswith("https://"): raise ValueError("no public stream")
            offset=int(urllib.parse.parse_qs(u.query).get("t",["0"])[0])+2
        elif u.hostname=="dimkazantsev.github.io" and re.fullmatch(r"/ORG/next/media/cinema/clip-0[34]\\.(webm|mp4)",u.path):
            stream=url;offset=2
        else: raise ValueError("unsupported source")
        p=subprocess.run(["ffmpeg","-nostdin","-v","error","-ss",str(offset),"-rw_timeout","12000000","-i",stream,"-frames:v","1","-f","null","-"],capture_output=True,timeout=45)
        if p.returncode: raise ValueError("decode failed")
        return "ok"
    except Exception as e: return type(e).__name__+": "+str(e)[:140]
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    frames={u:r for u,r in zip(sorted({x["frame"] for x in rows}),pool.map(frame,sorted({x["frame"] for x in rows})))}
    videos={u:r for u,r in zip(sorted({x["video"] for x in rows}),pool.map(video,sorted({x["video"] for x in rows})))}
result={"pairs":len(rows),"frames_total":len(frames),"frames_ok":sum(x=="ok" for x in frames.values()),"videos_total":len(videos),"videos_ok":sum(x=="ok" for x in videos.values()),"frame_failures":{u:r for u,r in frames.items() if r!="ok"},"video_failures":{u:r for u,r in videos.items() if r!="ok"}}
pathlib.Path("cinema-live-audit-result.json").write_text(json.dumps(result,ensure_ascii=False,indent=2))
print(json.dumps(result,ensure_ascii=False,indent=2))
if result["frames_ok"]!=result["frames_total"]: raise SystemExit(1)
