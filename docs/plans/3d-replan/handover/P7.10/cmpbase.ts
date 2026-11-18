import fs from "node:fs";
const a = JSON.parse(fs.readFileSync(process.argv[2],"utf8")).frozen, b = JSON.parse(fs.readFileSync(process.argv[3],"utf8")).frozen;
console.log(Object.keys(a), a.hash, b.hash);
const eq = (x:any,y:any)=>JSON.stringify(x)===JSON.stringify(y);
for (const k of Object.keys(b)) console.log(k, eq(a[k], b[k]));
let w=0; for (let i=0;i<a.positions.length;i++) w=Math.max(w,Math.abs(a.positions[i]-b.positions[i])); console.log("pos worst", w, a.positions.length, b.positions.length);
