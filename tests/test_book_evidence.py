"""Checks shared by CLI releases and the local dashboard."""
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
import json

from bench.book.current import downstream,stamp,saved_glyph
from bench.book.qualification import guard,qualify,regressions,comparison,active_mode,INDEPENDENT
from bench.book.kage_order import normalize
from bench.book.witness import kage_available,rising,vertical_hook
from bench.book.sweep import fold_warnings,exposed_tip
from bench.book.pen_contacts import warnings
from bench.book.rails import rail_checks
from bench.book.artifacts import file_key
from bench.book.joins import warnings as joins,printed_joins
from bench.book.passage import warnings as paths
from engine.corner_assignments import proposals
from engine.intersecting_stems import restore
from bench.book.ink_joints import joined_roof,held_tip
from bench.book.standard_parts import support
from engine.retrace import trim_return
from bench.book.component_motion import read_ids,arrange
from bench.book.end_coverage import end_coverage
from bench.book.witness import forward_identity,corroborate_slot
from engine.quad_audit import compare_lines
from shapely.geometry import Polygon,box,LineString
from shapely.ops import unary_union


def fingerprint(b):
    return sha256(b).hexdigest()


def qa(h,empty=False):
    return dict(shape_checks=[],ownership_checks=[],verdict=dict(
        glyph_sha256=h,verdict="needs_review" if empty else "machine_pass",blocking=[],
        reasons=["quad_order"] if empty else [],soft=["quad_order"] if empty else [],
        missing_evidence=[],requires_review=empty),quad_checks=dict(
            issues=[dict(axis="order",strokes=[],block=False)] if empty else [],
            prior="machine_pass",prior_blocking=[],
            measurements=dict(shape={"iou":1},pairs=[] if empty else [{"stroke":1,"ref":1}],
                              ref_count=0 if empty else 1)))


