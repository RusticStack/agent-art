import sharp from "sharp";
const [src,out,l,t,w,h,W]=process.argv.slice(2);
await sharp(src).extract({left:+l,top:+t,width:+w,height:+h}).resize({width:+W,kernel:"lanczos3"}).toFile(out);
