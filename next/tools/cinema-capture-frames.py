import concurrent.futures, json, pathlib, re, subprocess, urllib.parse, urllib.request
root=pathlib.Path("next/media/cinema")
rows=json.loads(pathlib.Path("next/tools/cinema-missing-frames.json").read_text())
def capture(row):
    u=urllib.parse.urlparse(row["url"])
    out=root/("c100-fallback-"+row["id"]+".jpg")
    try:
        if u.hostname=="dimkazantsev.github.io" and re.fullmatch(r"/ORG/next/media/cinema/clip-0[34]\.webm",u.path):
            src=str(root/pathlib.PurePosixPath(u.path).name)
            offset=5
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
        cmd=["ffmpeg","-nostdin","-hide_banner","-loglevel","error","-y","-ss",str(offset),"-i",src,"-frames:v","1","-vf","scale='min(1280,iw)':-2","-q:v","3",str(out)]
        result=subprocess.run(cmd,capture_output=True,timeout=45)
        if result.returncode or not out.exists() or out.stat().st_size<3000:
            raise ValueError("Frame extraction failed")
        return {**row,"file":out.name,"seconds":offset}
    except Exception as exc:
        out.unlink(missing_ok=True)
        return {**row,"error":type(exc).__name__+": "+str(exc)[:150]}
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    results=list(pool.map(capture,rows))
pathlib.Path("next/tools/cinema-captured-frames.json").write_text(json.dumps(results,ensure_ascii=False,indent=2)+"\n")
print("Captured",sum("file" in r for r in results),"of",len(results))
for r in results:
    print(r["title"],r.get("file",r.get("error")))