class JointProof(TestCase):
    def test_supplement_only_when_trace_is_really_absent(self):
        row=qa("h",True)
        self.assertTrue(guard(row,True))
        self.assertFalse(guard(row,False))
        row["quad_checks"]["measurements"]["ref_count"]=1
        self.assertFalse(guard(row,True))
        row=qa("h",True)
        row["quad_checks"]["issues"][0]["strokes"]=[1]
        self.assertFalse(guard(row,True))
        row=qa("h",True)
        row["verdict"]["reasons"].append("stroke_shape")
        self.assertFalse(guard(row,True))
        for key in ("blocking","missing_evidence"):
            item=qa("h")
            item["verdict"][key]=["other"]
            self.assertFalse(guard(item,False))

    def test_stale_observations_and_browser_repairs_cannot_pass(self):
        with TemporaryDirectory()as folder:
            root=Path(folder)
            glyph=root/"draft/glyphs/一.json"
            glyph.parent.mkdir(parents=True)
            glyph.write_bytes(b"first")
            h=fingerprint(glyph.read_bytes())
            def write(where,value):
                p=root/where
                p.parent.mkdir(parents=True,exist_ok=True)
                p.write_text(json.dumps(value))
                return fingerprint(p.read_bytes())
            sources={v:write(v+"/一.json",dict(sha256=h)) for v in
                     ("screen","inspection","quad","kage-check")}
            write("witnesses/一.json",dict(sha256=h,inputs=sources,version="v",norm={"code":"1"},
                issues=[],trajectory="GlyphWiki/data",points=1))
            write("draft/detail/一-qa.json",qa(h,True))
            def accepted(digest=h):
                return qualify(root,"v","一","一.json",glyph,digest,stamp)[0]
            self.assertTrue(accepted())
            self.assertFalse(accepted("new"))
            record=dict(sha256=h,quad_sha256=sources["quad"],qa=qa(h,True),complete=True,
                        unchanged=False,reference=None)
            write("postflight/records/一.json",record)
            self.assertFalse(accepted())
            write("postflight/records/一.json",dict(record,unchanged=True))
            self.assertTrue(accepted())
            write("screen/一.json",dict(sha256="another"))
            self.assertFalse(accepted())

    def test_independent_release_checks_ink_and_screen_without_split_or_qa(self):
        with TemporaryDirectory() as directory:
            root=Path(directory)
            key="三"
            name=key+".json"
            raw=b"sample"
            h=fingerprint(raw)
            f=root/name
            f.write_bytes(raw)
            def put(path,value):
                p=root/path
                p.parent.mkdir(exist_ok=True,parents=True)
                p.write_text(json.dumps(value))
                return fingerprint(p.read_bytes())
            evidence={key:put(key+"/"+name,{"sha256":h})for key in
                      ("screen","inspection","quad","kage-check")}
            original=put(f"data/font-inputs/{ord(key):x}.json",{"path":"saved"})
            masks=put("masks/"+name,{"heiti":"saved"})
            row=dict(sha256=h,original=original,masks=masks,inputs=evidence,version="v",
                     issues=[],points=3,trajectory="test",norm=dict(code="111"),
                     screen={v:dict(loss=0,added=0)for v in ("area","normal")})
            put("witnesses/"+name,row)
            def accepted():
                return qualify(root,"v",key,name,f,h,stamp,independent=True)[0]
            self.assertTrue(accepted())
            put("witnesses/"+name,dict(row,issues=[{"kind":"uncertain"}]))
            self.assertFalse(accepted())
            put("witnesses/"+name,dict(row,screen={}))
            self.assertFalse(accepted())
            put("witnesses/"+name,row)
            put("masks/"+name,{"heiti":"changed"})
            self.assertFalse(accepted())
            put("masks/"+name,{"heiti":"saved"})
            self.assertTrue(accepted())
            put(f"data/font-inputs/{ord(key):x}.json",{"path":"new"})
            self.assertFalse(accepted())

    def test_signed_compatibility_variant_has_its_own_file(self):
        with TemporaryDirectory() as directory:
            root=Path(directory)
            glyphs=root/"glyphs"
            glyphs.mkdir()
            def put(name,k):
                p=glyphs/(name+".json")
                p.write_text(json.dumps({"char":k}))
                return p,fingerprint(p.read_bytes())
            for default,compat in (("裏","裏"),("秊","秊")):
                base,h=put(default,default)
                self.assertIsNone(saved_glyph(root,compat,h))
                p,child=put(file_key(compat),compat)
                self.assertEqual(saved_glyph(root,compat,child),p)
                self.assertEqual(saved_glyph(root,default,h),base)
                self.assertIsNone(saved_glyph(root,compat,"different"))

    def test_legacy_replacement_requires_every_target_and_both_control_groups(self):
        def record(group):
            bad=group in ("rejected","crossing_before")
            target=[2] if bad else []
            return dict(group=group,char="示",sha256=group,focus=target,target_hits=target,
                        events=[{"strokes":target}]if bad else [],
                        verdict="needs_review"if bad else "machine_pass",issues=[])
        base=dict(rows=[record(g)for g in ("rejected","confirmed","crossing_before","crossing_approved")])
        legacy=dict(base,missing=[])
        report=comparison(base,legacy,base)
        self.assertEqual(report["counts"]["rejected"]["hits"],1)
        lost=json.loads(json.dumps(base))
        lost["rows"][0].update(target_hits=[],events=[{"strokes":[1]}])
        with self.assertRaises(ValueError):
            comparison(lost,legacy,lost)
        with self.assertRaises(ValueError):
            comparison(base,dict(legacy,missing=["missing"]),base)
        with TemporaryDirectory()as directory:
            root=Path(directory)
            p=root/"contrast/example.json"
            (p.parent/"legacy").mkdir(parents=True)
            p.write_bytes(b"test")
            (p.parent/"legacy/rows.json").write_bytes(b"earlier")
            active=dict(version="v",sample="example",mode=INDEPENDENT,comparison=report,
                        legacy_sha256=fingerprint(b"earlier"),sample_sha256=fingerprint(b"test"))
            self.assertTrue(active_mode(root,active,stamp))
            p.write_bytes(b"different")
            self.assertIsNone(active_mode(root,active,stamp))
            self.assertFalse(active_mode(root,{},stamp))

    def test_unrelated_hit_is_not_target_recall(self):
        def bench(hit):
            return {"rows":[dict(group=g,char="乙",sha256=g,focus=[2],target_hits=hit,
                    events=[{"stroke":1}])for g in ("rejected","crossing_before","confirmed","crossing_approved")]}
        self.assertEqual(len(regressions(bench([2]),bench([]))),2)
        self.assertEqual(regressions(bench([2]),bench([2])),[])

    def test_follow_child_hashes_and_stop_on_siblings(self):
        with TemporaryDirectory()as folder:
            base=Path(folder)
            file=base/"root.json"
            file.write_bytes(b"first")
            def revision(stage,src,payload):
                d=base/stage
                (d/"glyphs").mkdir(parents=True)
                (d/"glyphs/乙.json").write_bytes(payload)
                (d/"records.json").write_text(json.dumps({"乙":dict(changed=True,
                        source_sha256=fingerprint(src),glyph_sha256=fingerprint(payload))}))
            revision("order8",b"first",b"second")
            revision("review10",b"second",b"third")
            paths={"乙":file}
            self.assertFalse(downstream(base,paths))
            self.assertEqual(paths["乙"].read_bytes(),b"third")
            revision("shapes3",b"second",b"different")
            paths={"乙":file}
            self.assertIn("乙",downstream(base,paths))
            self.assertEqual(paths["乙"].read_bytes(),b"second")


