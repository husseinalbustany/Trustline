import type { HospitalLook } from "@/lib/identity";

/**
 * The field of light behind the ring (docs/specs/ring-and-line.md): red
 * while something is late, amber while something waits for the reader, calm
 * otherwise. It says nothing the words do not say. Drawn small and
 * stretched, at most thirty times a second, only while it can be seen, and
 * standing still for someone who asked for less motion. Without WebGL the
 * flat colour behind the canvas stays.
 */
export type Mood = "late" | "waiting" | "calm";

type Vec3 = [number, number, number];
const BASE: Record<HospitalLook, [Vec3, Vec3, Vec3]> = {
  calm: [[0.012, 0.085, 0.092], [0.02, 0.3, 0.29], [0.13, 0.56, 0.47]],
  bright: [[0.035, 0.03, 0.14], [0.15, 0.13, 0.52], [0.36, 0.38, 0.95]],
  night: [[0.006, 0.026, 0.036], [0.01, 0.13, 0.17], [0.06, 0.4, 0.42]],
};
const HEAT: Record<Mood, number> = { calm: 0, waiting: 0.5, late: 1 };

const VERTEX = "attribute vec2 a; void main(){ gl_Position=vec4(a,0.,1.); }";
const FRAGMENT = `
precision highp float;
uniform vec2 r; uniform vec3 ring, k1, k2, k3; uniform float t, heat, beat, near, quiet;
/* Soft clouds with no grid to be seen in them: each corner gives a slope, on a grid turned off the upright. The corners are numbered in whole numbers only: a graphics card may round the same sum two ways, and then two neighbours disagree about the corner they share and the light breaks into blocks. */
float m(float x){ return x-floor((x+.5)/289.)*289.; }
float o(float x){ return m((34.*x+10.)*x); }
float s(vec2 i, vec2 f){ float a=o(m(o(m(i.x))+i.y))*.0217411; return dot(vec2(cos(a),sin(a)),f); }
float n(vec2 p){ p=mat2(.8,.6,-.6,.8)*p*.56; vec2 i=floor(p), f=p-i, u=f*f*f*(f*(f*6.-15.)+10.); return clamp(.5+.8*mix(mix(s(i,f),s(i+vec2(1,0),f-vec2(1,0)),u.x),mix(s(i+vec2(0,1),f-vec2(0,1)),s(i+vec2(1,1),f-vec2(1,1)),u.x),u.y),0.,1.); }
/* For the fine grain only, where neighbours owe each other nothing. */
float h(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453); }
void main(){
  vec2 p=gl_FragCoord.xy/r.y; float a=t*.09;
  vec2 q=vec2(n(p*2.1+a),n(p*2.1-a+7.)); float f=n(p*2.6+q*1.9+vec2(a,-a*.7)), g=n(p*1.5-q*1.4+a*.6+3.);
  float w1=smoothstep(0.,.5,heat), w2=smoothstep(.5,1.,heat), w0=mix(w1,w2,near);
  vec3 deep=mix(mix(k1,vec3(.075,.045,.014),w0),vec3(.105,.022,.052),w2);
  vec3 mid=mix(mix(k2,vec3(.40,.205,.035),w0),vec3(.42,.055,.10),w2);
  vec3 hi=mix(mix(k3,vec3(.96,.66,.24),w0),vec3(.93,.33,.16),w2);
  vec3 col=mix(deep,mid,smoothstep(.25,.85,f)); col=mix(col,hi,smoothstep(.62,1.,g*f*1.9)*.55);
  vec2 d=p-ring.xy; float l=length(d), th=atan(d.y,d.x), w=n(vec2(cos(th),sin(th))*1.6+t*.35)-.5;
  float R=ring.z*(1.+.045*w*(1.+heat)+.018*beat), glow=exp(-abs(l-R)*26.);
  vec3 rc=mix(mix(k3*.9+vec3(.38,.42,.42),vec3(1.,.80,.42),w1),vec3(1.,.55,.28),w2);
  col=mix(col,deep*.62,smoothstep(R,R*.2,l)*.72); col+=rc*glow*.62+rc*exp(-abs(l-R)*7.)*.16;
  /* In the head of a page the light gathers round the ring, and the words beside it stand in the dark. There amber is the ring's own: a whole field of it turns to mud. */
  col=mix(col,deep,near*(.12+.6*smoothstep(R*1.2,R*4.5,l)));
  col*=.9; col+=(h(gl_FragCoord.xy+t)-.5)*.014;
  /* White words stay readable everywhere but on the ring itself. */
  float Y=dot(pow(max(col,0.),vec3(2.2)),vec3(.2126,.7152,.0722));
  col*=pow(min(1.,(.12+.62*glow*glow*(1.-quiet))/max(Y,.001)),.4545);
  gl_FragColor=vec4(col,1.);
}`;

