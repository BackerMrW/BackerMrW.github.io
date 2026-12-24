// 同一套场景编译成几个程序，由文件开头的 #define 决定：
//   都没有   整个画面一次算完
//   RAYS     只追光线，记下每个像素碰到吸积盘的位置、最后射向哪片天空
//   VOLUME   只算发光的气体、喷流和尘埃。它们本来就柔和，低分辨率即可
//   COMPOSE  用上面两份结果拼出画面，不再追光线
precision highp float;

varying vec2 vUv;

uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uCamPos;
uniform mat3 uCamMat;
uniform float uSpin;
uniform float uIsco;
uniform float uDoppler;
uniform float uTorus;
uniform float uJet;
uniform float uPrecess;
uniform float uTanPrecess;
uniform float uSheath;
uniform float uNlr;
uniform float uTexBlend;
uniform int uBand;

uniform sampler2D uDiskTex;
uniform sampler2D uSkyTex;

#ifdef COMPOSE
// 贴图采样默认是低精度，这些存的是数值不是颜色，必须用高精度
uniform float uPhi; // 相机方位角。光路是在 0 度时记下的，整体绕转轴转过去就是现在的
uniform highp sampler2D uRays0; // 第 1 次穿过盘面：半径、方位角、朝向我们的速度分量；w 是射向天空的极角，-1 表示落进视界
uniform highp sampler2D uRays1; // 第 2 次；w 是射向天空的方位角
uniform highp sampler2D uRays2; // 第 3 次；w 的整数部分是光子环左右位置（0–255），小数部分是亮度
uniform highp sampler2D uVolume0; // 第一次碰到盘面之前的气体的光；a 是这段尘埃的透过率
uniform highp sampler2D uVolume1; // 第一次和第二次之间的；a 是到第二次为止的透过率
uniform highp sampler2D uVolume2; // 第二次之后的；a 是全程透过率，-1 表示这条光线落进了视界
uniform vec2 uVolumeSize;
#endif

const float PI = 3.14159265359;
const float TWO_PI = 6.28318530718;
const float RS = 2.0;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.03 + vec3(17.1, 31.7, 11.3);
    a *= 0.5;
  }
  return v;
}

vec3 blackbodyColor(float T) {
  float t = clamp(T, 1000.0, 40000.0) / 100.0;
  float r, g, b;
  if (t <= 66.0) {
    r = 1.0;
    g = clamp(0.390081578769 * log(max(t, 1.0)) - 0.631841443788, 0.0, 1.0);
    b = (t <= 19.0) ? 0.0 : clamp(0.54320678911 * log(max(t - 10.0, 1.0)) - 1.19625408914, 0.0, 1.0);
  } else {
    r = clamp(1.29293618606 * pow(t - 60.0, -0.1332047592), 0.0, 1.0);
    g = clamp(1.12989086090 * pow(t - 60.0, -0.0755148492), 0.0, 1.0);
    b = 1.0;
  }
  return vec3(r, g, b);
}

vec3 ehtPalette(float x) {
  x = clamp(x, 0.0, 1.0);
  vec3 c0 = vec3(0.01, 0.002, 0.005);
  vec3 c1 = vec3(0.48, 0.05, 0.01);
  vec3 c2 = vec3(0.96, 0.36, 0.03);
  vec3 c3 = vec3(1.00, 0.84, 0.32);
  vec3 c4 = vec3(1.00, 0.99, 0.94);
  if (x < 0.25) return mix(c0, c1, x * 4.0);
  if (x < 0.55) return mix(c1, c2, (x - 0.25) / 0.30);
  if (x < 0.85) return mix(c2, c3, (x - 0.55) / 0.30);
  return mix(c3, c4, (x - 0.85) / 0.15);
}

