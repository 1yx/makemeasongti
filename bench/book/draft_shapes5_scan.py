"""Generate local previews only for the selected inspection task."""
from draft_shapes5 import OUT,read
from draft_shapes4_scan import scan,sheet
from draft_shapes5_geometry import generate


def build():
    queue=read(OUT/"queue.json")
    scan("alternatives",generate,queue,root=OUT)
    sheet("alternatives","options","opt",queue,root=OUT)
    panels=read(OUT/"plates/options.json")
    for page in sorted({s["sheet"]for row in panels.values()for s in row}):
        print(page,"".join(k for k,v in panels.items() if any(z["sheet"]==page for z in v)))


if __name__=="__main__":
    build()
