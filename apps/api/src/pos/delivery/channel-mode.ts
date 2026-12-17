// Desktop rehearsals cannot attest to a provider test, even on an upgraded installation.
export function localChannelLab(env = process.env) {
  return env.POS_DEMO === 'local' || env.POS_MAC_DEMO === '1';
}

export function acceptsStagePass(stage: string | null | undefined) {
  return stage === 'passed' && !localChannelLab();
}