// --- Sample Top-Down Disk Texture with Dual-Phase Differential Keplerian Flow ---
vec3 sampleDiskTexture(float r, float phi, float rIn, float rOut) {
  float rNorm = clamp((r - rIn) / (rOut - rIn), 0.0, 1.0);
  float texRad = mix(0.112, 0.478, pow(rNorm, 0.80));

  float omega = 10.8 / (pow(max(r, 1.4), 1.35) + uSpin);
  float angle1 = phi - uTime * omega * 0.65;
  float angle2 = phi - uTime * omega * 0.38 + 2.1;

  vec2 uv1 = vec2(0.5) + texRad * vec2(cos(angle1), sin(angle1));
  vec2 uv2 = vec2(0.5) + texRad * vec2(cos(angle2), sin(angle2));

  vec3 s1 = pow(texture2D(uDiskTex, uv1).rgb, vec3(2.2));
  vec3 s2 = pow(texture2D(uDiskTex, uv2).rgb, vec3(2.2));
  vec3 texCol2 = mix(s1, s2, 0.42) * 1.75;
  if (uTexBlend > 0.99) return texCol2;

  float spiral = fbm3(vec3(r * 0.75, sin(phi * 3.0 - r * 1.4 - uTime * 0.5), cos(phi * 3.0 - r * 1.4 - uTime * 0.5)));
  vec3 procCol = vec3(1.0, 0.72, 0.42) * (0.45 + 0.95 * spiral);
  return mix(procCol, texCol2, uTexBlend);
}

vec3 sampleBackground(float theta, float phi) {
  vec2 uv = vec2(fract(phi / TWO_PI + 0.5), clamp(theta / PI, 0.002, 0.998));
  vec3 sky = pow(texture2D(uSkyTex, uv).rgb, vec3(2.2));
  if (uBand == 2) return sky * 0.05;
  if (uBand == 1) return sky * vec3(1.3, 0.85, 0.55) * 0.75;
  return sky * 0.98;
}

// --- Relativistic Accretion Disk Emission (Novikov-Thorne + Liouville Beaming + Doppler Shift) ---
// proj：盘面转动方向与视线反方向夹角的余弦
vec4 diskEmission(float r, float phi, float proj, float rIn, float rOut) {
  float rNorm = (r - rIn) / (rOut - rIn);

  float ntInner = pow(max(1.0 - sqrt(rIn / max(r, rIn + 0.001)), 0.0), 0.25);
  float innerFade = smoothstep(rIn, rIn + 0.32, r);
  float outerFade = 1.0 - smoothstep(rOut * 0.62, rOut, r);
  float radialProfile = (0.30 + 1.62 * ntInner) * pow(rIn / max(r, rIn), 0.76) * innerFade * outerFade;

  float beta = clamp(1.0 / sqrt(max(r - 0.5 * RS, 1.04)), 0.0, 0.80);
  float gamma = inversesqrt(max(1.0 - beta * beta, 0.04));
  float betaProj = proj * beta;

  float gravRedshift = sqrt(max(1.0 - RS / max(r, RS + 0.02), 0.04));
  float gFactor = gravRedshift / max(gamma * (1.0 - betaProj), 0.14);
  float gEffective = mix(1.0, gFactor, uDoppler);
  float beaming = pow(clamp(gEffective, 0.18, 3.4), 3.35);

  float T_rest = mix(17500.0, 2200.0, pow(rNorm, 0.54));
  float T_obs = T_rest * clamp(gEffective, 0.32, 2.7);

  vec3 texCol = sampleDiskTexture(r, phi, rIn, rOut);
  float texLum = dot(texCol, vec3(0.299, 0.587, 0.114));
  vec3 bbCol = blackbodyColor(T_obs);

  vec3 col;
  if (uBand == 0) {
    vec3 shiftedTex = mix(texCol, bbCol * (texLum * 2.15 + 0.26), 0.54 * uDoppler + 0.14);
    col = shiftedTex * radialProfile * beaming * 2.55;
  } else if (uBand == 1) {
    float irProfile = pow(rNorm, 0.35) * outerFade * innerFade * 1.45 + radialProfile * 0.48;
    vec3 irCol = mix(vec3(1.0, 0.38, 0.10), vec3(1.0, 0.86, 0.56), clamp(texLum * 1.6, 0.0, 1.0));
    col = irCol * irProfile * mix(1.0, beaming, 0.55) * 1.75;
  } else {
    float ehtProfile = exp(-abs(r - rIn * 1.15) * 0.68) * 2.45 + radialProfile * 0.65;
    float ehtInt = clamp((texLum * 1.55 + 0.36) * ehtProfile * beaming * 0.88, 0.0, 1.7);
    col = ehtPalette(ehtInt * 0.72) * (1.25 + ehtInt * 1.55);
  }

  float alpha = clamp((texLum * 1.38 + 0.24) * innerFade * outerFade * 0.93, 0.0, 0.96);
  return alpha > 0.001 ? vec4(col, alpha) : vec4(0.0); // 几乎透明的盘缘不发光
}

