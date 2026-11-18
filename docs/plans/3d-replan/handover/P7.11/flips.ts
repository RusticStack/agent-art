import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildArmour, FACE } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { ARMOUR } from "../../../../../src/core3d/human/wear/armour/library.ts";
const body = wearBody("male", { correctives: false });
const p = buildArmour(body, ARMOUR[process.argv[2]]);
const P = p.positions, T = p.triangles;
const n = (f: number) => { const a = [0,1,2].map(k => [P[3*T[3*f+k]], P[3*T[3*f+k]+1], P[3*T[3*f+k]+2]]); const u = a[1].map((x,i)=>x-a[0][i]), v = a[2].map((x,i)=>x-a[0][i]); const c = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]]; const l = Math.hypot(...c)||1; return { c: c.map(x=>x/l), area: l/2, m: [0,1,2].map(i => (a[0][i]+a[1][i]+a[2][i])/3) }; };
const e = new Map<string, number>();
for (let f = 0; f < T.length/3; f++) { if (p.faceKind[f] !== FACE.top) continue; for (let k = 0; k < 3; k++) { const a = T[3*f+k], b = T[3*f+(k+1)%3]; const key = a<b?a+","+b:b+","+a; const g = e.get(key); if (g === undefined) e.set(key, f); else { const A = n(f), B = n(g); const d = A.c[0]*B.c[0]+A.c[1]*B.c[1]+A.c[2]*B.c[2]; const ang = Math.acos(Math.max(-1,Math.min(1,d)))*180/Math.PI; if (ang > 60) console.log(ang.toFixed(0), "lame", p.lame[f], p.lame[g], "areas mm2", (A.area*1e6).toFixed(2), (B.area*1e6).toFixed(2), A.m.map(x=>x.toFixed(3)).join(",")); } } }
