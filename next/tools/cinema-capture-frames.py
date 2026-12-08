import concurrent.futures, json, pathlib, re, subprocess, urllib.parse, urllib.request
root=pathlib.Path("next/media/cinema")
previous=json.loads(pathlib.Path("next/tools/cinema-captured-frames.json").read_text())
rows=[r for r in previous if not r.get("file")]
for r in rows: r.pop("error",None)
def capture(row):
    u=urllib.parse.urlparse(row["url"])
    out=root/("c100-fallback-"+row["id"]+".jpg")
    try:
        if u.hostname=="dimkazantsev.github.io" and re.fullmatch(r"/ORG/next/media/cinema/clip-0[34]\.webm",u.path):
            src=str(root/pathlib.PurePosixPath(u.path).name)
            offset=2
        elif u.hostname=="rutube.ru" and re.fullmatch(r"/play/embed/[0-9a-f]{32}",u.path):
            vid=u.path.rsplit("/",1)[1]
            api="https://rutube.ru/api/play/options/"+vid+"/?format=json"
            req=urllib.request.Request(api,headers={"User-Agent":"Mozilla/5.0","Accept":"application/json"})
            with urllib.request.urlopen(req,timeout=12) as response:
                data=json.load(response)
            src=(data.get("video_balancer") or {}).get("m3u8")
            if not src or not src.startswith("https://"):
                raise ValueError("No public HTTPS stream")
            offset=int(urllib.parse.parse_qs(u.query).get("t",["0"])[0])+5
        else:
            raise ValueError("Unsupported source")
        cmd=["ffmpeg","-nostdin","-hide_banner","-loglevel","error","-y","-ss",str(offset),"-rw_timeout","15000000","-i",src,"-frames:v","1","-vf","scale='min(1280,iw)':-2","-q:v","3",str(out)]
        result=subprocess.run(cmd,capture_output=True,timeout=80)
        if result.returncode or not out.exists() or out.stat().st_size<500:
            raise ValueError("Frame extraction failed")
        return {**row,"file":out.name,"seconds":offset}
    except Exception as exc:
        out.unlink(missing_ok=True)
        return {**row,"error":type(exc).__name__+": "+str(exc)[:150]}
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    results=[r for r in previous if r.get("file")]+list(pool.map(capture,rows))
pathlib.Path("next/tools/cinema-captured-frames.json").write_text(json.dumps(results,ensure_ascii=False,indent=2)+"\n")
print("Captured",sum("file" in r for r in results),"of",len(results))
for r in results:
    print(r["title"],r.get("file",r.get("error")))

# Cache externally sourced stills as JPEGs, so playback outages do not affect fallback.
external=json.loads(pathlib.Path("next/tools/cinema-external-stills.json").read_text())
def cache_still(r):
    import tempfile
    out=root/("c100-fallback-"+r["id"]+".jpg")
    if out.exists(): return {**r,"file":out.name}
    try:
        req=urllib.request.Request(r["frame"],headers={"User-Agent":"Mozilla/5.0","Accept":"image/*"})
        with urllib.request.urlopen(req,timeout=15) as response:
            data=response.read(12*1024*1024)
        with tempfile.NamedTemporaryFile() as tmp:
            tmp.write(data); tmp.flush()
            subprocess.run(["ffmpeg","-nostdin","-loglevel","error","-y","-i",tmp.name,"-frames:v","1","-vf","scale='min(1280,iw)':-2","-q:v","3",str(out)],check=True,capture_output=True,timeout=15)
        if out.stat().st_size<500: raise ValueError("Invalid still")
        return {**r,"file":out.name}
    except Exception as exc:
        out.unlink(missing_ok=True); return {**r,"error":type(exc).__name__}
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    cached=list(pool.map(cache_still,external))
pathlib.Path("next/tools/cinema-cached-stills.json").write_text(json.dumps(cached,ensure_ascii=False,indent=2)+"\n")
print("Cached",sum("file" in r for r in cached),"of",len(cached))
