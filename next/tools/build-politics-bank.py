"""Assemble verified true/false cards from separate reviewed legal sets."""
import argparse,collections,hashlib,json,re,unicodedata
from pathlib import Path
from urllib.parse import urlsplit

def clean(x):
    return ' '.join(unicodedata.normalize('NFC',str(x or '')).split())
def fold(s):
    return ' '.join(re.sub(r'[^\w]+',' ',s.casefold().replace('ё','е')).split())
avoid=re.compile(r"\b(?:сво|лнр|днр|лнр|крым\w*|севастопол\w*|украин\w*|запорож\w*|херсон\w*|мобилизац\w*|санкци\w*|боев\w*|вооруж\w*|войн\w*|военн\w*|оборон\w*|экстремиз\w*|террори\w*|фсб|нато)\b|государственн\w* безопасност\w*|специальн\w+ военн\w+",re.I)

def main():
 p=argparse.ArgumentParser()
 for f in ['foundations','branches','elections','output']:p.add_argument(f,type=Path)
 a=p.parse_args()
 groups=[]
 for group in ('foundations','branches','elections'):
  rows=json.loads(getattr(a,group).read_text())
  assert isinstance(rows,list) and len(rows)==100,(group,len(rows))
  cards=[]
  for i,x in enumerate(rows):
   q={k:clean(x.get(k)) for k in ('claim','explanation','source','reference','section')}
   src=urlsplit(q['source']);host=(src.hostname or '').lower()
   assert src.scheme=='https' and (host.endswith('.gov.ru') or host in {'gov.ru','pravo.gov.ru','kremlin.ru','cikrf.ru','www.cikrf.ru','vsrf.ru','www.vsrf.ru','ksrf.ru','www.ksrf.ru','duma.gov.ru','council.gov.ru','prlib.ru','www.prlib.ru','www.mos.ru','mos.ru'}) and src.path,(group,i,q['source'])
   assert all(q.values()) and type(x.get('truth')) is bool,(group,i)
   assert 16<=len(q['claim'])<=325 and 12<=len(q['explanation'])<=800,(group,i,len(q['claim']),len(q['explanation']))
   assert re.search(r'ст(?:\.|атья|атьи|\b)\s*\d+',q['reference'],re.I),(group,i,q['reference'])
   assert not avoid.search(q['claim']+' '+q['explanation']),(group,i,q['claim'])
   id=hashlib.sha256(fold(q['claim']).encode()).hexdigest()[:20]
   cards.append(dict(**q,id=id,truth=x['truth'],group=group,correct=0 if x['truth'] else 1))
  assert sum(x['truth'] for x in cards)==50,group
  groups.append(cards)
 cards=[x for i in range(100) for x in [g[i] for g in groups]]
 assert len({x['id'] for x in cards})==300,'Duplicate or empty claim'
 a.output.mkdir(exist_ok=True,parents=True)
 for i in range(3):
  out=a.output/f'politics-{i+1:02}.json';out.write_text(json.dumps(cards[i*100:i*100+100],ensure_ascii=False,indent=1)+'\n')
 print('total',len(cards),'true',sum(x['truth'] for x in cards),'sections',dict(collections.Counter(x['section'] for x in cards)))
 print('source domains:',dict(collections.Counter(urlsplit(x['source']).hostname for x in cards)))
if __name__=='__main__':main()