class OutsideReferences(TestCase):
    def test_ambiguous_or_reverse_trace_fails(self):
        pair=dict(stroke=1,ref=1,cos=.96,forward=.08,reverse=.30)
        r=dict(paired=True,order_consistent=True,classes="1",expected="1",pairs=[pair])
        self.assertTrue(kage_available(r,"1"))
        self.assertFalse(kage_available(dict(r,unclear=[1]),"1"))
        self.assertFalse(kage_available(dict(r,pairs=[dict(pair,cos=-1)]),"1"))
        self.assertTrue(rising("1",[(0,0),(6,11)],[(0,0),(7,12)],pair,1))
        self.assertFalse(rising("1",[(0,0),(6,11)],[(0,0),(8,-3)],pair,1))
        self.assertFalse(rising("1",[(0,0),(6,11)],[(0,0),(7,12)],dict(pair,ref=2),1))
        self.assertFalse(vertical_hook([[150,300],[120,220],[0,0]],pair))

    def test_stable_order_preserves_repeated_strokes_and_joins_connected_base(self):
        record=dict(key="sample",segments=[[1,0,0,[[100,800],[100,0]]],
                [1,0,0,[[10,600],[360,600]]],[1,0,0,[[50,300],[385,300]]]])
        alt=normalize(record,"121")
        self.assertEqual(alt["permutation"],[2,1,3])
        self.assertNotIn("axes",normalize(record,"122"))
        base=dict(key="test",segments=[[1,12,413,[[10,600],[10,100]]],
                         [1,2,0,[[10,100],[360,100]]]])
        self.assertEqual(len(normalize(base,"5")["axes"]),1)
        base["segments"][1][3][0][0]+=60
        self.assertNotIn("axes",normalize(base,"5"))

    def test_red_positions_not_target_result_determine_equal_class_order(self):
        rec=dict(key="test",segments=[[1,0,0,[[0,0],[400,0]]],[1,0,0,[[0,400],[400,400]]]])
        red=[[200,-400,0,-400,400,-400],[200,0,0,0,400,0]]
        self.assertEqual(normalize(rec,"11",(12,red))["permutation"],[2,1])


    def test_ref_disagreement_must_match_the_same_stroke_positions(self):
        from engine.quad_audit import compare_lines
        from bench.book.corroboration import replay
        axes=[[[0,200],[250,200]],[[0,100],[250,100]],[[0,0],[250,0]]]
        teaching=[axes[1],axes[0],axes[2]]
        direct=compare_lines(axes,axes)
        shot=dict(strokes=3,ref_count=3,pairs=compare_lines(axes,teaching))
        self.assertTrue(replay(shot,teaching,axes,direct,"111"))
        self.assertFalse(replay(shot,axes,axes,direct,"111"))
        self.assertFalse(replay(shot,[axes[0],axes[2],axes[1]],axes,direct,"111"))
        self.assertFalse(replay(dict(shot,kai_patch_mismatch=True),teaching,axes,direct,"111"))
        direct[2]["cos"]=-1
        self.assertFalse(replay(shot,teaching,axes,direct,"111"))

    def test_reproduction_does_not_explain_a_new_reversal(self):
        from engine.quad_audit import compare_lines
        from bench.book.corroboration import replay,steep_support
        axes=[[[0,200],[250,200]],[[0,100],[250,100]],[[0,0],[250,0]]]
        teaching=[axes[0][::-1],*axes[1:]]
        shot=dict(strokes=3,ref_count=3,pairs=compare_lines(axes,teaching))
        self.assertTrue(replay(shot,teaching,axes,compare_lines(axes,axes),"111"))
        self.assertFalse(replay(shot,axes,axes,compare_lines(axes,axes),"111"))
        up=[[0,0],[80,290]]
        self.assertTrue(steep_support(up,up,up,1))
        self.assertFalse(steep_support(up,up,up[::-1],1))

    def test_disagreeing_dots_require_two_downstrokes_at_the_same_location(self):
        from bench.book.corroboration import dot_change
        left=[[140,190],[80,100]]
        right=[[80,190],[140,100]]
        p=dict(forward=.1,margin=.2,ref=1)
        self.assertTrue(dot_change([left],[right],1,1,"4",p))
        self.assertFalse(dot_change([left],[right[::-1]],1,1,"4",p))
        self.assertFalse(dot_change([left],[right],1,1,"3",p))
        self.assertFalse(dot_change([left],[right],1,1,"4",dict(p,margin=-.2)))
        self.assertFalse(dot_change([left],[right],1,2,"4",p))

    def test_region_reading_resolves_children_without_a_target_cut(self):
        from bench.book.kage_components import normalize_component
        from bench.book.kage import expand
        key="u4e8c"
        db={key:"99:0:0:0:100:200:200:u4e00$99:0:0:0:0:200:100:u4e00",
            "u4e00":"1:0:0:30:80:160:80","u4e00-g":"1:0:0:20:100:170:100"}
        registry=dict(source=db,variants={"u4e00":"u4e00-g"},regional={"二":"⿱一一"})
        result=normalize_component(key,registry,expand(db),{"二":"11","一":"1"},{})
        self.assertEqual(len(result["axes"]),2)
        self.assertGreater(result["axes"][0][0][1],result["axes"][1][0][1])
        self.assertEqual(result["trace"][0]["variant"],"u4e00-g")

    def test_chinese_slot_names_and_remote_baseline(self):
        from bench.book.region_data import regional
        from bench.book.kage_components import base_turn
        self.assertEqual(regional("u8a01-01@3"),"u8a01-g01")
        self.assertEqual(regional("u5600-j"),"u5600-g")
        self.assertIsNone(regional("u5600-g"))
        def row(n,mode,axis):
            return dict(mode=mode,parts=[n],axis=axis)
        wall=row(0,[1,12,413],[[18,800],[18,120]])
        other=row(1,[1,2,0],[[18,800],[700,800]])
        lower=row(2,[1,0,0],[[18,120],[640,120]])
        self.assertEqual(base_turn([wall,other,lower],2)[0]["parts"],[0,2])
        self.assertEqual(len(base_turn([wall,other,lower],3)),3)
        lower["axis"][0][0]+=35
        self.assertEqual(len(base_turn([wall,other,lower],2)),3)

    def test_reference_priority_does_not_depend_on_alignment_to_submitted_geometry(self):
        from bench.book.witness import motion_source
        old=dict(code="11",axes=["old-a","old-b"])
        local=dict(code="11",axes=["A","B"],mapping={},trace=[])
        kg=dict(classes="11",expected="11",permuted=[2,1])
        self.assertIsNone(motion_source(kg,"11",old,local))
        self.assertIsNone(motion_source(dict(kg,permuted=[]),"11",old,local))
        proof=dict(local,trace=[dict(reading=dict(page=3,permutation=[2,1]))])
        self.assertIs(motion_source(kg,"11",old,proof),proof)
        paper=dict(old,page=7)
        self.assertIs(motion_source(kg,"11",paper,proof),paper)

    def test_long_hook_body_is_independent_of_number_of_samples(self):
        pair=dict(stroke=1,ref=1,cos=.87,forward=.11,reverse=.26)
        sparse=[[250,300],[250,220],[250,140],[235,100],[180,90],[10,130]]
        dense=sparse[:1]+[[250,y] for y in range(295,140,-5)]+sparse[2:]
        self.assertTrue(vertical_hook(sparse,pair))
        self.assertTrue(vertical_hook(dense,pair))
        self.assertFalse(vertical_hook(sparse,dict(pair,cos=-.6)))
        self.assertFalse(vertical_hook([[250,300],[200,200],*sparse[2:]],pair))


