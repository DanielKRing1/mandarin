import { defineConfig } from 'vite';
import { releaseBuild } from './scripts/release.mjs';
export default defineConfig(({command}) => {
  const release = command === 'build' ? releaseBuild() : undefined;
  return {
  plugins: release ? [release.plugin] : [],
  define: {__APP_VERSION__: JSON.stringify(release?.version ?? 'development'), __SPEECH_WORKER_URL__: JSON.stringify(release?.speechUrl ?? '/speech-worker.js'), __SPLIT_MODEL_RESOURCES__: JSON.stringify(release?.modelResources ?? {})},
  worker:{format:'es'},
  // Poll source files because desktop tool writes can miss native watch events.
  server:{watch:{usePolling:true,interval:400,ignored:['**/public/models/**','**/public/vendor/**','**/.model-downloads/**','**/.npm-cache/**','**/.audio-work/**']}},
};
});
