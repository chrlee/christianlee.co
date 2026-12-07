import type { ParticleCurrent } from './current';

export type DrawSurface = (flow: ParticleCurrent, crop: number[], weights: number[]) => void;

// The offline atlas contains 32 different microstructures for each medium.
// Only the mark is baked. Every position and velocity comes from the live current.
const vertexShader = `
attribute vec4 particle;
uniform vec2 view;
uniform float scale;
uniform vec4 mixA;
uniform float inkWeight;
varying vec4 markScale;
varying vec4 grain;
void main() {
  float seed=particle.w;
  float slot=min(31.,floor(seed*32.));
  float variation=fract(seed*53.271);
  vec4 diameter=scale*max(vec4(1.15),particle.z*vec4(1.24,1.0,1.94,3.5));
  float wash=scale*(4.+4.45*particle.z);
  vec4 active=step(vec4(.0001),mixA)*diameter;
  float span=max(1.15,max(max(active.x,active.y),max(max(active.z,active.w),step(.0001,inkWeight)*wash)));
  markScale=span/diameter;
  grain=vec4(mod(slot,16.),floor(slot/16.),span/wash,.84+.16*variation);
  gl_Position=vec4((particle.xy-.5)*vec2(2.,-2.)/view,0.,1.);
  gl_PointSize=span;
}
`;

const fragmentShader = `
precision highp float;
uniform sampler2D marks;
uniform vec4 mixA;
uniform float inkWeight;
varying vec4 markScale;
varying vec4 grain;
vec4 deposit(vec2 p, float sizeRatio, float row) {
  vec2 local=p*sizeRatio+.5;
  if(any(lessThan(local,vec2(0.))) || any(greaterThan(local,vec2(1.)))) return vec4(0.);
  // Half-texel inset keeps the bilinear footprint within this specimen.
  vec2 tile=grain.xy+vec2(0.,row);
  return texture2D(marks,(tile+clamp(local,.0078125,.9921875))/16.);
}
void main(){
  vec2 p=gl_PointCoord-.5;
  vec4 result=vec4(0.);
  if(mixA.x>.0001) result+=mixA.x*deposit(p,markScale.x,0.);
  if(mixA.y>.0001) result+=mixA.y*deposit(p,markScale.y,2.);
  if(mixA.z>.0001) result+=mixA.z*deposit(p,markScale.z,4.);
  if(mixA.w>.0001) result+=mixA.w*deposit(p,markScale.w,6.);
  if(inkWeight>.0001) result+=inkWeight*deposit(p,grain.z,8.);
  gl_FragColor=vec4(result.rgb*grain.w,result.a);
}
`;

export function createSurface(canvas: HTMLCanvasElement, atlas: HTMLImageElement): DrawSurface | null {
  const gl=canvas.getContext('webgl',{alpha:false,antialias:true,depth:false,stencil:false});
  if (!gl) return null;
  const program=gl.createProgram();
  if (!program) return null;
  for (const [type,source] of [[gl.VERTEX_SHADER,vertexShader],[gl.FRAGMENT_SHADER,fragmentShader]] as const) {
    const shader=gl.createShader(type);
    if (!shader) throw Error("Could not allocate shader");
    gl.shaderSource(shader,source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader) ?? "Shader compile failed");
    gl.attachShader(program,shader); gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program) ?? "Program link failed");
  gl.useProgram(program);
  const position=gl.getAttribLocation(program,'particle');
  const uniform=(name: string)=>gl.getUniformLocation(program,name);
  const view=uniform('view'), mixA=uniform('mixA'), ink=uniform('inkWeight'), scale=uniform('scale');
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position,4,gl.FLOAT,false,0,0);
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,atlas);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.uniform1i(uniform('marks'),0);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(.043,.043,.047,1.);
  return (flow,crop,weights)=>{
    gl.viewport(0,0,canvas.width,canvas.height); gl.clear(gl.COLOR_BUFFER_BIT);
    flow.updateVertices();
    gl.bufferData(gl.ARRAY_BUFFER,flow.vertices,gl.DYNAMIC_DRAW);
    gl.uniform2f(view,crop[0],crop[1]);
    gl.uniform1f(scale,Math.max(.68,Math.sqrt(canvas.width*canvas.height/(crop[0]*crop[1]))/805));
    gl.uniform4f(mixA,weights[0],weights[1],weights[2],weights[3]); gl.uniform1f(ink,weights[4]);
    gl.drawArrays(gl.POINTS,0,flow.count);
  };
}

export function createGrainFallback(canvas: HTMLCanvasElement, atlas: HTMLImageElement): DrawSurface {
  const ctx=canvas.getContext('2d',{alpha:false});
  if (!ctx) throw Error('2D canvas is unavailable');
  const factors=[1.24,1,1.94,3.5,4.45];
  return (flow,crop,weights)=>{
    const w=canvas.width,h=canvas.height;
    ctx.globalAlpha=1;ctx.fillStyle='#0b0b0c';ctx.fillRect(0,0,w,h);
    const scale=Math.max(.68,Math.sqrt(w*h/(crop[0]*crop[1]))/805);
    for(let family=0;family<5;family++){
      if(weights[family]<.002)continue;
      ctx.globalAlpha=weights[family];
      for(let i=0;i<flow.count;i++){
        const x=((flow.x[i]-.5)/crop[0]+.5)*w,y=((flow.y[i]-.5)/crop[1]+.5)*h;
        if(x < -32 || y < -32 || x>w+32 || y>h+32)continue;
        const slot=Math.min(31,Math.floor(flow.seed[i]*32));
        const extra=family===4 ? 4 : 0;
        const d=Math.max(1.15,scale*(flow.size[i]*factors[family]+extra));
        const row=family*2+Math.floor(slot/16);
        ctx.drawImage(atlas,(slot%16)*64,row*64,64,64,x-d/2,y-d/2,d,d);
      }
    }
    ctx.globalAlpha=1;
  };
}
