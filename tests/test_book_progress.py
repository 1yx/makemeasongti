"""The role keeps its position even when temporarily working on a later pass."""
from itertools import permutations
from unittest import TestCase
import unicodedata

from bench.book.artifacts import file_key
from bench.book.live import inline_agents, ordered


class LiveJobs(TestCase):
    def test_live_draft_report_with_inverted_key_fields(self):
        from bench.book.live import agent_edits
        for row in (dict(changed="陆江",keys=3),dict(changed=3,keys="陆江"),
                    dict(changed="3",keys=["陆","江"])):
            self.assertEqual(agent_edits(row),(3,"陆江"))
        self.assertEqual(agent_edits(dict(changed=None,keys=None)),(0,""))

    def test_order_follows_station_even_during_cross_review(self):
        roles = [dict(id=name, title=title, keys="", done=0, total=2, status="复核中",
                      changed=0, upstream="重切后四象限对照", released=2, phase="verify")
                 for name, title in (("drafts","切分修订"), ("order","笔顺与方向"),
                                     ("review","轮廓与中线"))]
        stages = ["多方案重切", "生成中线", "浏览器验收", "轮廓复核", "四象限对照"]
        queue = [dict(name=name) for name in reversed(stages)]
        for group in permutations(roles):
            result=inline_agents({"active":queue,"agents":group})["active"]
            self.assertEqual([r.get("agent",r["name"]) for r in result],
                             [stages[0],"drafts",*stages[1:],"order","review"])

    def test_partial_batches_and_legacy_order(self):
        rows=[dict(name="浏览器验收",first="二"),dict(name="子代理",agent="drafts",rank=8),
              dict(name="浏览器验收",first="一"),dict(name="多方案重切")]
        self.assertEqual(ordered(rows),[rows[3],rows[1],rows[2],rows[0]])

    def test_canonically_equivalent_inputs_remain_separate(self):
        keys=["裏","裏","秊","秊"]
        names={unicodedata.normalize("NFD",file_key(k)).casefold() for k in keys}
        self.assertEqual(len(names),len(keys))


