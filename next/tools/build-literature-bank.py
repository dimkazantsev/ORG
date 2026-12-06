"""Create QWIZ import data from two reviewed public-domain excerpt arrays."""
import argparse, collections, hashlib, json, random, re, unicodedata
from pathlib import Path
from urllib.parse import urlsplit

def fold(s):
    return ' '.join(re.sub(r'[^\w]+', ' ', s.casefold().replace('ё','е')).split())

def prepare(source,scope):
    entries=json.loads(source.read_text())
    if isinstance(entries,dict):
        entries=entries.get('cards') or entries.get('entries')
    if len(entries)!=(300 if scope=='ru' else 100):
        raise ValueError((scope,len(entries)))
    result=[]
    for pos,item in enumerate(entries):
        def txt(k):
            v=item.get(k)
            return unicodedata.normalize('NFC',str(v)).strip() if v else ''
        excerpt='\n'.join(' '.join(line.split()) for line in txt('excerpt').splitlines() if line.strip())
        form=txt('format').casefold()
        if form=='verse':
            form='poetry'
        author,title=txt('author'),txt('title')
        if title.startswith('«') and title.endswith('»'):
            title=title[1:-1].strip()
        url=txt('source') or txt('source_url')
        country=txt('country') or txt('region')
        translation=txt('translation').rstrip('.')
        uid=hashlib.sha256(str((scope,fold(author),fold(title),fold(excerpt))).encode()).hexdigest()[:20]
        parsed=urlsplit(url)
        if not (author and title and parsed.scheme=='https' and parsed.netloc and parsed.path and ' ' not in url):
            raise ValueError((pos,'missing metadata',author,title,url))
        if not (50<=len(excerpt)<=620) or form not in ('prose','poetry'):
            raise ValueError((pos,'unexpected excerpt',len(excerpt),form,author,title))
        if form=='poetry' and len(excerpt.splitlines()) not in (5,6):
            raise ValueError((pos,'verse line count',author,title))
        units=int(item.get('count') or item.get('units') or (len(excerpt.splitlines()) if form=='poetry' else 0))
        if units not in (5,6) or (form=='poetry' and units!=len(excerpt.splitlines())):
            raise ValueError((pos,'uncertain or wrong text unit count',author,title,units))
        if scope=='world' and not(country and translation):
            raise ValueError((pos,'world context',author,title,country,translation))
        result.append(dict(id=uid,scope=scope,format=form,author=author,title=title,excerpt=excerpt,source=url,country=country,translation=translation,units=units))
    return result

def opt_groups(cards):
    rng=random.Random(6122026)
    groups=collections.defaultdict(list)
    for q in cards:
        groups[q['scope']].append(q)
    for group in groups.values():
        positions=list(range(4))*(len(group)//4)
        rng.shuffle(positions)
        # Close matches are usually plausible distractors. A name can't recur
        # twice in a choice list (including е/ё and punctuation variants).
        for q,correct in zip(group,positions):
            distractors={}
            for x in group:
                identity=fold(x['author'])
                if identity==fold(q['author']):continue
                strength=(3*(x['format']==q['format'])+2*(bool(q['country']) and x['country']==q['country'])+rng.random())
                if identity not in distractors or distractors[identity][0]<strength:
                    distractors[identity]=(strength,x['author'])
            choices=[a for _,a in sorted(distractors.values(),reverse=True)[:3]]
            rng.shuffle(choices)
            choices.insert(correct,q['author'])
            q.update(options=choices,correct=correct)
    # Interleave the 3:1 mix so linear classroom rounds include both scopes.
    a,b=groups['ru'],groups['world']
    return [card for i in range(100) for card in a[i*3:i*3+3]+[b[i]]]

def main():
    p=argparse.ArgumentParser()
    p.add_argument('ru',type=Path);p.add_argument('world',type=Path)
    p.add_argument('output',type=Path)
    cfg=p.parse_args()
    cards=prepare(cfg.ru,'ru')+prepare(cfg.world,'world')
    if len({fold(x['excerpt']) for x in cards})!=400:raise ValueError('Duplicate excerpts')
    cards=opt_groups(cards)
    cfg.output.mkdir(exist_ok=True,parents=True)
    for i in range(4):
        file=cfg.output/f'literature-{i+1:02}.json'
        file.write_text(json.dumps(cards[i*100:(i+1)*100],ensure_ascii=False,indent=1)+'\n')
    for scope in ('ru','world'):
        group=[x for x in cards if x['scope']==scope]
        print(scope,len(group),'authors',len({c['author'] for c in group}),
            'works',len({(c['author'],c['title']) for c in group}),'formats',collections.Counter(c['format'] for c in group))
    print('longest',max(len(c['excerpt']) for c in cards),'chars')
if __name__=='__main__':main()
