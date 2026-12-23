precision highp float;
varying vec2 vUv;

uniform sampler2D uSceneTex;
uniform vec2 uTexelSize;
uniform float uBloomStrength;

vec3 decodeHDR(vec3 enc) {
  return enc / max(vec3(1.0) - enc * 0.18, vec3(0.08));
}

vec3 acesFilm(vec3 x) {
  float a = 2.51;
  float b = 0.03;
  float c = 2.43;
  float d = 0.59;
  float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 sampleBright(vec2 uv) {
  vec4 s = texture2D(uSceneTex, clamp(uv, vec2(0.002), vec2(0.998)));
  vec3 hdr = decodeHDR(s.rgb);
  return hdr * s.a;
}

void main() {
  vec4 center = texture2D(uSceneTex, vUv);
  vec3 col = decodeHDR(center.rgb);

  if (uBloomStrength > 0.01) {
    // Multi-scale physical optical PSF halo (tight inner glow + wide atmospheric corona + subtle horizontal anamorphic streak)
    vec3 bloomTight = vec3(0.0);
    vec3 bloomWide = vec3(0.0);

    // 8-direction tight halo (radius ~3.5 px)
    vec2 t1 = uTexelSize * 3.5;
    bloomTight += sampleBright(vUv + vec2( t1.x,  0.0));
    bloomTight += sampleBright(vUv + vec2(-t1.x,  0.0));
    bloomTight += sampleBright(vUv + vec2( 0.0,  t1.y));
    bloomTight += sampleBright(vUv + vec2( 0.0, -t1.y));
    bloomTight += sampleBright(vUv + vec2( t1.x,  t1.y) * 0.707);
    bloomTight += sampleBright(vUv + vec2(-t1.x,  t1.y) * 0.707);
    bloomTight += sampleBright(vUv + vec2( t1.x, -t1.y) * 0.707);
    bloomTight += sampleBright(vUv + vec2(-t1.x, -t1.y) * 0.707);
    bloomTight *= 0.125;

    // 8-direction wide soft corona (radius ~11 px) + subtle telescope horizontal glare
    vec2 t2 = uTexelSize * 11.5;
    bloomWide += sampleBright(vUv + vec2( t2.x * 1.4,  0.0)) * 1.25;
    bloomWide += sampleBright(vUv + vec2(-t2.x * 1.4,  0.0)) * 1.25;
    bloomWide += sampleBright(vUv + vec2( 0.0,  t2.y));
    bloomWide += sampleBright(vUv + vec2( 0.0, -t2.y));
    bloomWide += sampleBright(vUv + vec2( t2.x,  t2.y) * 0.75);
    bloomWide += sampleBright(vUv + vec2(-t2.x,  t2.y) * 0.75);
    bloomWide += sampleBright(vUv + vec2( t2.x, -t2.y) * 0.75);
    bloomWide += sampleBright(vUv + vec2(-t2.x, -t2.y) * 0.75);
    bloomWide *= 0.115;

    // Ultra-wide faint interstellar scattering glow (radius ~24 px)
    vec2 t3 = uTexelSize * 24.0;
    vec3 scatter = (
      sampleBright(vUv + vec2( t3.x,  t3.y * 0.5)) +
      sampleBright(vUv + vec2(-t3.x,  t3.y * 0.5)) +
      sampleBright(vUv + vec2( t3.x, -t3.y * 0.5)) +
      sampleBright(vUv + vec2(-t3.x, -t3.y * 0.5))
    ) * 0.25;

    col += (bloomTight * 0.52 + bloomWide * 0.36 + scatter * 0.18) * uBloomStrength;
  }

  // Subtle cinematic vignette
  vec2 vigUv = vUv - 0.5;
  float vig = 1.0 - dot(vigUv, vigUv) * 0.32;
  col *= vig;

  vec3 mapped = acesFilm(col * 1.02);
  mapped = pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(mapped, 1.0);
}
