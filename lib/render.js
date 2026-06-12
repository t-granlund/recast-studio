// Render stage: thin wrapper over playwright-recast.
//
// CAVEAT (same as the earlier recast-cli project): playwright-recast does NOT
// expose `audioFromFile` or `voiceoverFromFile`. The only documented hook for
// custom audio is `.backgroundMusic({ path, volume })`, so we feed our
// narration WAV through that. If/when the library adds a true voiceover API,
// swap this out — see Roadmap in README.
export async function renderMp4({ tracePath, srtPath, audioPath, outputPath, resolution = '1080p' }) {
  const mod = await import('playwright-recast');
  const Recast = mod.Recast || mod.default || mod;

  await Recast.from(tracePath)
    .parse()
    .subtitlesFromSrt(srtPath)
    .backgroundMusic({ path: audioPath, volume: 1.0 }) // see CAVEAT above
    .render({ format: 'mp4', resolution })
    .toFile(outputPath);

  return outputPath;
}
