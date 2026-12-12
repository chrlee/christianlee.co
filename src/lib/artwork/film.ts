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
  uniform float weight;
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
  vec3 raster(vec2 uv, float luma, float noise, float bend) {
    float pitch = clamp(min(extent.x,extent.y)/145.,3.55,6.25);
    vec2 across = vec2(-sin(turn),cos(turn))/extent;
    float row = (local.y-bend)/pitch;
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
  vec3 ember(float luma, float noise, vec2 warp) {
    vec2 q = mat2(.92,.392,-.392,.92)*(local-warp) / clamp(min(extent.x,extent.y)/174.,2.9,5.2);
    float r = length(fract(q)-.5);
    float value = smoothstep(.045,.935,luma + .051*noise);
    float dotInk = 1.-smoothstep(.68*value-.068,.68*value+.068,r);
    float t = clamp(.57*value+.43*dotInk,0.,1.);
    vec3 color = mix(vec3(.032,.018,.015),vec3(.98,.115,.027),smoothstep(.025,.61,t));
    color = mix(color,vec3(1.,.78,.47),smoothstep(.57,.95,t));
    return color + vec3(.12,.09,.054)*noise + .065*pow(t,5.);
  }
  // Solarized monochrome film with a thin split in the silver contours.
  vec3 silver(vec2 uv, float luma, float noise, vec2 drag) {
    vec2 d = (vec2(1.65,1.15) + .36*drag)/extent;
    float a = luminance(uv+d), b = luminance(uv-d);
    vec3 tone = vec3(a*.36+.64*luma,luma,b*.36+.64*luma);
    vec3 curve = .62*exp(-abs(tone-.34)*8.) + .84*exp(-abs(tone-.72)*15.);
    curve += vec3(.27,.32,.39)*smoothstep(.20,.49,tone)*(1.-smoothstep(.53,.88,tone));
    curve += .55*abs(b-a) + .115*noise;
    return vec3(.012,.015,.018)+vec3(.89,.93,1.)*curve;
  }
  // Interpolate independent noise samples in time, including the horizontal
  // interference. The fractional phase advances at the display frame rate.
  float snowAt(vec2 p, float rate) {
    // Offset the phase per cell to avoid pulsing across the whole image.
    float t = tick*rate + grain(p+vec2(17.4,53.1));
    float frame = mod(floor(t),256.);
    float a = grain(p + vec2(frame,mod(frame*19.,67.)));
    float nextFrame = mod(frame+1.,256.);
    float b = grain(p + vec2(nextFrame,mod(nextFrame*19.,67.)));
    float w = smoothstep(0.,1.,fract(t));
    return .5+(mix(a,b,w)-.5)*inversesqrt(1.-2.*w*(1.-w));
  }
  // A monochrome analogue signal. Fine snow carries the image, while the
  // horizontal sync slips by different amounts on neighboring strips.
  vec3 television(vec2 uv, float energy, float slip, float speck) {
    float scan = floor(local.y/1.65);
    float pulse = snowAt(vec2(scan,17.),6.);
    float tear = (pulse-.5)*(.52+energy*17.) + slip;
    vec2 axis = vec2(cos(turn),sin(turn))/extent;
    vec2 pos = uv - tear*axis;
    float signal = luminance(pos);
    float ghost = sampleGray(pos+axis*(4.+9.*energy));
    vec2 uvNoise = floor(vec2((local.x-tear)*.8,scan));
    float coarse = snowAt(uvNoise,15.);
    float snow = .74*coarse+.26*(speck+.5);
    float line = .82+.18*cos(3.80799*local.y);
    float level = .89*signal+.11*ghost;
    float white = smoothstep(.55,.92,level*.53+snow*.77);
    float gray = .051 + level*.31 + white*.66 + (snow-.5)*(.31+.45*energy);
    gray += (pulse-.5)*(.055+energy*.38);
    gray *= line;
    return vec3(.89,.95,1.)*gray + vec3(.03,.016,.008)*level;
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
      gl_FragColor = vec4(vec3(1.),handles*weight);
      return;
    }
    // Bring the displacement back to roughly one screen pixel per pixel
    // of letter travel. The average follows the palm, the detail the fingers.
    vec2 dx = vec2(1.,0.)/vec2(textureSize(wake,0));
    vec2 dy = vec2(0.,1.)/vec2(textureSize(wake,0));
    vec3 impulse = texture2D(wake,uv).rgb;
    vec3 around = .25*(texture2D(wake,uv+dx).rgb+texture2D(wake,uv-dx).rgb
                     +texture2D(wake,uv+dy).rgb+texture2D(wake,uv-dy).rgb);
    vec3 brush = mix(impulse,around,.52);
    vec2 flow = (brush.rg*255.-128.)*.94;
    float energy = smoothstep(.005,.56,brush.b+.12*min(1.,length(flow)/18.));
    float c = cos(turn), s = sin(turn);
    vec2 drag = mat2(c,-s,s,c)*flow;
    vec2 displaced = uv - flow/extent;
    float noise = mode>2.5 ? snowAt(floor(gl_FragCoord.xy),18.)-.5
                           : grain(floor(gl_FragCoord.xy)+mod(floor(tick*12.),4096.))-.5;
    float luma = luminance(displaced);
    vec3 color;
    float cut = 0.;
    // Strong sweeps briefly expose the preceding sheet.
    // Each material breaks along the same marks that form its image.
    if (mode<-.5) {
      color = texture2D(source,uv).rgb;
    } else if (mode<.5) {
      float bend = .61*drag.y+.15*drag.x+energy*5.;
      color = raster(displaced,luma,noise,bend);
      float strip = floor((local.y-bend)/4.);
      cut = energy*smoothstep(.18,.74,grain(vec2(strip,33.)));
      color += energy*vec3(.065,.10,.14);
    } else if (mode<1.5) {
      vec2 drift = .59*drag;
      float ink = grain(floor((local-drift)/3.6));
      float glow = energy*(1.-luma)*smoothstep(.42,.95,ink);
      color = ember(luma+glow*.86,noise,drift);
      cut = energy*(1.-smoothstep(.16,.61,ink));
    } else if (mode<2.5) {
      float ring = length(flow)*.38 + brush.b*7.;
      color = silver(displaced,luma+.12*energy*sin(ring),noise,flow);
      color += vec3(.45,.62,.74)*energy*pow(.5+.5*cos(ring),6.);
      cut = energy*smoothstep(.1,.98,-cos(ring));
    } else {
      float strip = floor(local.y/4.8);
      float band = snowAt(vec2(strip,90.),4.);
      float slip = 1.24*drag.x + energy*44.*(band-.5);
      color = television(displaced,energy,slip,noise);
      cut = energy*smoothstep(.53,.83,band);
    }
    float corner = 1.-smoothstep(9.5,11.,max(edge.x,edge.y));
    float keyline = 1.-smoothstep(.1,.92,abs(inside));
    float brackets = corner*(1.-smoothstep(.55,1.6,abs(inside-.68)));
    vec3 metal = mix(vec3(.96,.95,.9),vec3(1.,.58,.31),held);
    float frame = max(keyline*(.23+.16*selected),brackets*(.38+.62*selected));
    color = mix(color,metal,frame*rim);
    color = mix(color,vec3(1.,.97,.9),handles);
    float opacity = smoothstep(-1.,-.1,inside)*(1.-.88*cut);
    float coverage = clamp(max(opacity,max(handles,frame*rim)),0.,1.);
    gl_FragColor = vec4(clamp(color,0.,1.),coverage*weight);
  }
`;

// Divide by the actual coverage at each pixel. One sheet keeps its own
// color, and overlapping sheets share the same luminance budget.
export const resolveVertex = /* glsl */ `
  varying vec2 coord;
  void main() {
    coord = uv;
    gl_Position = vec4(position.xy * 2.,0.,1.);
  }
`;
export const resolveFragment = /* glsl */ `
  uniform sampler2D layers;
  uniform float weight, strength;
  varying vec2 coord;
  void main() {
    vec4 sum = texture2D(layers,coord);
    float coverage = min(sum.a/weight,1.);
    gl_FragColor = vec4(sum.rgb/max(sum.a,.0001),coverage*strength);
  }
`;
