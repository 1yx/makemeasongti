import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const upstream=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../vendor/makemeahanzi-tool');
const context=vm.createContext({console:{...console,error(...args){
  // Upstream assert() logs its optional message before throwing.
  if(args.length!==1||args[0]!==undefined)console.error(...args);
}},Math,Number,Meteor:{isServer:false,startup:fn=>fn()},_:{range:n=>Array.from({length:n},(_,i)=>i)}});
const files=['lib/base.js','lib/hungarian.js','lib/svg.js','lib/external/convnet/1.1.0/convnet.js','lib/net.js','lib/stroke_extractor.js','lib/classifier.js','lib/external/voronoi/0.98/rhill-voronoi-core.js','lib/external/simplify/1.2.2/simplify.js','lib/median_util.js'];
for(const file of files){let code=fs.readFileSync(path.join(upstream,file),'utf8').replace(/^import .*;\r?\n/gm,'').replace(/^export\s+\{[^}]*\};?\s*$/gm,'');if(file==='lib/svg.js'){
  // Two exterior contours may overlap at their starting vertices. A containing
  // polygon must also enclose the entire candidate's extent on both axes.
  const setup='const polygons = paths.map(svg.getPolygonApproximation);';
  const probe='svg.polygonContainsPoint(polygons[j], path[0].start)';
  if(!code.includes(setup)||!code.includes(probe))throw Error('Upstream contour orientation changed');
  code=code.replace(setup,setup+`
    const boxes=polygons.map(poly=>poly.reduce(([l,b,r,t],[x,y])=>
      [Math.min(l,x),Math.min(b,y),Math.max(r,x),Math.max(t,y)], [Infinity,Infinity,-Infinity,-Infinity]));
    const containsBounds=(outer,inner)=>outer[0]<=inner[0]&&outer[1]<=inner[1]&&
      outer[2]>=inner[2]&&outer[3]>=inner[3];
  `).replace(probe,'containsBounds(boxes[j],boxes[i]) && '+probe);
}
if(file==='lib/stroke_extractor.js'){
  // Two strokes' outlines can touch at one point (厦: 目 的左上角顶着上面撇的轮廓). Upstream then pairs the
  // coincident corners into a zero-length bridge and its own checkBridge throws a bare Error. Touching strokes are
  // separate strokes: drop that pair after matching so every other pairing stays exactly as upstream computed it.
  const skip='if (j <= i && matching[j] === i) {';
  if(!code.includes(skip))throw Error('Upstream bridge matching changed');
  code=code.replace(skip,'if (j <= i && matching[j] === i || Point.equal(corners[i].point, corners[j].point)) {');
}
vm.runInContext(code,context,{filename:file,timeout:10000});}
// Normalize only Voronoi samples: floating-point noise can break closeCells().
vm.runInContext(`
const computeVoronoi = Voronoi.prototype.compute;
Voronoi.prototype.compute = function(sites, bounds) {
  return computeVoronoi.call(this, sites.map(({x, y}) => ({
    x: Math.round(x * 1e6) / 1e6, y: Math.round(y * 1e6) / 1e6
  })), bounds);
};
`,context);
vm.runInContext('globalThis.tool={svg,stroke_extractor,median_util,Hungarian};',context);
const require=createRequire(import.meta.url),{fixStrokes:upstreamFixStrokes}=require(path.join(upstream,'lib/stroke_caps/fixStrokes.js'));
const capFile=path.join(upstream,'lib/stroke_caps/fixStrokes.js'),capRequire=createRequire(capFile),capModule={exports:{}};
const capSource=fs.readFileSync(capFile,'utf8');
if(!capSource.includes('Math.round(point.x)')||!capSource.includes('Math.round(point.y)'))throw Error('Upstream cap formatter changed');
vm.runInNewContext(capSource.replace('Math.round(point.x)','point.x').replace('Math.round(point.y)','point.y'),{
 module:capModule,require:name=>name==='./utils'?{...capRequire(name),roundPathPoints:p=>p}:capRequire(name)
},{filename:capFile});

const tool=context.tool;
const edgeKey=points=>points.map(p=>p.join(',')).sort().join('|');
// Explicitly preserved cut boundaries keep their adjoining native strokes unchanged.
function fixStrokes(strokes,{preserveBridges=[],preservePrecision=false}={}){
 const protectedCuts=new Set(preserveBridges.map(edgeKey)),corrected=(preservePrecision?capModule.exports.fixStrokes:upstreamFixStrokes)(strokes);
 return corrected.map((path,i)=>protectedCuts.size&&tool.svg.convertSVGPathToPaths(strokes[i]).flat().some(s=>!s.control&&protectedCuts.has(edgeKey([s.start,s.end])))?strokes[i]:path);
}
export { tool, fixStrokes, upstream };
