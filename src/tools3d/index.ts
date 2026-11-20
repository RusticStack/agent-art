// The one registration point of the new 3D tools. Each entry is listed only in the `3d` tool profile
// (and `all`), and the default profile lists them too since beta 2 (profiles.js DEFAULT_HOMES).
// To add a tool: import it here and append it; it must carry profile: '3d'.
import { LOOK_TOOL } from "./look.ts";
import { SOLID_TOOL } from "./solid.ts";
import { SURFACE_TOOL } from "./surface.ts";

export type ToolCall = (
  op: string,
  args: Record<string, unknown>,
) => Promise<unknown>;

export interface Tool3D {
  name: string;
  profile: "3d";
  description: string;
  inputSchema: Record<string, unknown>;
  run: (
    call: ToolCall,
    args: Record<string, unknown>,
    backend: unknown,
  ) => Promise<unknown> | unknown;
}

// Beta 2: the hard -> surface -> look/export chain only (handover/beta2-tools.md).
export const TOOLS3D: Tool3D[] = [SOLID_TOOL, SURFACE_TOOL, LOOK_TOOL];