class PrintedParts(TestCase):
    def test_body_reading_needs_a_detached_composition_and_agreement(self):
        b=dict(confident=True,dual="r",serial=8,page=41,row=2,column=1,
               radical="a",radical_no=2,code="54",count=2)
        prefix=dict(code="21",official=True)
        suffix=dict(code="44",official=True)
        self.assertTrue(support("2154",b,prefix,suffix,"⿰xy","2144"))
        self.assertTrue(support("2144",b,prefix,suffix,"⿱xy","2154"))
        self.assertFalse(support("2144",b,prefix,dict(code="44"),"⿱xy","2154"))
        self.assertFalse(support("2154",b,prefix,suffix,"⿴xy","2144"))
        self.assertFalse(support("2154",dict(b,count=3),prefix,suffix,"⿰xy","2144"))
        self.assertFalse(support("2154",dict(b,confident=False),prefix,suffix,"⿰xy","2144"))


class MatchingEvidence(TestCase):
    def test_arrangement_keeps_the_body_separate_from_the_outside_finish(self):
        def branch(k,x,y,a,b):
            return dict(char=k,key="ref",children=[],raw=[(1,0,0,[(x,y),(a,b)])])
        outer=branch("x",6,12,181,169)
        inner=branch("y",52,65,110,123)
        parts=arrange(dict(children=[inner,outer]),"⿹xy","12154",{"x":"154","y":"21"})
        self.assertEqual([(k,code)for obj,k,code in parts],[("x","154"),("y","21")])
        self.assertEqual(read_ids("⿰甲⿱乙丙"),["甲","⿱乙丙"])
        self.assertEqual(read_ids("⿳甲{16}乙"),["甲","{16}","乙"])
        self.assertEqual(read_ids("⿱乙⿲口"),[])

    def test_template_cannot_explain_an_exchange_only_in_the_submission(self):
        first=[[15,450],[550,450]]
        second=[[15,190],[550,190]]
        a=[first,second]
        candidate=dict(code="11",axes=a,trace=[dict(template=dict(source="A"))])
        paired=compare_lines(a,a)
        self.assertTrue(forward_identity(paired,2))
        reverse=compare_lines(a,a[::-1])
        self.assertFalse(forward_identity(reverse,2))
        self.assertTrue(corroborate_slot(dict(primary=candidate),"11",a,None,[],False))
        self.assertFalse(corroborate_slot(dict(primary=candidate),"11",a[::-1],None,[],False))
        self.assertFalse(corroborate_slot(dict(primary=candidate),"11",a,a,reverse,False))
        self.assertTrue(corroborate_slot(dict(primary=candidate),"11",a,a[::-1],reverse,False))
        self.assertFalse(corroborate_slot(dict(primary=candidate),"11",a,a[::-1],reverse,True))

    def test_end_mass_beyond_the_tip_is_different_from_a_thin_serif(self):
        body=Polygon([(10,310),(35,360),(500,135),(478,83)])
        line=[[22,335],[360,172]]
        self.assertEqual(list(end_coverage([body],[line],"4"))[0]["strokes"],[1])
        self.assertFalse(list(end_coverage([body],[line+[[480,109]]],"4")))
        thin=Polygon([(10,310),(35,360),(335,202),(490,101),(330,160)])
        self.assertFalse(list(end_coverage([thin],[line],"4")))


