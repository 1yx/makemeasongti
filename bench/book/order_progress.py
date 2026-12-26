"""Publish a single atomic progress file for the rolling additional-glyph review."""
from argparse import ArgumentParser

from order_roll import BOOK, ROOT, FINAL, ORDER, read, save, omit


def main():
    ap=ArgumentParser(description=__doc__)
    ap.add_argument("keys",nargs="?",default="")
    ap.add_argument("--status",choices=["working","waiting","done"],default="working")
    ap.add_argument("--checked",type=int,default=0)
    opts=ap.parse_args()
    avoid=omit()
    all_keys={p.stem for p in (BOOK/"first/glyphs").glob("*.json")}-avoid
    seen=set(read(ROOT/"records.json")).intersection(all_keys)
    changes=set(read(ROOT/"changes.json")).intersection(all_keys)
    count=max(len(seen),opts.checked)
    if count>len(all_keys):
        raise ValueError("进度超过实际分工字数")
    keys=opts.keys
    if not keys and opts.status=="working":
        todo=[k for group in read(ORDER)for k in group if k not in seen and k in all_keys]
        keys="".join(todo[:8])
    data=dict(stage="逐笔复核",task="新增字笔序",total=len(all_keys),done=count,
              changed=len(changes),keys=keys[:8],status=opts.status)
    save(BOOK/"agents/order.json",data)
    print(data,flush=True)


if __name__=="__main__":
    main()
