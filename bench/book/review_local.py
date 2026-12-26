"""Local, measurable examples for hand-edited candidates. No automatic decision."""
from bench.book.review_evidence import poly


def box(geom):
    return [round(x,2) for x in geom.bounds] if not geom.is_empty else []


def describe_local(base,final,changes):
    """Archive what moved between contours. Keep independent judgment separate."""
    if not changes:
        return []
    before={i:poly(base["strokes"][i-1]) for i in changes}
    after={i:poly(final["strokes"][i-1]) for i in changes}
    rows=[]
    for i in changes:
        x,y=base["medians"][i-1],final["medians"][i-1]
        row={"stroke":i,"source_ends":[x[0],x[-1]],"saved_ends":[y[0],y[-1]]}
        if final["strokes"][i-1]!=base["strokes"][i-1]:
            removed=before[i]-after[i]
            added=after[i]-before[i]
            row["lost_area"]=round(removed.area,3)
            row["lost_box"]=box(removed)
            row["added_area"]=round(added.area,3)
            row["added_box"]=box(added)
            row["neighbors"]=[]
            for j in changes:
                if j==i:
                    continue
                shared_before=before[i].intersection(before[j]).area
                shared_after=after[i].intersection(after[j]).area
                transfer=removed.intersection(after[j]-before[j]).area
                if max(abs(shared_before-shared_after),transfer)>.1:
                    row["neighbors"].append({"stroke":j,"shared_before":round(shared_before,3),
                                             "shared_after":round(shared_after,3),
                                             "transferred_to":round(transfer,3)})
        rows.append(row)
    return rows
