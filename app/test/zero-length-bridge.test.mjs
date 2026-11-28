import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';
import {endpointsFor} from '../lib/bridge-core.mjs';
import {generate} from '../lib/production-core.mjs';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';

// 两处会产生零长切刀的地方。上游 getStrokes／getBridges 对零长桥断言失败并抛裸 Error（message 为空），
// 服务端把它记成 generation_failed／error:"Error"，审查页只剩「操作失败」。
const zero=b=>b[0][0]===b[1][0]&&b[0][1]===b[1][1];
const fixture=name=>JSON.parse(fs.readFileSync(new URL('./fixtures/'+name,import.meta.url),'utf8'));

// 厦：目 的左上角 (437.248,274.432) 和上面撇的轮廓在同一点相触。上游配角时把这两个重合角配成零长桥。
// 相触的两笔仍是两笔：重合角之间不出桥，其余配对保持上游算出的样子。
test('厦：相触于一点的两个轮廓角不配成零长桥，getBridges 不再抛',()=>{
 const input=fixture('xia-53a6-input.json');
 const {endpoints,bridges}=tool.stroke_extractor.getBridges(input.path);
 assert.ok(bridges.length>0);
 assert.ok(!bridges.some(zero),'不该有零长桥');
 // 重合点上的两个角各自留在端点表里（分属两条子路径），并且不是任何桥的端点
 const touching=endpoints.filter(e=>e.corner&&e.point[0]===437.248&&e.point[1]===274.432);
 assert.equal(touching.length,2);
 assert.equal(touching.map(e=>e.indices[0][0]).sort().join(','),'5,6');
 assert.equal(bridges.flat().filter(p=>p[0]===437.248&&p[1]===274.432).length,0,'相触点不该成为桥端点');
 assert.equal(endpointsFor(input).bridges.length,bridges.length);
});

// 获：deep＋semantic 路径上，交叉矩形沿撇的两侧边缘补连接桥，撇尖落在横的上缘时两条桥共用那个端点，
// 一条连接桥缩成零长。零长连接桥不围面积、回路在共用端点处本就闭合，去掉后交叉矩形照常成立。
test('获：deep 路径的交叉矩形不产出零长连接桥，整字不再 generation_failed',()=>{
 const root=fileURLToPath(new URL('../../',import.meta.url)),dir=path.join(root,'data');
 const ctx=createContext(root,dir),candidates=createCandidates(ctx,{});
 const input=fixture('huo-83b7-input.json'),entry=candidates.entry('获');
 const out=generate({...input,expected_count:entry.count,deep_recovery:true,semantic_recovery:true},entry,ctx.catalog.models,null,null,candidates.referenceFor('获'),[]);
 assert.notEqual(out.status,'failed');
 assert.equal(out.raw.length,entry.count);
 assert.ok(out.bridges.length>0&&!out.bridges.some(zero),'最终切分里不该有零长切刀');
});
