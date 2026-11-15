import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const upstream=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../vendor/makemeahanzi-tool');
const context=vm.createContext({console,Math,Number,Meteor:{isServer:false,startup:fn=>fn()},_:{range:n=>Array.from({length:n},(_,i)=>i)}});
const files=['lib/base.js','lib/hungarian.js','lib/svg.js','lib/external/convnet/1.1.0/convnet.js','lib/net.js','lib/stroke_extractor.js','lib/classifier.js','lib/external/voronoi/0.98/rhill-voronoi-core.js','lib/external/simplify/1.2.2/simplify.js','lib/median_util.js'];
for(const file of files){const code=fs.readFileSync(path.join(upstream,file),'utf8').replace(/^import .*;\r?\n/gm,'').replace(/^export\s+\{[^}]*\};?\s*$/gm,'');vm.runInContext(code,context,{filename:file,timeout:10000});}
// Normalize only Voronoi samples: floating-point noise can break closeCells().
vm.runInContext(`
const computeVoronoi = Voronoi.prototype.compute;
Voronoi.prototype.compute = function(sites, bounds) {
  return computeVoronoi.call(this, sites.map(({x, y}) => ({
    x: Math.round(x * 1e6) / 1e6, y: Math.round(y * 1e6) / 1e6
  })), bounds);
};
`,context);
vm.runInContext('globalThis.tool={svg,stroke_extractor,median_util};',context);
const require=createRequire(import.meta.url),{fixStrokes}=require(path.join(upstream,'lib/stroke_caps/fixStrokes.js'));

const tool=context.tool;
export { tool, fixStrokes, upstream };