// 穿过盘面处的半径、方位角、转动方向与视线的夹角余弦；不在盘的范围内时半径为 0
vec3 diskHit(vec3 pos, vec3 rayDir, float rIn, float rOut) {
  float r = length(pos.xz);
  if (r < rIn || r > rOut) return vec3(0.0);
  return vec3(r, atan(pos.z, pos.x), dot(normalize(vec3(-pos.z, 0.0, pos.x)), -rayDir));
}

// --- Volumetric Flared Disk Atmosphere & Relativistic X-Ray Corona ---
vec3 evalDiskAtmosphereAndCorona(vec3 p, vec3 rayDir, float rIn) {
  float rho = length(p.xz);
  float ay = abs(p.y);
  vec3 emit = vec3(0.0);

  // 1) Hot Relativistic Comptonizing X-Ray Corona hovering above/below inner disk (r < 7.5 r_g)
  if (uNlr > 0.01 && rho < 7.5 && ay < 4.5) {
    float r3d = length(p);
    float coronaShell = exp(-pow((r3d - (rIn + 0.9)) / 1.9, 2.0)) * exp(-ay * 0.55);
    float turb = 0.65 + 0.55 * noise3(p * 0.85 - vec3(0.0, uTime * 0.9, 0.0));
    vec3 corCol = (uBand == 2) ? vec3(1.0, 0.58, 0.18) : ((uBand == 1) ? vec3(1.0, 0.68, 0.35) : vec3(0.68, 0.84, 1.0));
    emit += corCol * coronaShell * turb * uNlr * 0.14;
  }

  // 2) Flared 3D Disk Plasma Haze (gives physical thickness when viewed edge-on!)
  if (rho > rIn * 0.95 && rho < 15.0) {
    float diskH = 0.22 + 0.055 * (rho - rIn);
    if (ay < diskH * 2.2) {
      float vert = exp(-(ay * ay) / (diskH * diskH * 0.65));
      float ang = atan(p.z, p.x) - uTime * (4.0 / pow(max(rho, 1.5), 1.3));
      float wisp = 0.5 + 0.5 * noise3(vec3(cos(ang) * rho * 0.45, p.y * 1.8, sin(ang) * rho * 0.45));
      vec3 velDir = normalize(vec3(-p.z, 0.0, p.x));
      float dop = 1.0 + 0.55 * uDoppler * dot(velDir, -rayDir);
      float radFade = smoothstep(rIn, rIn + 1.0, rho) * (1.0 - smoothstep(10.0, 15.0, rho));
      vec3 hazeCol = (uBand == 2) ? vec3(0.95, 0.38, 0.06) : mix(vec3(0.95, 0.42, 0.12), vec3(0.75, 0.88, 1.0), exp(-(rho - rIn) * 0.3));
      emit += hazeCol * vert * wisp * radFade * max(dop, 0.25) * 0.075;
    }
  }
  return emit;
}

