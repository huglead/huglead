interface BakeOptions<State> {
  fps: number;
  frames: number;
  initial: State;
  step: (state: State, deltaSeconds: number, seconds: number) => State;
  substeps?: number;
}

export function bake<State>({
  fps,
  frames,
  initial,
  step,
  substeps = 8,
}: BakeOptions<State>): readonly [State, ...State[]] {
  const delta = 1 / (fps * substeps);
  const baked: [State, ...State[]] = [initial];
  let state = initial;

  for (let tick = 1; tick <= (frames - 1) * substeps; tick += 1) {
    state = step(state, delta, tick * delta);

    if (tick % substeps === 0) {
      baked.push(state);
    }
  }

  return baked;
}