class ContactGeometry(TestCase):
    def test_only_a_retraced_edge_may_be_removed(self):
        a="M 2 0 L 2 5 L 2 8 L 2 8 L 2 4 L 10 4 L 10 0 Z"
        b="M 2 0 L 2 4 L 10 4 L 10 0 Z"
        self.assertEqual(trim_return(a),(b,2))
        self.assertEqual(trim_return(b),(b,0))
        for c in [a.replace("2 8","2.1 8"),a+" "+b,a.replace("L","Q")]:
            self.assertEqual(trim_return(c),(c,0))

    def test_a_triple_join_requires_the_same_contact_and_region(self):
        cuts=[LineString([(-120,15),(140,-15)]),
              LineString([(-30,25),(-30,-200)]),
              LineString([(0,0),(180,0)])]
        event=dict(kind="连续斜笔穿过横竖交角",strokes=[1,2,3])
        alert=dict(kind="原字内部笔缘转折",strokes=[2,3],affected=2,geometry=dict(at=[0,10]))
        self.assertTrue(joined_roof(alert,[event],cuts))
        self.assertFalse(joined_roof(dict(alert,affected=3),[event],cuts))
        self.assertFalse(joined_roof(dict(alert,geometry=dict(at=[110,0])),[event],cuts))
        shared=dict(kind="中线共走",strokes=[3,1])
        self.assertTrue(joined_roof(shared,[event],cuts))
        self.assertFalse(joined_roof(shared,[event],[cuts[2],*cuts[1:]]))
        self.assertFalse(joined_roof(dict(shared,strokes=[2,3]),[event],cuts))

    def test_the_stem_must_be_exposed_below_the_whole_contact(self):
        bar=box(20,400,340,430)
        stem=box(258,135,320,400)
        lines=[LineString([(24,415),(338,415)]),LineString([(289,399),(289,138)])]
        event=dict(strokes=[1,2],affected=2,geometry=dict(at=[258,400]))
        ink=bar.union(stem)
        self.assertTrue(held_tip(event,[bar,stem],lines,ink))
        self.assertFalse(held_tip(event,[bar,stem],lines,ink.union(box(240,347,266,381))))
        self.assertFalse(held_tip(event,[bar,stem],lines[::-1],ink))