// --- Hubble-Style Biconical Narrow-Line Region ([O III] 5007A Photo-Ionization Cones) ---
vec3 evalIonizationCones(vec3 p) {
  if (uNlr <= 0.01 || uBand == 2) return vec3(0.0);
  float ay = abs(p.y);
  if (ay < 6.0 || ay > 68.0) return vec3(0.0);
  float rho = length(p.xz);
  // Opening half-angle ~38 deg matching the dusty torus funnel
  float coneR = ay * 0.78;
  if (rho > coneR * 1.25) return vec3(0.0);

  float coneMask = 1.0 - smoothstep(coneR * 0.55, coneR * 1.12, rho);
  // Hollow out the inner jet channel slightly so the jet shines cleanly inside the ionization cone
  float innerClear = smoothstep(1.2, 4.2, rho);
  float radialFade = smoothstep(6.0, 14.0, ay) * (1.0 - smoothstep(38.0, 68.0, ay));

  // Filamentary photo-ionized gas clouds streaming outward
  float clouds = fbm3(vec3(p.x * 0.085, ay * 0.065 - uTime * 0.12, p.z * 0.085));
  float fil = smoothstep(0.36, 0.80, clouds);

  // Authentic [O III] emerald-teal + H-alpha/NII subtle violet-rose nebular tint in Optical
  vec3 nlrCol = (uBand == 0)
    ? mix(vec3(0.08, 0.62, 0.58), vec3(0.32, 0.45, 0.95), smoothstep(0.45, 0.85, clouds))
    : vec3(0.85, 0.32, 0.16) * 0.45; // Warm dust scattering in JWST Infrared

  return nlrCol * coneMask * innerClear * radialFade * fil * uNlr * 0.022;
}

// --- 3D Volumetric Clumpy Dusty Torus ---
vec2 evalDustyTorus(vec3 p) {
  if (uTorus <= 0.01) return vec2(0.0);
  float rho = length(p.xz);
  if (rho < 13.0 || rho > 33.0 || abs(p.y) > 10.5) return vec2(0.0);

  float rMajor = 22.0;
  vec2 q = vec2(rho - rMajor, p.y * 1.18);
  float distFromTube = length(q);
  float tubeMask = 1.0 - smoothstep(2.0, 7.6, distFromTube);
  if (tubeMask <= 0.001) return vec2(0.0);

  float ang = atan(p.z, p.x) - uTime * 0.028;
  vec3 sp = vec3(cos(ang) * rho * 0.16, p.y * 0.24, sin(ang) * rho * 0.16);
  float clump = fbm3(sp * 1.35 + vec3(0.0, 0.0, 2.3));
  float fine = noise3(sp * 3.8);
  float density = tubeMask * smoothstep(0.32, 0.82, clump * 0.78 + fine * 0.22) * uTorus;
  float innerWall = exp(-max(rho - 14.2, 0.0) * 0.38) * (1.0 - smoothstep(0.0, 6.5, abs(p.y)));
  return vec2(density, innerWall);
}

// --- 3D Lense-Thirring Precessing & MHD Kink-Unstable Jet Spine ---
vec2 jetCenterXZ(float y, float t) {
  if (uPrecess <= 0.001) return vec2(0.0);
  float ay = abs(y);
  float sgnY = sign(y);
  float tRet = t * 0.55 - ay * 0.036;
  float coneAmp = ay * uTanPrecess * smoothstep(2.0, 12.0, ay);
  vec2 prec = coneAmp * vec2(cos(tRet), sin(tRet)) * sgnY;

  float kinkAmp = uPrecess * 0.38 * pow(max(ay - 12.0, 0.0), 1.18) * 0.14;
  float kinkPhase = ay * 0.145 - t * 1.35;
  vec2 kink = kinkAmp * vec2(cos(kinkPhase), sin(kinkPhase));
  return prec + kink;
}

