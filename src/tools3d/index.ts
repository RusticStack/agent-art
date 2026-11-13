// The one registration point of the new 3D tools. Each entry is listed only in the `3d` tool profile
// (and `all`); the default profile stays the released list until the owner releases a tool.
// To add a tool: import it here and append it; it must carry profile: '3d'.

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

export const TOOLS3D: Tool3D[] = [];
