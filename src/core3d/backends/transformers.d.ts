// The picture-model runtime is optional: `agent-art setup 3d` fetches it, a clean checkout has
// none. This local declaration is what the type check sees, so it passes without the package.
// Only the parts segment.ts uses are named, all loosely typed.
declare module "@huggingface/transformers" {
  export const env: {
    allowRemoteModels: boolean;
    allowLocalModels: boolean;
    localModelPath: string;
  };
  export const AutoModel: any;
  export const Sam2Model: any;
  export const AutoProcessor: any;
  export const RawImage: any;
}
