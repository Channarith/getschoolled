import { NextRequest } from "next/server";

import { proxyService } from "../../lib/bffProxy";

export const dynamic = "force-dynamic";

const ORIGIN = process.env.IDENTITY_ORIGIN || "http://identity:8000";

type Ctx = { params: { path: string[] } };

export function GET(request: NextRequest, ctx: Ctx) {
  return proxyService(ORIGIN, request, ctx.params.path);
}
export function POST(request: NextRequest, ctx: Ctx) {
  return proxyService(ORIGIN, request, ctx.params.path);
}
export function PUT(request: NextRequest, ctx: Ctx) {
  return proxyService(ORIGIN, request, ctx.params.path);
}
export function PATCH(request: NextRequest, ctx: Ctx) {
  return proxyService(ORIGIN, request, ctx.params.path);
}
export function DELETE(request: NextRequest, ctx: Ctx) {
  return proxyService(ORIGIN, request, ctx.params.path);
}
