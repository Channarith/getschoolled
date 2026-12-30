/** @type {import('next').NextConfig} */

// Same-origin API routing handled BY THE WEB SERVER itself: the browser calls
// /identity/..., /curriculum/..., /orchestrator/..., etc. (see app/lib/api.ts),
// and these rewrites proxy each prefix to the matching backend service. This
// removes the dependency on a separately-configured edge gateway / ingress -
// the web container only needs network access to the services (always true in
// docker-compose and k8s), so account creation and every API call just work.
//
// Destinations default to the in-cluster/compose service DNS names on port 8000
// and are overridable per service via <NAME>_ORIGIN env (e.g. IDENTITY_ORIGIN).
const SERVICES = [
  "orchestrator",
  "curriculum",
  "memory",
  "identity",
  "billing",
  "integrations",
  "speech",
  "perception",
];

function serviceOrigin(name) {
  return process.env[`${name.toUpperCase()}_ORIGIN`] || `http://${name}:8000`;
}

// Report-Only: browsers log what this policy WOULD block (DevTools console) without blocking anything. 'unsafe-inline' stays
// until Next's inline scripts get nonces; 'wasm-unsafe-eval' and blob: are for the on-device vision models. Once the console is
// quiet on every page, rename this header to Content-Security-Policy to enforce it.
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://accounts.google.com https://connect.facebook.net https://appleid.cdn-apple.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https://salareen-prod.sjc1.vultrobjects.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self' https: wss:",
  "worker-src 'self' blob:",
  "frame-src 'self' https://accounts.google.com https://www.youtube.com https://appleid.apple.com https://www.facebook.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "Content-Security-Policy-Report-Only", value: CSP_REPORT_ONLY },
  // The games need this page's own camera and microphone and nothing else.
  // interest-cohort was the old FLoC opt-out. Chrome no longer recognizes it and
  // logs "Unrecognized feature: 'interest-cohort'" on every page, including /login.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), usb=(), serial=(), bluetooth=()" },
];

const nextConfig = {
  reactStrictMode: true,
  // A real HTTP redirect with a Location header. A redirect() inside a prerendered
  // page was cached as a 307 with no Location, which clients cannot follow.
  async redirects() {
    return [{ source: "/demo/course-studio", destination: "/demo/drivers-ed", permanent: false }];
  },
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  async rewrites() {
    // Production sets these at image build (see apps/web/Dockerfile). `next build`
    // freezes the rewrites, so a runtime env change does not retarget them.
    // Unset locally, the demos proxy to the labs on this machine.
    const studio = process.env.COURSE_STUDIO_ORIGIN || "http://127.0.0.1:8040";
    const childrenLab = process.env.CHILDREN_LAB_ORIGIN || "http://127.0.0.1:8018";
    const audioLab = process.env.AUDIO_LAB_ORIGIN || "http://127.0.0.1:8041";
    // Local `next dev` talks to the music lab on :8097. The web image sets
    // MUSIC_ORIGIN=http://music:8000 so the arcade iframe reaches the cluster.
    const music = process.env.MUSIC_ORIGIN || "http://127.0.0.1:8097";
    return [
      { source: "/studio", destination: `${studio}/studio` },
      { source: "/api/studio/:path*", destination: `${studio}/api/studio/:path*` },
      { source: "/api/live-audio/:path*", destination: `${studio}/api/live-audio/:path*` },
      { source: "/children-lab", destination: `${childrenLab}/lab` },
      { source: "/children-live-audio/:path*", destination: `${childrenLab}/:path*` },
      { source: "/static/:path*", destination: `${childrenLab}/static/:path*` },
      { source: "/api/child/:path*", destination: `${childrenLab}/api/child/:path*` },
      { source: "/api/tts", destination: `${childrenLab}/api/tts` },
      { source: "/api/tts/:path*", destination: `${childrenLab}/api/tts/:path*` },
      { source: "/vendor/vision/:path*", destination: `${childrenLab}/vendor/vision/:path*` },
      { source: "/diag/vision", destination: `${childrenLab}/diag/vision` },
      // Drive embeds /audio-lab. The lab app serves that page at /lab.
      // Ingress must send /audio-lab to web; the /audio prefix is curriculum
      // and otherwise returns FastAPI {"detail":"Not Found"}.
      { source: "/audio-lab", destination: `${audioLab}/lab` },
      { source: "/audio-lab-api/:path*", destination: `${audioLab}/:path*` },
      // Karaoke lives in the vision arcade as /music/lab. The player then calls
      // /music/api/music/... so lyrics, audio, and translated voices stay on
      // this origin instead of the orchestrator's /api/ prefix.
      { source: "/music", destination: `${music}/` },
      { source: "/music/:path*", destination: `${music}/:path*` },
      ...SERVICES.map((name) => ({
        source: `/${name}/:path*`,
        destination: `${serviceOrigin(name)}/:path*`,
      })),
    ];
  },
};

export default nextConfig;