class SavedGeometry(TestCase):
    def test_actual_sweep_covers_the_whole_upstanding_leg(self):
        poly=unary_union([box(100,450,166,560),box(100,440,625,470)])
        miss=[[110,452],[610,455]]
        full=[[133,553],[133,455],[610,455]]
        self.assertEqual(list(fold_warnings([poly],[miss],"5"))[0]["strokes"],[1])
        self.assertEqual(list(fold_warnings([poly],[full],"5")),[])
        self.assertIsNone(exposed_tip(poly,miss,poly))
        self.assertEqual(list(fold_warnings([box(100,440,625,470)],[miss],"5")),[])

    def test_two_moving_tips_must_meet_in_shared_ink(self):
        bar=box(0,240,400,270)
        stem=box(190,10,250,480)
        axes=[LineString([(10,255),(390,255)]),LineString([(220,465),(220,20)])]
        self.assertFalse(list(paths([bar,stem],axes)))
        cap=box(190,260,250,480)
        axes[1]=LineString([(220,465),(220,263)])
        self.assertEqual(list(paths([bar,cap],axes))[0]["strokes"],[1,2])

    def test_buried_rail_requires_the_matching_pen_and_original_ink(self):
        roof=box(20,420,500,450)
        buried=box(210,420,272,540)
        foot=box(210,120,272,420)
        parts=[roof.union(buried),foot]
        lines=[LineString([(25,435),(475,435)]),LineString([(241,418),(241,125)])]
        ink=unary_union(parts)
        checks=list(joins(parts,lines,ink))
        self.assertEqual(checks[0]["strokes"],[2])
        self.assertFalse(list(joins([roof,foot],lines,roof.union(foot))))
        more=[box(600,20,650,120)]+parts[::-1]
        other=[LineString([(625,115),(625,25)])]+lines[::-1]
        self.assertEqual(list(joins(more,other,unary_union(more)))[0]["strokes"],[2])

    def test_printed_extent_discrepancies_require_contact(self):
        pieces=[box(80,10,190,210),box(190,0,380,130)]
        traces=[LineString([(110,200),(180,128),(88,15)]),LineString([(192,128),(366,38)])]
        paper=[[140,-170,80,-210,190,-100],[230,-50,90,-130,380,0]]
        self.assertEqual(list(printed_joins(pieces,traces,paper))[0]["strokes"],[1,2])
        self.assertFalse(list(printed_joins([box(80,10,170,210),pieces[1]],traces,paper)))

    def test_shared_end_and_crossing_are_distinct(self):
        a,b=box(0,0,320,40),box(130,28,190,300)
        shared=list(warnings([a,b],[[[0,20],[320,20]],[[160,300],[160,31]]]))
        self.assertEqual(shared[0]["strokes"],[1,2])
        self.assertFalse(list(warnings([a,box(130,-200,190,300)],
                [[[0,20],[320,20]],[[160,300],[160,-200]]])))

    def test_inner_roof_repair_and_fresh_measurement(self):
        bar=Polygon([(68,150),(10,210),(72,180),(370,180),(370,-30),
                     (308,-30),(308,150)])
        stem=Polygon([(2,-20),(2,207),(10,210),(68,150),(68,-20)])
        old=[stem,bar]
        lines=[[[35,189],[35,-16]],[[46,165],[336,165],[336,-15]]]
        self.assertTrue(list(rail_checks(old,lines)))
        new,events=proposals(old)
        self.assertEqual(len(events),1)
        self.assertTrue(unary_union(new).equals(unary_union(old)))
        self.assertEqual(proposals(new)[1],[])
        self.assertEqual(list(rail_checks(new,lines)),[])
        reordered,_=proposals([bar.reverse(),box(600,700,640,820),stem.reverse()])
        self.assertTrue(reordered[0].equals(new[1]) and reordered[2].equals(new[0]))
        self.assertFalse(proposals([bar])[1])

    def test_hidden_cap_requires_the_vertical_continuation(self):
        stem=Polygon([(0,-420),(0,0),(52,40),(52,-420)])
        sweep=Polygon([(-150,-70),(0,60),(0,90),(27,87),(320,355),
                        (380,310),(52,40),(0,0),(-130,-106)])
        parts,changes=restore([sweep,stem])
        self.assertTrue(changes)
        self.assertTrue(unary_union(parts).equals(stem.union(sweep)))
        self.assertGreater(parts[1].bounds[3],80)
        self.assertFalse(restore([sweep,box(0,-410,52,47)])[1])