class ReviewTotals(TestCase):
    def setUp(self):
        from tempfile import TemporaryDirectory
        from pathlib import Path
        from bench.book.current import Inventory
        root=TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.base=Path(root.name)
        self.index=object.__new__(Inventory)
        self.index.order={k:{"official":None} for k in "一二三四"}
        self.index.base=self.base
        self.files={}
        for k in self.index.order:
            self.files[k]=self.base/k
            self.files[k].write_text(k)

    def put(self,folder,name,rows):
        import json
        p=self.base/folder/name
        p.parent.mkdir(exist_ok=True)
        p.write_text(json.dumps(rows))

    def row(self,k,changed=False):
        from hashlib import sha256
        return {"glyph_sha256":sha256(k.encode()).hexdigest(),"changed":changed}

    def read(self):
        return self.index.cohort(self.files,set(),{"一"})

    def test_minimum_radical_size_uses_the_full_group_and_site_separately(self):
        from bench.book.current import eligible_radicals,site_tier1,stamp
        f=self.base/"site-manifest.json"
        groups=[("手","一二三四五六七八九"),("口","甲乙丙丁戊己庚辛"),("水","春夏秋冬东西南")]
        self.assertIsNone(site_tier1(f,None))
        f.write_text('{"characters":{"一":{"tier":1},"甲":{"tier":2}}}',encoding="utf-8")
        rows=eligible_radicals(groups,{"甲","乙"},{"甲","乙"},site_tier1(f,stamp(f)))
        self.assertEqual([r["name"] for r in rows],["手","口"])
        self.assertEqual([r["listed"] for r in rows],[1,0])
        self.assertEqual([r["accepted"] for r in rows],[0,2])

    def test_radicals_use_tier_denominators_and_signed_members(self):
        from bench.book.current import top_radicals,tier_counts
        db=self.base/"gsc_db.csv"
        source=("character,radical,general_standard_num\n"
                "泪,水,4\n水,水,2\n手,手,1\n打,手,3\n口,口,5\n沧,水,6\n")
        db.write_text(source,encoding="utf-8-sig")
        keys=list("手水打泪口")
        pairs=top_radicals(db,keys,2)
        self.assertEqual(pairs,[("手",list("手打")),("水",list("水泪"))])
        rows=tier_counts(pairs,set("泪手打"),set("泪手打口"))
        self.assertEqual([r["pending"] for r in rows],["","水"])
        self.assertEqual([r["total"] for r in rows],[2,2])
        for content in (source+"打,手,3\n",source.replace("手,1","手,6"),
                        source.replace("泪,水,4\n",""),source.replace("泪,水","泪,")):
            db.write_text(content)
            with self.assertRaises(ValueError):
                top_radicals(db,keys)

    def test_publication_tiers_follow_current_versions_only(self):
        from bench.book.current import gsc_members,tier_counts
        for i,k in enumerate("一二三",1):
            (self.base/f"gsc_tier_{i}.txt").write_text(f"{i:04d} {k}",encoding="utf-8-sig")
        a=gsc_members(self.base,self.index.order)
        old=tier_counts(a,set("一二四"),set("一二三四"))
        self.assertEqual(len(old),4)
        self.assertEqual([g["pending"]for g in old],["","","三",""])
        new=tier_counts(a,set("二四"),set("二三四"))
        self.assertEqual((new[0]["accepted"],new[0]["verified"],new[0]["pending"]),(0,0,"一"))
        self.assertEqual((sum(t["accepted"]for t in new),sum(t["total"]for t in new)),(2,4))
        (self.base/"gsc_tier_2.txt").write_text("0001 一")
        with self.assertRaises(ValueError):
            gsc_members(self.base,self.index.order)

    def test_release_threshold_includes_all_ties_and_no_smaller_group(self):
        from bench.book.site_release import select
        self.index.all_radicals=[("一","甲乙丙"),("二","丁戊"),("口","己庚"),("工","辛")]
        report=self.base/"selection.csv"
        header="部首,总字数,已通过,还差\n"
        chosen="一,3,3,0\n二,2,2,0\n口,2,2,0\n"
        report.write_text(header+chosen)
        total,members=select(self.index,report,2)
        self.assertEqual(total,{"一":3,"二":2,"口":2})
        self.assertEqual(set(members),set("甲乙丙丁戊己庚"))
        for broken in (chosen.replace("二,2,2,0\n",""),chosen+"工,1,1,0\n",
                       chosen.replace("口,2,2,0","口,2,1,1")):
            report.write_text(header+broken)
            with self.assertRaises(ValueError):
                select(self.index,report,2)

    def test_new_round_auto_discovery_and_unique_totals(self):
        self.put("review","records.json",{"一":self.row("一",True),"二":self.row("二")})
        self.put("review3","queue.json",{"rows":{"二":{},"三":{}}, "prior":["四"]})
        self.put("review3","records.json",{"二":self.row("二")})
        self.put("review-tmp","records.json",{"四":self.row("四")})
        a=self.read()
        self.assertEqual([a["rounds"],a["total"],a["reviewed"],a["review_due"]],[2,3,2,1])
        self.assertEqual([a["submissions"],a["edited"],a["accepted"]],[3,1,1])
        self.put("review12","queue.json",{"四":{},"一":{}})
        b=self.read()
        self.assertEqual((b["rounds"],b["total"],b["review_due"]),(3,4,2))
        self.assertEqual(b["total"],sum(b[q] for q in ("accepted","pending","no_trace","waiting")))

    def test_only_matching_cross_review_of_current_glyph(self):
        self.put("review2","records.json",{"一":self.row("一"),"二":self.row("二")})
        self.put("order4","queue.json",["一三","二"])
        self.put("order4","records.json",{"一":self.row("一"),"二":self.row("二")})
        self.put("order5","queue.json",["一四"])
        self.assertEqual(self.read()["order"],2)
        self.files["二"].write_text("new")
        b=self.read()
        self.assertEqual((b["assigned"],b["other"],b["order"],b["order_changed"]),(2,2,1,1))
        self.assertEqual((b["reviewed"],b["review_current"],b["review_changed"]),(2,1,1))
        self.put("order9","records.json",{"二":self.row("new")})
        self.assertEqual(self.read()["order"],2)
