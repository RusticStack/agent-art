// Test hooks of the critique (test/critique3d.test.js mutation check): a deliberately broken critique
// must fail the convergence corpus. null in normal use; nothing else sets it.
//   no_verify   every fix is advice (verification off)
//   judge_true  the judge accepts every candidate
//   short_moves every move stops 20% short
//   blind       overlaps under 2 units and gaps under 3 units are not reported
export const HOOKS = { mutant: null };
