// Project thin, twisted sheets onto the type grid while the camera is off.
// Density accumulates where the surface folds back on itself.
export const foldVertex = /* glsl */ `
  uniform float time;
  uniform float portrait, pointSize;
  uniform sampler2D wake;
  uniform vec2 extent;
  uniform bool direct;
  varying float density;
  void main() {
    float u = position.x;
    float v = position.y;
    float seed = position.z;
    float t = time * .27;
    float x = u * 1.21;
    float y = .6 * cos(v);
    float z = .53 * sin(v);
    float a = 2.5*x + .68*sin(3.*x + t) + t*.41;
    y += .20*sin(3.*x + 1.81*z - t) + .18*sin(4.*z + 3.*x + t*.7);
    z += .17*cos(7.2*x+3.*y-t) + .14*sin(6.*y + x + t*.5);
    float h = y*cos(a) - z*sin(a);
    float d = y*sin(a) + z*cos(a);
    float weight = sqrt(max(0.,1.-u*u));
    float w = weight * (.83+.21*sin(3.5*x - .6*t));
    vec2 p = vec2(x+.33*d*w + .14*sin(4.*h+1.6*x-t*.42),
                  .73*h*w + .19*sin(2.8*x+.4*t) + .04*x);
    float fray = pow(abs(seed), 18.);
    p += fray * vec2(.42 * seed, .105*sin(9.*x+t+seed*31.));
    p.y += .031*sin(9.*p.x+6.*d+t) + .023*cos(12.*p.y-2.*x-t);
    vec2 upright = vec2(-p.y*1.40 + .28*p.x, p.x*.83);
    vec2 uv = mix(p,upright,portrait);
    if (direct) {
      vec2 shift = texture2D(wake,uv*.5+.5).rg*255.-128.;
      uv += shift * (1.6+.95*seed)/extent;
    }
    gl_Position = vec4(uv,0.,1.);
    gl_PointSize = direct ? pointSize : 1.45;
    density = (.15 + .85*weight) * (.65 + .35*cos(3.*v+2.*x+t)) * (.86 + .42*d);
  }
`;

export const foldFragment = /* glsl */ `
  uniform bool direct;
  varying float density;
  void main() {
    if (direct) {
      float point = 1.-smoothstep(.08,.52,length(gl_PointCoord-.5));
      gl_FragColor = vec4(vec3(.58,.65,.74)*density*point*.92,1.);
    } else gl_FragColor = vec4(vec3(.086*density),1.);
  }
`;

// Each instance is a separate piece of type with a permanent sampling point.
// Its spring can move it far away without smearing the image or distorting the glyph.
export const typeVertex = /* glsl */ `
  uniform sampler2D source;
  uniform vec2 grid, crop, extent;
  uniform float time;
  uniform bool live;
  attribute vec3 cell;
  attribute vec3 motion;
  varying vec2 st;
  varying vec3 color;

  float value(vec2 at) {
    vec3 p = texture2D(source, .5 + (at-.5)*crop).rgb;
    return dot(p,vec3(.26,.64,.10));
  }

  float character(float energy) {
    // Original atlas order is " .:-+=i*xvclzj7aokp#WM%@".
    const float ramp[24] = float[24](0.,1.,3.,2.,7.,4.,5.,10.,22.,9.,11.,14.,8.,12.,6.,13.,16.,17.,15.,18.,19.,20.,21.,23.);
    return ramp[int(clamp(floor(energy*24.),0.,23.))];
  }

  void main() {
    vec2 home = cell.xy;
    float seed = cell.z;
    float heat = min(1.,motion.z);
    float middle = value(home);
    vec2 dx = vec2(.62/grid.x,0.);
    vec2 dy = vec2(0.,.57/grid.y);
    float west = value(home-dx), east = value(home+dx);
    float south = value(home-dy), north = value(home+dy);
    float average = (east+west+north+south)*.25;
    float edge = length(vec2(east-west,north-south));
    float tone;
    if (live) {
      float gray = mix(middle,average,.36);
      float detail = clamp((middle-average)*1.45,-.18,.18);
      tone = smoothstep(.085,.935,gray)*.76 + 1.18*edge + detail;
    } else {
      float fold = mix(average,middle,.42);
      tone = 1.-exp(-fold*1.65);
      tone += .13*edge;
      tone = smoothstep(.065,.985,tone);
    }
    vec2 border = min(home,1.-home);
    float fade = (.27+.73*smoothstep(.01,.17,border.y)) * (.68+.32*smoothstep(.01,.12,border.x));
    float strength = clamp(tone*fade + (seed-.5)*.075,0.,1.);
    float energy = max(strength, heat*(.14+.45*seed));
    float index = character(energy + (seed-.5)*.095);
    float spin = .59 * heat * (seed*2.-1.);
    vec2 q = mat2(cos(spin),sin(spin),-sin(spin),cos(spin)) * (position.xy * extent/grid);
    vec2 pos = home + (motion.xy + q * (1.12 - .28*heat)) / extent;
    gl_Position = vec4(2.*pos-1.,0.,1.);
    st = vec2((index+uv.x)/24.,uv.y);
    vec3 silver = mix(vec3(.48,.60,.72),vec3(1.,.97,.9),smoothstep(.13,.81,energy));
    vec3 fire = mix(vec3(.93,.26,.16),vec3(1.,.8,.5),seed);
    color = mix(silver,fire,smoothstep(.095,.7,heat) * (1.-smoothstep(.39,.55,seed)));
    color *= (.16+1.12*energy)*(.99-.36*heat)*smoothstep(.0,.125,energy);
  }
`;

export const typeFragment = /* glsl */ `
  uniform sampler2D alphabet;
  varying vec2 st;
  varying vec3 color;
  void main() {
    float ink = texture2D(alphabet,st).r;
    gl_FragColor = vec4(color * ink,1.);
  }
`;


// The default live view only crops and mirrors the camera. There is no
// conversion to grayscale or quantization until a filter is opened.
export const cameraVertex = /* glsl */ `
  varying vec2 coord;
  uniform vec2 crop;
  void main() {
    coord = .5 + (uv-.5)*crop;
    gl_Position = vec4(position.xy * 2.,0.,1.);
  }
`;
export const cameraFragment = /* glsl */ `
  uniform sampler2D source;
  varying vec2 coord;
  void main() { gl_FragColor = vec4(texture2D(source,coord).rgb,1.); }
`;