const FRAME_MS = 31;

export class Light {
  private readonly at: Record<string, WebGLUniformLocation | null>;
  private readonly now = { heat: 0, ring: [0.5, 0.5, 0.3] as Vec3 };
  private target: { heat: number; ring: Vec3 | null } = { heat: 0, ring: null };
  private base = BASE.calm;
  private frame = 0;
  private last = 0;
  private time = 8;
  private height = 1;
  private placed = false;
  private quiet = false;
  private stopped = false;

  /** Null where the browser cannot draw it. `gathered`: bright round the ring only, for the head of a page. */
  static on(canvas: HTMLCanvasElement, { gathered = false } = {}): Light | null {
    const gl = canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "low-power" });
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    return new Light(canvas, gl, program, gathered);
  }

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGLRenderingContext,
    program: WebGLProgram,
    private readonly gathered: boolean,
  ) {
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    this.at = Object.fromEntries(["r", "ring", "k1", "k2", "k3", "t", "heat", "beat", "near", "quiet"].map((k) => [k, gl.getUniformLocation(program, k)]));
  }

  size(width: number, height: number) {
    const k = Math.min(0.5, 900 / Math.max(width, height, 1));
    this.canvas.width = Math.max(2, Math.round(width * k));
    this.canvas.height = Math.max(2, Math.round(height * k));
    this.height = Math.max(1, height);
    this.still();
  }

  /** Where the ring stands, in the canvas's own pixels on the page. `quiet`: words may cross it, so it shines no more than they can bear. */
  place(x: number, y: number, r: number, { quiet = false } = {}) {
    this.quiet = quiet;
    this.target.ring = [x / this.height, 1 - y / this.height, r / this.height];
    if (!this.placed) this.now.ring = [...this.target.ring];
    this.placed = true;
    this.still();
  }

  mood(mood: Mood, look: HospitalLook) {
    this.target.heat = HEAT[mood];
    this.base = BASE[look];
    this.still();
  }

  run(on: boolean) {
    if (on === this.frame > 0 || this.stopped) return;
    if (!on) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      return;
    }
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  stop() {
    this.run(false);
    this.stopped = true;
  }

  private still() {
    if (this.frame || this.stopped) return;
    this.ease(1);
    this.draw(0);
  }

  private ease(k: number) {
    this.now.heat += (this.target.heat - this.now.heat) * k;
    const to = this.target.ring;
    if (to) for (let j = 0; j < 3; j++) this.now.ring[j] += (to[j] - this.now.ring[j]) * Math.min(1, k * 1.6);
  }

  private readonly tick = (t: number) => {
    this.frame = requestAnimationFrame(this.tick);
    if (t - this.last < FRAME_MS) return;
    const dt = Math.min(0.1, (t - this.last) / 1000);
    this.last = t;
    this.time += dt;
    const s = (this.time % 4.6) / 4.6;
    this.ease(1 - Math.exp(-dt * 3.2));
    this.draw(Math.exp(-(((s - 0.18) / 0.09) ** 2)) + 0.6 * Math.exp(-(((s - 0.36) / 0.1) ** 2)));
  };

  private draw(beat: number) {
    const { gl, at } = this;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform2f(at.r, this.canvas.width, this.canvas.height);
    gl.uniform3fv(at.ring, this.now.ring);
    (["k1", "k2", "k3"] as const).forEach((k, j) => gl.uniform3fv(at[k], this.base[j]));
    gl.uniform1f(at.t, this.time);
    gl.uniform1f(at.heat, this.now.heat);
    gl.uniform1f(at.beat, beat);
    gl.uniform1f(at.near, this.gathered ? 1 : 0);
    gl.uniform1f(at.quiet, this.quiet ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