// --- Limb-Brightened Spine-Sheath Jet ---
vec3 evalRelativisticJet(vec3 p, vec3 rayDir) {
  if (uJet <= 0.01) return vec3(0.0);
  float ay = abs(p.y);
  if (ay < 1.8 || ay > 125.0) return vec3(0.0);

  float jetRadius = 0.58 + 0.175 * pow(ay, 0.64);
  vec2 centerXZ = jetCenterXZ(p.y, uTime);
  vec2 relXZ = p.xz - centerXZ;
  float rho = length(relXZ);
  if (rho > jetRadius * 2.4) return vec3(0.0);

  float sgnY = sign(p.y);
  vec2 cNext = jetCenterXZ(p.y + sgnY * 0.8, uTime);
  vec3 jetVelDir = normalize(vec3(cNext.x - centerXZ.x, sgnY * 0.8, cNext.y - centerXZ.y));

  float bzPower = (0.14 + 0.92 * uSpin * uSpin) * uJet;
  float u = rho / max(jetRadius, 0.1);

  float hollowSpine = exp(-(u * u) / 0.24);
  float brightSheath = exp(-pow((u - 0.86) / 0.27, 2.0));
  float outerHalo = exp(-(u * u) / 1.85) * 0.22;

  float radialSpine = hollowSpine * mix(1.0, 0.28, uSheath);
  float radialSheath = brightSheath * mix(0.25, 1.38, uSheath);

  float phi = atan(relXZ.y, relXZ.x);
  float helixPhase = phi * 2.0 - sgnY * ay * 0.42 + uTime * 2.1;
  float helix = 0.58 + 0.42 * sin(helixPhase);

  float accelFrac = 1.0 - exp(-ay / 20.0);
  float betaSheath = mix(0.28, 0.78, accelFrac);
  float betaSpine = mix(0.38, 0.93, accelFrac);

  float cosThetaJet = dot(jetVelDir, -rayDir);
  float gammaSheath = inversesqrt(1.0 - betaSheath * betaSheath);
  float deltaSheath = 1.0 / max(gammaSheath * (1.0 - betaSheath * cosThetaJet), 0.12);
  float beamSheath = pow(clamp(deltaSheath, 0.22, 3.8), mix(0.0, 2.25, uDoppler));

  float gammaSpine = inversesqrt(1.0 - betaSpine * betaSpine);
  float deltaSpine = 1.0 / max(gammaSpine * (1.0 - betaSpine * cosThetaJet), 0.10);
  float beamSpine = pow(clamp(deltaSpine, 0.15, 4.8), mix(0.0, 2.45, uDoppler));

  float plasmoidWave = pow(max(0.0, sin(ay * 0.26 - uTime * 2.6 + phi * 0.5)), 6.0);
  float knots = 0.55 + 0.55 * noise3(vec3(relXZ.x * 0.55, ay * 0.28 - uTime * 2.9, relXZ.y * 0.55)) + 0.88 * plasmoidWave;

  float launchFade = smoothstep(1.8, 3.8, ay) * (1.0 - smoothstep(78.0, 125.0, ay));
  float distComp = 1.0 / (1.0 + ay * 0.010);

  float spineEmit = radialSpine * beamSpine * (0.7 + 0.3 * helix);
  float sheathEmit = (radialSheath * helix * knots + outerHalo) * beamSheath;
  float totalIntensity = (spineEmit + sheathEmit) * bzPower * launchFade * distComp * 0.16;

  vec3 jetCol;
  if (uBand == 0) {
    vec3 sheathCol = mix(vec3(0.26, 0.48, 1.0), vec3(0.65, 0.86, 1.0), clamp(plasmoidWave * 1.2 + brightSheath * 0.4, 0.0, 1.0));
    vec3 spineCol = vec3(0.92, 0.97, 1.0);
    jetCol = mix(sheathCol, spineCol, clamp(spineEmit / max(spineEmit + sheathEmit, 0.001), 0.0, 1.0));
  } else if (uBand == 1) {
    jetCol = mix(vec3(0.85, 0.38, 0.62), vec3(1.0, 0.78, 0.55), clamp(plasmoidWave, 0.0, 1.0)) * 0.6;
  } else {
    jetCol = ehtPalette(clamp(totalIntensity * 5.2, 0.0, 1.0)) * 1.48;
  }
  return jetCol * totalIntensity;
}

