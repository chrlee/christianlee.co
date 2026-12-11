// A projected sheet of film. Its texture stays registered to the live view,
// while the print screen and fine linework rotate with the sheet.
export const filmVertex = /* glsl */ `
  uniform vec2 extent, origin, bounds, tilt;
  uniform float turn;
  varying vec2 local;
  void main() {
    local = position.xy * (bounds + 32.);
    float c=cos(turn), s=sin(turn);
    vec2 p = mat2(c,s,-s,c)*local;
    float z = 1.+dot(p,tilt)/max(bounds.x,bounds.y);
    vec2 clip = (2.*origin/extent-1.)*z + 2.*p/extent;
    gl_Position = vec4(clip,0.,z);
  }
`;

export const filmFragment = /* glsl */ `
  uniform sampler2D source, wake;
  uniform vec2 crop, extent, bounds, viewport, grabA, grabB;
  uniform float turn, mode, selected, held, rim, tick;
  uniform bool live;
  varying vec2 local;
  float grain(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * .1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float sampleGray(vec2 uv) {
    vec3 s = texture2D(source,.5+(uv-.5)*crop).rgb;
    return dot(s,vec3(.26,.64,.1));
  }
  float luminance(vec2 uv) {
    if (live) return smoothstep(.035,.965,sampleGray(uv));
    vec2 d = 2.8/extent;
    float g = .36*sampleGray(uv) + .16*(sampleGray(uv+d) + sampleGray(uv-d)
                + sampleGray(uv+vec2(d.x,-d.y)) + sampleGray(uv+vec2(-d.x,d.y)));
    return 1.-exp(-g*1.78);
  }
  // Each scan line rises according to the image along its original row.
  vec3 raster(vec2 uv, float luma, float noise) {
    float pitch = clamp(min(extent.x,extent.y)/145.,3.55,6.25);
    vec2 across = vec2(-sin(turn),cos(turn))/extent;
    float row = local.y/pitch;
    float light = 0., haze = 0.;
    for (int i=-3; i<=3; i++) {
      float dy = float(i)-fract(row);
      vec2 pt = uv + across*dy*pitch;
      float z = sampleGray(pt);
      if (!live) {
        float neighbor = sampleGray(pt+vec2(cos(turn),sin(turn))*pitch*.72/extent);
        z = 1.-exp(-1.64*(z*.62+neighbor*.38));
      }
      float height = (z-.38)*pitch*3.1;
      float distanceToLine = abs(dy*pitch + height);
      float strength = .083+1.11*pow(z,1.26);
      float line = 1.-smoothstep(.12,.67+z*.71,distanceToLine);
      light += strength*line;
      haze += strength*exp(-distanceToLine*1.22);
    }
    return vec3(.013,.02,.028) + vec3(.6,.77,.95)*(.19*haze + .15*luma)
           + mix(vec3(.5,.68,.89),vec3(.99,.99,.95),luma)*light + .036*noise;
  }
  // A warm, screened emulsion. The dots grow and merge in the highlights.
  vec3 ember(float luma, float noise) {
    vec2 q = mat2(.92,.392,-.392,.92)*local / clamp(min(extent.x,extent.y)/174.,2.9,5.2);
    float r = length(fract(q)-.5);
    float value = smoothstep(.045,.935,luma + .051*noise);
    float dotInk = 1.-smoothstep(.68*value-.068,.68*value+.068,r);
    float t = clamp(.57*value+.43*dotInk,0.,1.);
    vec3 color = mix(vec3(.032,.018,.015),vec3(.98,.115,.027),smoothstep(.025,.61,t));
    color = mix(color,vec3(1.,.78,.47),smoothstep(.57,.95,t));
    return color + vec3(.12,.09,.054)*noise + .065*pow(t,5.);
  }
  // Solarized monochrome film with a thin split in the silver contours.
  vec3 silver(vec2 uv, float luma, float noise) {
    vec2 d = vec2(1.65,1.15)/extent;
    float a = luminance(uv+d), b = luminance(uv-d);
    vec3 tone = vec3(a*.36+.64*luma,luma,b*.36+.64*luma);
    vec3 curve = .62*exp(-abs(tone-.34)*8.) + .84*exp(-abs(tone-.72)*15.);
    curve += vec3(.27,.32,.39)*smoothstep(.20,.49,tone)*(1.-smoothstep(.53,.88,tone));
    curve += .55*abs(b-a) + .115*noise;
    return vec3(.012,.015,.018)+vec3(.89,.93,1.)*curve;
  }
  float grip(vec2 p, vec2 point) {
    float d = length(p-point);
    return (1.-smoothstep(1.7,2.7,d))+.84*(1.-smoothstep(.3,1.25,abs(d-8.)));
  }
  void main() {
    vec2 uv = gl_FragCoord.xy/viewport;
    vec2 pixels = uv*extent;
    vec2 edge = .5*bounds-abs(local);
    float inside = min(edge.x,edge.y);
    float handles = held*(grip(pixels,grabA)+grip(pixels,grabB));
    if (inside < -1.) {
      float shade = .68*exp(inside*.22)*rim;
      gl_FragColor = vec4(vec3(handles),max(shade,handles));
      return;
    }
    vec3 impulse = texture2D(wake,uv).rgb;
    vec2 flow = (impulse.rg*255.-128.)*.35;
    vec2 displaced = uv - flow/extent;
    float noise = grain(floor(gl_FragCoord.xy)+tick)-.5;
    float luma = luminance(displaced);
    vec3 color;
    if (mode<.5) color = raster(displaced,luma,noise);
    else if (mode<1.5) color = ember(luma,noise);
    else color = silver(displaced,luma,noise);
    color += impulse.b * vec3(.15,.08,.035);
    float corner = 1.-smoothstep(9.5,11.,max(edge.x,edge.y));
    float keyline = 1.-smoothstep(.1,.92,abs(inside));
    float brackets = corner*(1.-smoothstep(.55,1.6,abs(inside-.68)));
    vec3 metal = mix(vec3(.96,.95,.9),vec3(1.,.58,.31),held);
    float frame = max(keyline*(.23+.16*selected),brackets*(.38+.62*selected));
    color = mix(color,metal,frame*rim);
    color = mix(color,vec3(1.,.97,.9),handles);
    gl_FragColor = vec4(color,max(smoothstep(-1.,-.1,inside),max(handles,frame*rim)));
  }
`;
