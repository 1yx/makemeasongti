"""Update the operator's live queue when assigning or preparing a small batch."""
from pathlib import Path
import json, sys, tempfile


def progress(chars='', stage='校正笔画', status='working'):
    def read(path):
        return json.loads(path.read_bytes()) if path.exists() else {}
    book=Path(__file__).resolve().parents[2]/'build/book_11062'
    base=book/'repairs'
    destination=book/'agents/drafts.json'
    destination.parent.mkdir(parents=True,exist_ok=True)
    jobs=read(base/'manifest.json')
    q=read(base/'records.json')
    keys=set(''.join((book/f'batches/{kind}.txt').read_text().strip()
                     for kind in ('empty','multi','hole')))-set('臖')
    skipped=sum(bool(read(book/f'layouts/done/{k}.json').get('cut'))
                for k in keys if k not in jobs)
    record=dict(stage=stage,task='空笔和断笔修订',total=len(keys)-skipped,
                done=len(q),changed=sum(bool(v.get('changed')) for v in q.values()),
                keys=chars[:8],status=status,skipped=skipped)
    with tempfile.NamedTemporaryFile('w',encoding='utf-8',dir=destination.parent,
                                     delete=False) as temp:
        json.dump(record,temp,ensure_ascii=False)
    Path(temp.name).replace(destination)
    print(record)


if __name__=='__main__':
    progress(*sys.argv[1:])