vec3 photonRing(float glow, float side) {
  vec3 col = (uBand == 2) ? vec3(1.0, 0.68, 0.24) : mix(vec3(1.0, 0.72, 0.42), vec3(0.82, 0.93, 1.0), side);
  return col * glow * 0.55 * mix(1.0, 0.55 + 1.15 * side, uDoppler);
}

// Soft-knee HDR encoding into 8-bit RGBA framebuffer (preserves highlights up to ~12.0 for Pass 2 Bloom!)
vec4 encodeHDR(vec3 light) {
  // Store normalized HDR excess luminance in alpha channel for crisp optical bloom extraction
  float lum = dot(light, vec3(0.2126, 0.7152, 0.0722));
  return vec4(clamp(light / (vec3(1.0) + light * 0.18), 0.0, 1.0), clamp((lum - 0.75) / 4.5, 0.0, 1.0));
}

#ifdef COMPOSE
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec4 rays0 = texture2D(uRays0, uv);
  vec4 rays1 = texture2D(uRays1, uv);
  vec4 rays2 = texture2D(uRays2, uv);
  bool hitHorizon = rays0.w < 0.0;

  // 放大低分辨率的气体。视界边缘两侧差别很大，只取和这个像素同一侧的点，否则边缘会有锯齿
  vec2 p = uv * uVolumeSize - 0.5;
  vec2 f = fract(p);
  vec4 front = vec4(0.0), middle = vec4(0.0), back = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 corner = vec2(i == 1 || i == 3 ? 1.0 : 0.0, i > 1 ? 1.0 : 0.0);
    vec2 at = (floor(p) + 0.5 + corner) / uVolumeSize;
    vec2 near = mix(1.0 - f, f, corner);
    vec4 m = texture2D(uVolume1, at);
    vec4 b = texture2D(uVolume2, at);
    float w = near.x * near.y * ((b.a < 0.0) == hitHorizon ? 1.0 : 1e-4) + 1e-6;
    front += w * texture2D(uVolume0, at);
    middle += w * m;
    back += w * vec4(b.rgb, b.a < 0.0 ? m.a : b.a);
    total += w;
  }
  front /= total;
  middle /= total;
  back /= total;

  float rHorizon = 1.0 + sqrt(max(1.0 - uSpin * uSpin, 0.001));
  float rDiskIn = max(uIsco, rHorizon + 0.16);
  float rDiskOut = 15.8;
  vec3 light = front.rgb;
  float transmittance = 1.0; // 只算盘面的遮挡
  if (rays0.x > 0.0) {
    vec4 disk = diskEmission(rays0.x, rays0.y - uPhi, rays0.z, rDiskIn, rDiskOut);
    light += front.a * disk.rgb;
    transmittance *= 1.0 - disk.a * 0.84;
  }
  light += transmittance * middle.rgb;
  if (rays1.x > 0.0) {
    vec4 disk = diskEmission(rays1.x, rays1.y - uPhi, rays1.z, rDiskIn, rDiskOut);
    light += transmittance * middle.a * disk.rgb;
    transmittance *= 1.0 - disk.a * 0.84;
  }
  light += transmittance * back.rgb;
  if (rays2.x > 0.0) { // 第三次紧贴黑洞绕行，和第二次之间碰不到外围的尘埃，透过率相同
    vec4 disk = diskEmission(rays2.x, rays2.y - uPhi, rays2.z, rDiskIn, rDiskOut);
    light += transmittance * middle.a * disk.rgb;
    transmittance *= 1.0 - disk.a * 0.84;
  }
  if (!hitHorizon) light += transmittance * back.a * (sampleBackground(rays0.w, rays1.w - uPhi) + photonRing(fract(rays2.w), floor(rays2.w) / 255.0));
  gl_FragColor = encodeHDR(light);
}
#else
void main() {
  vec2 ndc = (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y);
  float fov = 0.85;
  vec3 rayDir = normalize(uCamMat * normalize(vec3(ndc.x * fov, ndc.y * fov, 1.0)));
  vec3 pos = uCamPos;

  vec3 L = cross(pos, rayDir);
  float h2 = dot(L, L);

  float rHorizon = 1.0 + sqrt(max(1.0 - uSpin * uSpin, 0.001));
  float rDiskIn = max(uIsco, rHorizon + 0.16);
  float rDiskOut = 15.8;

  vec3 accumLight = vec3(0.0);
  float transmittance = 1.0;
  bool hitHorizon = false;
  float minR = 1000.0;
  float minRSign = 0.0;
  int hitCount = 0; // 穿过盘面的次数，只有 RAYS 和 VOLUME 用
#ifdef RAYS
  vec3 hits[3];
  hits[0] = hits[1] = hits[2] = vec3(0.0);
#endif
#ifdef VOLUME
  // 分段记下光和尘埃的透过率，盘面的遮挡留给拼合时按原生分辨率算
  vec4 front = vec4(0.0);
  vec4 middle = vec4(0.0);
#endif

  float maxEscapeR = max(145.0, length(uCamPos) + 30.0);
  float jetConeSlope = uTanPrecess + 0.36;

  for (int i = 0; i < 140; i++) {
    float r2 = dot(pos, pos);
    float r = sqrt(r2);
    if (r < minR) {
      minR = r;
      // Track prograde vs retrograde side for asymmetric Kerr photon ring brightening
      vec3 spinVel = normalize(vec3(-pos.z, 0.0, pos.x) + vec3(1e-5));
      minRSign = dot(spinVel, -rayDir);
    }

    if (r < rHorizon * 1.02) {
      hitHorizon = true;
      break;
    }
    if (r > maxEscapeR && dot(pos, rayDir) > 0.0) {
      break;
    }

    float ay = abs(pos.y);
    float rho2 = dot(pos.xz, pos.xz);
    float maxJetR = 2.6 + ay * jetConeSlope;
    bool inJetBound = (uJet > 0.01 && ay > 1.75 && ay < 125.0 && rho2 < maxJetR * maxJetR);
    bool inTorusBound = (uTorus > 0.01 && ay < 10.6 && rho2 > 168.0 && rho2 < 1090.0);

    float stepSize = clamp(r * 0.068, 0.055, 2.55);
    if (ay < stepSize * 1.6 && r > rDiskIn * 0.8 && r < rDiskOut * 1.15) {
      stepSize = min(stepSize, max(ay * 0.65, 0.045));
    }

    // Schwarzschild light bending + ad-hoc frame-dragging term (approximation, not a Kerr geodesic)
    float invR4 = 1.0 / max(r2 * r2, 0.04);
    vec3 accel = (-1.5 * RS * h2 * invR4 / max(r, 0.1)) * pos;
    accel += vec3(pos.z, 0.0, -pos.x) * (uSpin * 0.285 * invR4);

    vec3 prevPos = pos;
    vec3 nextDir = normalize(rayDir + accel * stepSize);
    vec3 nextPos = pos + nextDir * stepSize;

    // 1. Exact Equatorial Accretion Disk Intersection
    if ((prevPos.y > 0.0 && nextPos.y <= 0.0) || (prevPos.y < 0.0 && nextPos.y >= 0.0)) {
      float frac = abs(prevPos.y) / max(abs(prevPos.y - nextPos.y), 1e-5);
      vec3 hitPos = mix(prevPos, nextPos, frac);
      vec3 hit = diskHit(hitPos, nextDir, rDiskIn, rDiskOut);
#ifdef RAYS
      if (hit.x > 0.0) {
        if (hitCount == 0) hits[0] = hit;
        else if (hitCount == 1) hits[1] = hit;
        else if (hitCount == 2) hits[2] = hit;
        hitCount++;
      }
#elif defined(VOLUME)
      if (hit.x > 0.0) {
        if (hitCount == 0) front = vec4(accumLight, transmittance);
        else if (hitCount == 1) middle = vec4(accumLight - front.rgb, transmittance);
        hitCount++;
      }
#else
      vec4 diskSample = hit.x > 0.0 ? diskEmission(hit.x, hit.y, hit.z, rDiskIn, rDiskOut) : vec4(0.0);
      if (diskSample.a > 0.001) {
        accumLight += transmittance * diskSample.rgb;
        transmittance *= (1.0 - diskSample.a * 0.84);
      }
#endif
    }

#ifndef RAYS
    // 2. Volumetric Disk Atmosphere & Hot X-Ray Corona
    if (r < 16.0 && ay < 4.8) {
      accumLight += transmittance * evalDiskAtmosphereAndCorona(pos, nextDir, rDiskIn) * stepSize;
    }

    // 3. Volumetric Jet (tight bounding-cone gated)
    if (inJetBound) {
      accumLight += transmittance * evalRelativisticJet(pos, nextDir) * stepSize;
    }

    // 4. Hubble-style Biconical [O III] Narrow-Line Ionization Cones
    if (uNlr > 0.01 && ay > 6.0 && ay < 68.0 && rho2 < ay * ay * 0.96) {
      accumLight += transmittance * evalIonizationCones(pos) * stepSize;
    }

    // 5. Volumetric Clumpy Dusty Torus
    if (inTorusBound) {
      vec2 torusData = evalDustyTorus(pos);
      float dDust = torusData.x;
      float innerGlow = torusData.y;
      if (dDust > 0.002) {
        float extCoeff = (uBand == 0) ? 0.24 : ((uBand == 1) ? 0.045 : 0.012);
        float absorb = exp(-dDust * extCoeff * stepSize);
        vec3 dustColor = (uBand == 1)
          ? mix(vec3(0.65, 0.16, 0.04), vec3(1.0, 0.62, 0.22), innerGlow) * (0.28 + 1.45 * innerGlow)
          : mix(vec3(0.08, 0.03, 0.015), vec3(0.95, 0.36, 0.09), innerGlow) * (0.04 + 0.52 * innerGlow);
        if (uBand == 2) dustColor *= 0.05;
        accumLight += transmittance * dustColor * dDust * stepSize * 0.85;
        transmittance *= absorb;
      }
    }
#endif

    pos = nextPos;
    rayDir = nextDir;
    if (transmittance < 0.015) break;
  }

#ifdef VOLUME
  if (hitCount == 0) front = vec4(accumLight, transmittance);
  if (hitCount < 2) middle = vec4(accumLight - front.rgb, transmittance);
  gl_FragData[0] = front;
  gl_FragData[1] = middle;
  gl_FragData[2] = vec4(accumLight - front.rgb - middle.rgb, hitHorizon ? -1.0 : transmittance);
#else
  float skyTheta = acos(clamp(rayDir.y, -1.0, 1.0));
  float skyPhi = atan(rayDir.z, rayDir.x);

  // Asymmetric Kerr Photon Ring (n >= 2 higher-order lensed crescent brighter on approaching side)
  float photonSphere = 1.5 * RS * (1.0 - 0.11 * uSpin * max(minRSign, 0.0));
  float ringDist = abs(minR - photonSphere);
  float ringGlow = ringDist < 0.34 ? exp(-ringDist * 15.5) : 0.0;
  float ringSide = clamp(minRSign * 0.5 + 0.5, 0.0, 1.0);

#ifdef RAYS
  gl_FragData[0] = vec4(hits[0], hitHorizon ? -1.0 : skyTheta);
  gl_FragData[1] = vec4(hits[1], skyPhi);
  gl_FragData[2] = vec4(hits[2], floor(ringSide * 255.0) + min(ringGlow, 0.999));
#else
  if (!hitHorizon) accumLight += transmittance * (sampleBackground(skyTheta, skyPhi) + photonRing(ringGlow, ringSide));
  gl_FragColor = encodeHDR(accumLight);
#endif
#endif
}
#endif
